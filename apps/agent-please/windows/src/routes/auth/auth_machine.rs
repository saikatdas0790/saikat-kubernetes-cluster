use std::env;
use std::io::{Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::sync::Arc;
use std::sync::mpsc::{Receiver, Sender};
use std::thread;
use std::time::{Duration, Instant};

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

pub const KEYRING_SERVICE: &str = "dev.agentp.lease.desktop";
pub const KEYRING_ACCOUNT: &str = "session";
pub const DEFAULT_WEB_BASE_URL: &str = "https://agentp.lease";
pub const DEFAULT_API_BASE_URL: &str = "https://api.agentp.lease";
pub const BROWSER_CALLBACK_TIMEOUT: Duration = Duration::from_secs(5 * 60);

const SESSION_REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
const CALLBACK_REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
const MAXIMUM_CALLBACK_REQUEST_BYTES: usize = 16 * 1024;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AuthConfiguration {
    pub web_base_url: String,
    pub api_base_url: String,
}

impl AuthConfiguration {
    pub fn from_environment() -> Self {
        Self {
            web_base_url: environment_base_url("AGENT_PLEASE_WEB_BASE_URL", DEFAULT_WEB_BASE_URL),
            api_base_url: environment_base_url("AGENT_PLEASE_API_BASE_URL", DEFAULT_API_BASE_URL),
        }
    }
}

fn environment_base_url(name: &str, default: &str) -> String {
    env::var(name)
        .ok()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| default.to_string())
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuthUser {
    pub id: String,
    pub name: String,
    #[serde(rename = "displayName")]
    pub display_name: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuthSession {
    pub user: AuthUser,
    pub token: String,
    #[serde(rename = "expiresAt")]
    pub expires_at: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StoredSession {
    pub token: String,
    #[serde(rename = "userId")]
    pub user_id: String,
    #[serde(rename = "expiresAt")]
    pub expires_at: i64,
}

impl From<&AuthSession> for StoredSession {
    fn from(session: &AuthSession) -> Self {
        Self {
            token: session.token.clone(),
            user_id: session.user.id.clone(),
            expires_at: session.expires_at,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PreparedSignIn {
    pub state: String,
    pub verifier: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BrowserCallback {
    pub code: String,
    pub state: String,
    pub redirect_uri: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CallbackQuery {
    pub code: String,
    pub state: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum State {
    Loading,
    SignedOut,
    Preparing,
    WaitingForBrowser { state: String, verifier: String },
    Exchanging,
    Authenticated { user: AuthUser },
    Failed { message: String },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Event {
    Started,
    SignInRequested,
    SignInPrepared(Result<PreparedSignIn, String>),
    BrowserCallbackReceived(Result<BrowserCallback, String>),
    SessionExchanged(Result<AuthSession, String>),
    SessionRestored(Result<Option<AuthSession>, String>),
    SignOutRequested,
    SessionEnded(Result<(), String>),
    AccountSettingsRequested,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Effect {
    PrepareSignIn,
    WaitForBrowser {
        state: String,
        verifier: String,
    },
    ExchangeCode {
        code: String,
        verifier: String,
        redirect_uri: String,
    },
    RestoreSession,
    SignOut,
    OpenAccountSettings,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Transition {
    pub state: State,
    pub effects: Vec<Effect>,
}

pub type PrepareSignInActor = dyn Fn() -> Result<PreparedSignIn, String> + Send + Sync + 'static;
pub type WaitForBrowserActor =
    dyn Fn(String, String) -> Result<BrowserCallback, String> + Send + Sync + 'static;
pub type ExchangeCodeActor =
    dyn Fn(String, String, String) -> Result<AuthSession, String> + Send + Sync + 'static;
pub type RestoreSessionActor =
    dyn Fn() -> Result<Option<AuthSession>, String> + Send + Sync + 'static;
pub type SignOutActor = dyn Fn() -> Result<(), String> + Send + Sync + 'static;

pub struct Actors {
    pub prepare_sign_in: Arc<PrepareSignInActor>,
    pub wait_for_browser: Arc<WaitForBrowserActor>,
    pub exchange_code: Arc<ExchangeCodeActor>,
    pub restore_session: Arc<RestoreSessionActor>,
    pub sign_out: Arc<SignOutActor>,
}

pub struct DesktopAuthMachine {
    pub state: State,
    pub configuration: AuthConfiguration,
    actors: Actors,
    sender: Sender<Event>,
    receiver: Receiver<Event>,
}

impl DesktopAuthMachine {
    pub fn new(configuration: AuthConfiguration) -> Self {
        let wait_configuration = configuration.clone();
        let exchange_configuration = configuration.clone();
        let restore_configuration = configuration.clone();
        let sign_out_configuration = configuration.clone();
        let actors = Actors {
            prepare_sign_in: Arc::new(prepare_sign_in),
            wait_for_browser: Arc::new(move |state, verifier| {
                wait_for_browser(&wait_configuration.web_base_url, &state, &verifier)
            }),
            exchange_code: Arc::new(move |code, verifier, redirect_uri| {
                exchange_code(
                    &exchange_configuration.api_base_url,
                    &code,
                    &verifier,
                    &redirect_uri,
                )
            }),
            restore_session: Arc::new(move || restore_session(&restore_configuration.api_base_url)),
            sign_out: Arc::new(move || sign_out(&sign_out_configuration.api_base_url)),
        };
        Self::with_actors(configuration, actors)
    }

    pub fn with_actors(configuration: AuthConfiguration, actors: Actors) -> Self {
        let (sender, receiver) = std::sync::mpsc::channel();
        Self {
            state: State::Loading,
            configuration,
            actors,
            sender,
            receiver,
        }
    }

    pub fn actors(&self) -> &Actors {
        &self.actors
    }

    pub fn transition(state: &State, event: &Event) -> Transition {
        match (state, event) {
            (State::Loading | State::Failed { .. }, Event::Started) => Transition {
                state: State::Loading,
                effects: vec![Effect::RestoreSession],
            },
            (State::Loading, Event::SessionRestored(Ok(Some(session)))) => Transition {
                state: State::Authenticated {
                    user: session.user.clone(),
                },
                effects: Vec::new(),
            },
            (State::Loading, Event::SessionRestored(Ok(None))) => Transition {
                state: State::SignedOut,
                effects: Vec::new(),
            },
            (State::Loading, Event::SessionRestored(Err(message))) => Transition {
                state: State::Failed {
                    message: message.clone(),
                },
                effects: Vec::new(),
            },
            (State::SignedOut | State::Failed { .. }, Event::SignInRequested) => Transition {
                state: State::Preparing,
                effects: vec![Effect::PrepareSignIn],
            },
            (State::Preparing, Event::SignInPrepared(Ok(prepared))) => Transition {
                state: State::WaitingForBrowser {
                    state: prepared.state.clone(),
                    verifier: prepared.verifier.clone(),
                },
                effects: vec![Effect::WaitForBrowser {
                    state: prepared.state.clone(),
                    verifier: prepared.verifier.clone(),
                }],
            },
            (State::Preparing, Event::SignInPrepared(Err(message))) => Transition {
                state: State::Failed {
                    message: message.clone(),
                },
                effects: Vec::new(),
            },
            (
                State::WaitingForBrowser { state, verifier },
                Event::BrowserCallbackReceived(Ok(callback)),
            ) => {
                if callback.state != *state {
                    return Transition {
                        state: State::Failed {
                            message:
                                "The browser sign-in response state did not match this request."
                                    .to_string(),
                        },
                        effects: Vec::new(),
                    };
                }
                Transition {
                    state: State::Exchanging,
                    effects: vec![Effect::ExchangeCode {
                        code: callback.code.clone(),
                        verifier: verifier.clone(),
                        redirect_uri: callback.redirect_uri.clone(),
                    }],
                }
            }
            (State::WaitingForBrowser { .. }, Event::BrowserCallbackReceived(Err(message))) => {
                Transition {
                    state: State::Failed {
                        message: message.clone(),
                    },
                    effects: Vec::new(),
                }
            }
            (State::Exchanging, Event::SessionExchanged(Ok(session))) => Transition {
                state: State::Authenticated {
                    user: session.user.clone(),
                },
                effects: Vec::new(),
            },
            (State::Exchanging, Event::SessionExchanged(Err(message))) => Transition {
                state: State::Failed {
                    message: message.clone(),
                },
                effects: Vec::new(),
            },
            (State::Authenticated { .. }, Event::SignOutRequested) => Transition {
                state: State::SignedOut,
                effects: vec![Effect::SignOut],
            },
            (State::Authenticated { .. }, Event::AccountSettingsRequested) => Transition {
                state: state.clone(),
                effects: vec![Effect::OpenAccountSettings],
            },
            (State::SignedOut, Event::SessionEnded(Ok(()))) => Transition {
                state: State::SignedOut,
                effects: Vec::new(),
            },
            (State::SignedOut, Event::SessionEnded(Err(message))) => Transition {
                state: State::Failed {
                    message: message.clone(),
                },
                effects: Vec::new(),
            },
            _ => Transition {
                state: state.clone(),
                effects: Vec::new(),
            },
        }
    }

    pub fn apply(&mut self, event: Event) -> Vec<Effect> {
        let transition = Self::transition(&self.state, &event);
        self.state = transition.state;
        transition.effects
    }

    pub fn send(&mut self, event: Event) {
        for effect in self.apply(event) {
            self.run_effect(effect);
        }
    }

    pub fn drain_events(&mut self) {
        while let Ok(event) = self.receiver.try_recv() {
            self.send(event);
        }
    }

    fn run_effect(&self, effect: Effect) {
        let sender = self.sender.clone();
        match effect {
            Effect::PrepareSignIn => {
                let actor = Arc::clone(&self.actors.prepare_sign_in);
                thread::spawn(move || {
                    let _ = sender.send(Event::SignInPrepared(actor()));
                });
            }
            Effect::WaitForBrowser { state, verifier } => {
                let actor = Arc::clone(&self.actors.wait_for_browser);
                thread::spawn(move || {
                    let _ = sender.send(Event::BrowserCallbackReceived(actor(state, verifier)));
                });
            }
            Effect::ExchangeCode {
                code,
                verifier,
                redirect_uri,
            } => {
                let actor = Arc::clone(&self.actors.exchange_code);
                thread::spawn(move || {
                    let _ =
                        sender.send(Event::SessionExchanged(actor(code, verifier, redirect_uri)));
                });
            }
            Effect::RestoreSession => {
                let actor = Arc::clone(&self.actors.restore_session);
                thread::spawn(move || {
                    let _ = sender.send(Event::SessionRestored(actor()));
                });
            }
            Effect::SignOut => {
                let actor = Arc::clone(&self.actors.sign_out);
                thread::spawn(move || {
                    let _ = sender.send(Event::SessionEnded(actor()));
                });
            }
            Effect::OpenAccountSettings => {
                thread::spawn(move || {
                    let _ = webbrowser::open("https://agentp.lease/settings");
                });
            }
        }
    }
}

pub fn transition(state: &State, event: &Event) -> Transition {
    DesktopAuthMachine::transition(state, event)
}

pub fn prepare_sign_in() -> Result<PreparedSignIn, String> {
    let verifier = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    Ok(PreparedSignIn {
        state: Uuid::new_v4().to_string(),
        verifier,
    })
}

pub fn code_challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

pub fn build_sign_in_url(
    web_base_url: &str,
    state: &str,
    verifier: &str,
    redirect_uri: &str,
) -> String {
    format!(
        "{}/desktop/sign-in?state={}&code_challenge={}&code_challenge_method=S256&redirect_uri={}",
        web_base_url.trim_end_matches('/'),
        encode_query_component(state),
        encode_query_component(&code_challenge(verifier)),
        encode_query_component(redirect_uri),
    )
}

fn wait_for_browser(
    web_base_url: &str,
    state: &str,
    verifier: &str,
) -> Result<BrowserCallback, String> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
        .map_err(|error| format!("Couldn't listen for the browser sign-in: {error}"))?;
    let port = listener
        .local_addr()
        .map_err(|error| format!("Couldn't determine the browser callback address: {error}"))?
        .port();
    let redirect_uri = format!("http://127.0.0.1:{port}/callback");
    let sign_in_url = build_sign_in_url(web_base_url, state, verifier, &redirect_uri);

    webbrowser::open(&sign_in_url)
        .map_err(|error| format!("Couldn't open the system browser: {error}"))?;

    let callback_redirect_uri = redirect_uri.clone();
    thread::spawn(move || accept_callback(listener, callback_redirect_uri))
        .join()
        .map_err(|_| "The browser callback listener stopped unexpectedly.".to_string())?
}

fn accept_callback(listener: TcpListener, redirect_uri: String) -> Result<BrowserCallback, String> {
    listener
        .set_nonblocking(true)
        .map_err(|error| format!("Couldn't configure the browser callback listener: {error}"))?;
    let deadline = Instant::now() + BROWSER_CALLBACK_TIMEOUT;
    loop {
        match listener.accept() {
            Ok((mut stream, _)) => {
                let _ = stream.set_read_timeout(Some(CALLBACK_REQUEST_TIMEOUT));
                let request = read_callback_request(&mut stream);
                let result = request.and_then(|request| {
                    let request_line = request
                        .lines()
                        .next()
                        .ok_or_else(|| "The browser callback was empty.".to_string())?;
                    let query = parse_callback_request_line(request_line)?;
                    Ok(BrowserCallback {
                        code: query.code,
                        state: query.state,
                        redirect_uri: redirect_uri.clone(),
                    })
                });
                let _ = write_callback_response(&mut stream);
                return result;
            }
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                if Instant::now() >= deadline {
                    return Err(
                        "The browser sign-in did not finish within five minutes.".to_string()
                    );
                }
                thread::sleep(Duration::from_millis(50));
            }
            Err(error) => {
                return Err(format!("Couldn't accept the browser callback: {error}"));
            }
        }
    }
}

fn read_callback_request(stream: &mut TcpStream) -> Result<String, String> {
    let mut request_bytes = Vec::new();
    let mut buffer = [0_u8; 4096];
    loop {
        let bytes_read = stream
            .read(&mut buffer)
            .map_err(|error| format!("Couldn't read the browser callback: {error}"))?;
        if bytes_read == 0 {
            break;
        }
        request_bytes.extend_from_slice(&buffer[..bytes_read]);
        if request_bytes.windows(4).any(|window| window == b"\r\n\r\n") {
            break;
        }
        if request_bytes.len() > MAXIMUM_CALLBACK_REQUEST_BYTES {
            return Err("The browser callback request was too large.".to_string());
        }
    }
    String::from_utf8(request_bytes)
        .map_err(|_| "The browser callback was not valid UTF-8.".to_string())
}

fn write_callback_response(stream: &mut TcpStream) -> Result<(), String> {
    const BODY: &str = "<!doctype html><html><head><meta charset=\"utf-8\"><title>Agent Please</title></head><body><p>Return to Agent Please</p></body></html>";
    let response = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{BODY}",
        BODY.len()
    );
    stream
        .write_all(response.as_bytes())
        .and_then(|()| stream.flush())
        .map_err(|error| format!("Couldn't answer the browser callback: {error}"))
}

pub fn parse_callback_request_line(request_line: &str) -> Result<CallbackQuery, String> {
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or_default();
    let target = parts.next().unwrap_or_default();
    let version = parts.next().unwrap_or_default();
    if method != "GET" || !version.starts_with("HTTP/") {
        return Err("The browser callback was not an HTTP GET request.".to_string());
    }
    parse_callback_target(target)
}

pub fn parse_callback_target(target: &str) -> Result<CallbackQuery, String> {
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    if path != "/callback" {
        return Err("The browser callback path was not /callback.".to_string());
    }
    let mut code = None;
    let mut state = None;
    let mut error = None;
    for pair in query.split('&').filter(|pair| !pair.is_empty()) {
        let (name, value) = pair.split_once('=').unwrap_or((pair, ""));
        let name = decode_query_component(name)?;
        let value = decode_query_component(value)?;
        match name.as_str() {
            "code" => code = Some(value),
            "state" => state = Some(value),
            "error" => error = Some(value),
            _ => {}
        }
    }
    if let Some(error) = error {
        return Err(format!("The browser sign-in was rejected: {error}"));
    }
    let code = code
        .filter(|code| !code.is_empty())
        .ok_or_else(|| "The browser callback did not include a code.".to_string())?;
    let state = state
        .filter(|state| !state.is_empty())
        .ok_or_else(|| "The browser callback did not include state.".to_string())?;
    Ok(CallbackQuery { code, state })
}

fn exchange_code(
    api_base_url: &str,
    code: &str,
    verifier: &str,
    redirect_uri: &str,
) -> Result<AuthSession, String> {
    let url = service_url(api_base_url, "/desktop/session/exchange");
    let body = ExchangeRequest {
        code,
        code_verifier: verifier,
        redirect_uri,
    };
    let response = post_json(&url, None, &body).map_err(|error| error.message())?;
    let session = parse_exchange_response(&response)?;
    store_session(&session)?;
    Ok(session)
}

#[derive(Serialize)]
struct ExchangeRequest<'a> {
    code: &'a str,
    code_verifier: &'a str,
    redirect_uri: &'a str,
}

#[derive(Deserialize)]
struct ExchangeResponse {
    #[serde(rename = "type")]
    kind: String,
    payload: ExchangePayload,
}

#[derive(Deserialize)]
struct ExchangePayload {
    user: AuthUser,
    token: String,
    #[serde(rename = "expiresAt")]
    expires_at: i64,
}

pub fn parse_exchange_response(json: &str) -> Result<AuthSession, String> {
    let response: ExchangeResponse = serde_json::from_str(json)
        .map_err(|error| format!("The desktop session response was invalid: {error}"))?;
    if response.kind != "desktop.session.created" {
        return Err("The desktop session response had an unexpected type.".to_string());
    }
    Ok(AuthSession {
        user: response.payload.user,
        token: response.payload.token,
        expires_at: response.payload.expires_at,
    })
}

fn restore_session(api_base_url: &str) -> Result<Option<AuthSession>, String> {
    let Some(stored) = read_stored_session()? else {
        return Ok(None);
    };
    let url = session_transition_url(api_base_url, &stored.user_id);
    let body = SessionTransitionRequest {
        kind: "session.read",
    };
    match post_json(&url, Some(&stored.token), &body) {
        Ok(response) => match parse_session_read_response(&response) {
            Ok(user) => Ok(Some(AuthSession {
                user,
                token: stored.token,
                expires_at: stored.expires_at,
            })),
            Err(_) => {
                clear_stored_session()?;
                Ok(None)
            }
        },
        Err(RequestError::Http(HttpFailure { status, .. })) if status == 401 || status == 403 => {
            clear_stored_session()?;
            Ok(None)
        }
        Err(error) => Err(error.message()),
    }
}

#[derive(Serialize)]
struct SessionTransitionRequest {
    #[serde(rename = "type")]
    kind: &'static str,
}

#[derive(Deserialize)]
struct SessionReadResponse {
    #[serde(rename = "type")]
    kind: String,
    payload: SessionReadPayload,
}

#[derive(Deserialize)]
struct SessionReadPayload {
    user: AuthUser,
}

fn parse_session_read_response(json: &str) -> Result<AuthUser, String> {
    let response: SessionReadResponse = serde_json::from_str(json)
        .map_err(|error| format!("The session response was invalid: {error}"))?;
    if response.kind != "session.read" {
        return Err("The session response had an unexpected type.".to_string());
    }
    Ok(response.payload.user)
}

fn sign_out(api_base_url: &str) -> Result<(), String> {
    let Some(stored) = read_stored_session()? else {
        return Ok(());
    };
    let url = session_transition_url(api_base_url, &stored.user_id);
    let body = SessionTransitionRequest {
        kind: "session.ended",
    };
    let request_result = post_json(&url, Some(&stored.token), &body);
    let clear_result = clear_stored_session();
    match (request_result, clear_result) {
        (Ok(_), Ok(())) => Ok(()),
        (Err(error), Ok(())) => Err(error.message()),
        (Ok(_), Err(clear_error)) => Err(clear_error),
        (Err(error), Err(clear_error)) => {
            Err(format!("{}; additionally, {clear_error}", error.message()))
        }
    }
}

fn session_transition_url(api_base_url: &str, user_id: &str) -> String {
    service_url(
        api_base_url,
        &format!("/user/{}/transition", encode_query_component(user_id)),
    )
}

fn service_url(base_url: &str, path: &str) -> String {
    format!(
        "{}/{}",
        base_url.trim_end_matches('/'),
        path.trim_start_matches('/')
    )
}

struct HttpFailure {
    status: u16,
    body: String,
}

enum RequestError {
    Http(HttpFailure),
    Transport(String),
}

impl RequestError {
    fn message(&self) -> String {
        match self {
            Self::Http(failure) if failure.body.trim().is_empty() => {
                format!("The Agent Please service returned HTTP {}.", failure.status)
            }
            Self::Http(failure) => format!(
                "The Agent Please service returned HTTP {}: {}",
                failure.status,
                failure.body.trim()
            ),
            Self::Transport(message) => message.clone(),
        }
    }
}

fn post_json(
    url: &str,
    bearer_token: Option<&str>,
    body: &impl Serialize,
) -> Result<String, RequestError> {
    // * ureq otherwise turns HTTP failures into status-only errors and discards the API's message.
    let agent = ureq::Agent::new_with_config(
        ureq::Agent::config_builder()
            .http_status_as_error(false)
            .timeout_global(Some(SESSION_REQUEST_TIMEOUT))
            .build(),
    );
    let mut request = agent
        .post(url)
        .header("Accept", "application/json")
        .header("Content-Type", "application/json");
    if let Some(token) = bearer_token {
        request = request.header("Authorization", &format!("Bearer {token}"));
    }
    let body = serde_json::to_vec(body).map_err(|error| {
        RequestError::Transport(format!("Couldn't encode the Agent Please request: {error}"))
    })?;
    let mut response = request.send(body).map_err(|error| {
        RequestError::Transport(format!("Couldn't reach the Agent Please service: {error}"))
    })?;
    let status = response.status().as_u16();
    let response_body = response.body_mut().read_to_string().map_err(|error| {
        RequestError::Transport(format!("Couldn't read the Agent Please response: {error}"))
    })?;
    if !(200..300).contains(&status) {
        return Err(RequestError::Http(HttpFailure {
            status,
            body: response_body,
        }));
    }
    Ok(response_body)
}

fn read_stored_session() -> Result<Option<StoredSession>, String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_ACCOUNT)
        .map_err(|error| format!("Couldn't open the desktop session credential: {error}"))?;
    match entry.get_password() {
        Ok(json) => serde_json::from_str(&json)
            .map(Some)
            .map_err(|error| format!("The desktop session credential was invalid: {error}")),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(format!(
            "Couldn't read the desktop session credential: {error}"
        )),
    }
}

fn store_session(session: &AuthSession) -> Result<(), String> {
    let stored = StoredSession::from(session);
    let json = serde_json::to_string(&stored)
        .map_err(|error| format!("Couldn't encode the desktop session credential: {error}"))?;
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_ACCOUNT)
        .map_err(|error| format!("Couldn't open the desktop session credential: {error}"))?;
    entry
        .set_password(&json)
        .map_err(|error| format!("Couldn't store the desktop session credential: {error}"))
}

fn clear_stored_session() -> Result<(), String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_ACCOUNT)
        .map_err(|error| format!("Couldn't open the desktop session credential: {error}"))?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(format!(
            "Couldn't clear the desktop session credential: {error}"
        )),
    }
}

fn encode_query_component(value: &str) -> String {
    let mut encoded = String::new();
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                encoded.push(char::from(byte));
            }
            _ => {
                encoded.push('%');
                encoded.push(char::from(HEX_DIGITS[(byte >> 4) as usize]));
                encoded.push(char::from(HEX_DIGITS[(byte & 0x0f) as usize]));
            }
        }
    }
    encoded
}

fn decode_query_component(value: &str) -> Result<String, String> {
    let mut decoded = Vec::new();
    let bytes = value.as_bytes();
    let mut index = 0;
    while index < bytes.len() {
        match bytes[index] {
            b'+' => {
                decoded.push(b' ');
                index += 1;
            }
            b'%' if index + 2 < bytes.len() => {
                let high = decode_hex_digit(bytes[index + 1])?;
                let low = decode_hex_digit(bytes[index + 2])?;
                decoded.push((high << 4) | low);
                index += 3;
            }
            b'%' => return Err("The browser callback query was malformed.".to_string()),
            byte => {
                decoded.push(byte);
                index += 1;
            }
        }
    }
    String::from_utf8(decoded)
        .map_err(|_| "The browser callback query was not valid UTF-8.".to_string())
}

fn decode_hex_digit(byte: u8) -> Result<u8, String> {
    match byte {
        b'0'..=b'9' => Ok(byte - b'0'),
        b'a'..=b'f' => Ok(byte - b'a' + 10),
        b'A'..=b'F' => Ok(byte - b'A' + 10),
        _ => Err("The browser callback query was malformed.".to_string()),
    }
}

const HEX_DIGITS: [u8; 16] = *b"0123456789ABCDEF";

#[cfg(test)]
#[path = "auth_machine.test.rs"]
mod tests;
