use std::env;
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::Arc;
use std::sync::mpsc::{Receiver, Sender};
use std::thread;
use std::time::{Duration, Instant};

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use url::Url;
use uuid::Uuid;

pub const KEYRING_SERVICE: &str = "dev.agentp.lease.desktop";
pub const KEYRING_ACCOUNT: &str = "session";

const DEFAULT_WEB_BASE_URL: &str = "https://agentp.lease";
const DEFAULT_API_BASE_URL: &str = "https://api.agentp.lease";
const CALLBACK_TIMEOUT: Duration = Duration::from_secs(5 * 60);
const CALLBACK_READ_TIMEOUT: Duration = Duration::from_secs(10);
const API_TIMEOUT: Duration = Duration::from_secs(30);
const MAXIMUM_CALLBACK_REQUEST_BYTES: usize = 64 * 1024;
const CALLBACK_HTML: &str = "<!doctype html><html><head><meta charset=\"utf-8\"><title>Agent Please</title></head><body><h1>Return to Agent Please</h1><p>You can close this tab and return to the app.</p></body></html>";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AuthConfiguration {
    pub web_base_url: String,
    pub api_base_url: String,
}

impl AuthConfiguration {
    pub fn from_environment() -> Self {
        Self {
            web_base_url: env::var("AGENT_PLEASE_WEB_BASE_URL")
                .ok()
                .filter(|value| !value.trim().is_empty())
                .unwrap_or_else(|| DEFAULT_WEB_BASE_URL.to_string()),
            api_base_url: env::var("AGENT_PLEASE_API_BASE_URL")
                .ok()
                .filter(|value| !value.trim().is_empty())
                .unwrap_or_else(|| DEFAULT_API_BASE_URL.to_string()),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuthUser {
    pub id: String,
    pub name: String,
    #[serde(rename = "displayName")]
    pub display_name: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AuthSession {
    pub user: AuthUser,
    pub token: String,
    pub expires_at: i64,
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

impl State {
    pub fn is_busy(&self) -> bool {
        matches!(
            self,
            State::Loading | State::Preparing | State::WaitingForBrowser { .. } | State::Exchanging
        )
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Event {
    Started,
    SignInRequested,
    PrepareCompleted(Result<PreparedSignIn, String>),
    CallbackReceived(Result<BrowserCallback, String>),
    ExchangeCompleted(Result<AuthSession, String>),
    RestoreCompleted(Result<Option<AuthSession>, String>),
    SignOutRequested,
    SignOutCompleted(Result<(), String>),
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

pub type PrepareActor = dyn Fn() -> Result<PreparedSignIn, String> + Send + Sync + 'static;
pub type WaitForBrowserActor =
    dyn Fn(String, String) -> Result<BrowserCallback, String> + Send + Sync + 'static;
pub type ExchangeActor =
    dyn Fn(String, String, String) -> Result<AuthSession, String> + Send + Sync + 'static;
pub type RestoreActor = dyn Fn() -> Result<Option<AuthSession>, String> + Send + Sync + 'static;
pub type SignOutActor = dyn Fn() -> Result<(), String> + Send + Sync + 'static;

pub struct Actors {
    pub prepare: Arc<PrepareActor>,
    pub wait_for_browser: Arc<WaitForBrowserActor>,
    pub exchange: Arc<ExchangeActor>,
    pub restore: Arc<RestoreActor>,
    pub sign_out: Arc<SignOutActor>,
}

pub struct AuthMachine {
    pub state: State,
    actors: Actors,
    sender: Sender<Event>,
    receiver: Receiver<Event>,
}

impl AuthMachine {
    pub fn new(configuration: AuthConfiguration) -> Self {
        let wait_configuration = configuration.clone();
        let exchange_configuration = configuration.clone();
        let restore_configuration = configuration.clone();
        let sign_out_configuration = configuration;
        let actors = Actors {
            prepare: Arc::new(prepare_sign_in),
            wait_for_browser: Arc::new(move |state, verifier| {
                wait_for_browser(&wait_configuration, &state, &verifier)
            }),
            exchange: Arc::new(move |code, verifier, redirect_uri| {
                exchange_code(&exchange_configuration, &code, &verifier, &redirect_uri)
            }),
            restore: Arc::new(move || restore_session(&restore_configuration)),
            sign_out: Arc::new(move || sign_out_session(&sign_out_configuration)),
        };
        Self::with_actors(actors)
    }

    pub fn with_actors(actors: Actors) -> Self {
        let (sender, receiver) = std::sync::mpsc::channel();
        Self {
            state: State::Loading,
            actors,
            sender,
            receiver,
        }
    }

    pub fn transition(state: &State, event: &Event) -> Transition {
        transition(state, event)
    }

    pub fn send(&mut self, event: Event) {
        let next = Self::transition(&self.state, &event);
        self.state = next.state;
        for effect in next.effects {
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
                let prepare = Arc::clone(&self.actors.prepare);
                thread::spawn(move || {
                    let _ = sender.send(Event::PrepareCompleted(prepare()));
                });
            }
            Effect::WaitForBrowser { state, verifier } => {
                let wait_for_browser = Arc::clone(&self.actors.wait_for_browser);
                thread::spawn(move || {
                    let _ = sender.send(Event::CallbackReceived(wait_for_browser(state, verifier)));
                });
            }
            Effect::ExchangeCode {
                code,
                verifier,
                redirect_uri,
            } => {
                let exchange = Arc::clone(&self.actors.exchange);
                thread::spawn(move || {
                    let _ = sender.send(Event::ExchangeCompleted(exchange(
                        code,
                        verifier,
                        redirect_uri,
                    )));
                });
            }
            Effect::RestoreSession => {
                let restore = Arc::clone(&self.actors.restore);
                thread::spawn(move || {
                    let _ = sender.send(Event::RestoreCompleted(restore()));
                });
            }
            Effect::SignOut => {
                let sign_out = Arc::clone(&self.actors.sign_out);
                thread::spawn(move || {
                    let _ = sender.send(Event::SignOutCompleted(sign_out()));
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
    match (state, event) {
        (State::Loading | State::Failed { .. }, Event::Started) => Transition {
            state: State::Loading,
            effects: vec![Effect::RestoreSession],
        },
        (State::Loading, Event::RestoreCompleted(Ok(Some(session)))) => Transition {
            state: State::Authenticated {
                user: session.user.clone(),
            },
            effects: Vec::new(),
        },
        (State::Loading, Event::RestoreCompleted(Ok(None))) => Transition {
            state: State::SignedOut,
            effects: Vec::new(),
        },
        (State::Loading, Event::RestoreCompleted(Err(message))) => Transition {
            state: State::Failed {
                message: message.clone(),
            },
            effects: Vec::new(),
        },
        (State::SignedOut | State::Failed { .. }, Event::SignInRequested) => Transition {
            state: State::Preparing,
            effects: vec![Effect::PrepareSignIn],
        },
        (State::Preparing, Event::PrepareCompleted(Ok(prepared))) => Transition {
            state: State::WaitingForBrowser {
                state: prepared.state.clone(),
                verifier: prepared.verifier.clone(),
            },
            effects: vec![Effect::WaitForBrowser {
                state: prepared.state.clone(),
                verifier: prepared.verifier.clone(),
            }],
        },
        (State::Preparing, Event::PrepareCompleted(Err(message))) => Transition {
            state: State::Failed {
                message: message.clone(),
            },
            effects: Vec::new(),
        },
        (State::WaitingForBrowser { state, verifier }, Event::CallbackReceived(Ok(callback))) => {
            if callback.state != *state {
                return Transition {
                    state: State::Failed {
                        message: "The sign-in response state did not match. Please try again."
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
        (State::WaitingForBrowser { .. }, Event::CallbackReceived(Err(message))) => Transition {
            state: State::Failed {
                message: message.clone(),
            },
            effects: Vec::new(),
        },
        (State::Exchanging, Event::ExchangeCompleted(Ok(session))) => Transition {
            state: State::Authenticated {
                user: session.user.clone(),
            },
            effects: Vec::new(),
        },
        (State::Exchanging, Event::ExchangeCompleted(Err(message))) => Transition {
            state: State::Failed {
                message: message.clone(),
            },
            effects: Vec::new(),
        },
        (State::Authenticated { .. }, Event::SignOutRequested) => Transition {
            state: State::Loading,
            effects: vec![Effect::SignOut],
        },
        (State::Authenticated { .. }, Event::AccountSettingsRequested) => Transition {
            state: state.clone(),
            effects: vec![Effect::OpenAccountSettings],
        },
        (State::Loading, Event::SignOutCompleted(Ok(()))) => Transition {
            state: State::SignedOut,
            effects: Vec::new(),
        },
        (State::Loading, Event::SignOutCompleted(Err(message))) => Transition {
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

pub fn pkce_challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

fn generate_pkce_verifier() -> String {
    let first = Uuid::new_v4();
    let second = Uuid::new_v4();
    let mut verifier = String::with_capacity(64);
    verifier.push_str(&first.simple().to_string());
    verifier.push_str(&second.simple().to_string());
    verifier
}

fn prepare_sign_in() -> Result<PreparedSignIn, String> {
    Ok(PreparedSignIn {
        state: Uuid::new_v4().to_string(),
        verifier: generate_pkce_verifier(),
    })
}

fn append_path(base: &str, segments: &[&str]) -> Result<Url, String> {
    let mut url = Url::parse(base)
        .map_err(|error| format!("The configured URL '{base}' is invalid: {error}"))?;
    {
        let mut path_segments = url
            .path_segments_mut()
            .map_err(|_| format!("The configured URL '{base}' cannot be used as a base."))?;
        for segment in segments {
            path_segments.push(segment);
        }
    }
    Ok(url)
}

pub fn sign_in_url(
    web_base_url: &str,
    state: &str,
    verifier: &str,
    redirect_uri: &str,
) -> Result<String, String> {
    let mut url = append_path(web_base_url, &["desktop", "sign-in"])?;
    url.query_pairs_mut()
        .append_pair("state", state)
        .append_pair("code_challenge", &pkce_challenge(verifier))
        .append_pair("code_challenge_method", "S256")
        .append_pair("redirect_uri", redirect_uri);
    Ok(url.into())
}

fn wait_for_browser(
    configuration: &AuthConfiguration,
    state: &str,
    verifier: &str,
) -> Result<BrowserCallback, String> {
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .map_err(|error| format!("Couldn't start the local sign-in callback: {error}"))?;
    let port = listener
        .local_addr()
        .map_err(|error| format!("Couldn't inspect the local sign-in callback: {error}"))?
        .port();
    let redirect_uri = format!("http://127.0.0.1:{port}/callback");
    let sign_in_url = sign_in_url(&configuration.web_base_url, state, verifier, &redirect_uri)?;
    webbrowser::open(&sign_in_url)
        .map_err(|error| format!("Couldn't open your web browser: {error}"))?;
    let (mut stream, _) = accept_callback(&listener)?;
    let request = read_callback_request(&mut stream)?;
    let callback = parse_callback_request(&request);
    write_callback_response(&mut stream)?;
    let callback = callback?;
    Ok(BrowserCallback {
        code: callback.code,
        state: callback.state,
        redirect_uri,
    })
}

fn accept_callback(listener: &TcpListener) -> Result<(TcpStream, std::net::SocketAddr), String> {
    listener
        .set_nonblocking(true)
        .map_err(|error| format!("Couldn't configure the local sign-in callback: {error}"))?;
    let deadline = Instant::now() + CALLBACK_TIMEOUT;
    loop {
        match listener.accept() {
            Ok(connection) => return Ok(connection),
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                if Instant::now() >= deadline {
                    return Err(
                        "Timed out waiting for the browser to finish signing in.".to_string()
                    );
                }
                thread::sleep(Duration::from_millis(25));
            }
            Err(error) => {
                return Err(format!(
                    "Couldn't accept the browser callback connection: {error}"
                ));
            }
        }
    }
}

fn read_callback_request(stream: &mut TcpStream) -> Result<String, String> {
    stream
        .set_read_timeout(Some(CALLBACK_READ_TIMEOUT))
        .map_err(|error| format!("Couldn't configure the browser callback: {error}"))?;
    let mut reader = BufReader::new(stream);
    let mut request = String::new();
    loop {
        let mut line = String::new();
        let bytes_read = reader
            .read_line(&mut line)
            .map_err(|error| format!("Couldn't read the browser callback: {error}"))?;
        if bytes_read == 0 {
            break;
        }
        if request.len() + line.len() > MAXIMUM_CALLBACK_REQUEST_BYTES {
            return Err("The browser callback request was too large.".to_string());
        }
        request.push_str(&line);
        if line == "\r\n" || line == "\n" {
            break;
        }
    }
    if request.is_empty() {
        return Err("The browser callback was empty.".to_string());
    }
    Ok(request)
}

pub fn parse_callback_request(request: &str) -> Result<CallbackQuery, String> {
    let request_line = request
        .lines()
        .next()
        .ok_or_else(|| "The browser callback was empty.".to_string())?;
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or_default();
    let target = parts.next().unwrap_or_default();
    if method != "GET" {
        return Err("The browser callback was not a GET request.".to_string());
    }
    if target.is_empty() {
        return Err("The browser callback did not include a request target.".to_string());
    }
    parse_callback_target(target)
}

pub fn parse_callback_target(target: &str) -> Result<CallbackQuery, String> {
    let callback_url = Url::parse("http://127.0.0.1")
        .and_then(|base| base.join(target))
        .map_err(|error| format!("The browser callback URL was invalid: {error}"))?;
    if callback_url.path() != "/callback" {
        return Err("The browser callback path was not /callback.".to_string());
    }
    let mut code = None;
    let mut state = None;
    for (name, value) in callback_url.query_pairs() {
        match name.as_ref() {
            "code" => code = Some(value.into_owned()),
            "state" => state = Some(value.into_owned()),
            _ => {}
        }
    }
    Ok(CallbackQuery {
        code: code
            .filter(|value| !value.is_empty())
            .ok_or_else(|| "The browser callback did not include a code.".to_string())?,
        state: state
            .filter(|value| !value.is_empty())
            .ok_or_else(|| "The browser callback did not include a state.".to_string())?,
    })
}

fn write_callback_response(stream: &mut TcpStream) -> Result<(), String> {
    let response = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        CALLBACK_HTML.len(),
        CALLBACK_HTML
    );
    stream
        .write_all(response.as_bytes())
        .map_err(|error| format!("Couldn't respond to the browser callback: {error}"))?;
    stream
        .flush()
        .map_err(|error| format!("Couldn't finish the browser callback response: {error}"))
}

#[derive(Deserialize)]
struct ExchangeEnvelope {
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

fn parse_exchange_response(body: &[u8]) -> Result<AuthSession, String> {
    let envelope: ExchangeEnvelope = serde_json::from_slice(body)
        .map_err(|error| format!("The sign-in response was invalid: {error}"))?;
    if envelope.kind != "desktop.session.created" {
        return Err(format!(
            "The sign-in response type '{}' was not expected.",
            envelope.kind
        ));
    }
    Ok(AuthSession {
        user: envelope.payload.user,
        token: envelope.payload.token,
        expires_at: envelope.payload.expires_at,
    })
}

#[derive(Serialize, Deserialize)]
struct StoredSession {
    token: String,
    #[serde(rename = "userId")]
    user_id: String,
    #[serde(rename = "expiresAt")]
    expires_at: i64,
}

#[derive(Deserialize)]
struct SessionReadEnvelope {
    #[serde(rename = "type")]
    kind: String,
    payload: SessionReadPayload,
}

#[derive(Deserialize)]
struct SessionReadPayload {
    user: AuthUser,
}

fn parse_session_read_response(body: &[u8]) -> Result<AuthUser, String> {
    let envelope: SessionReadEnvelope = serde_json::from_slice(body)
        .map_err(|error| format!("The session response was invalid: {error}"))?;
    if envelope.kind != "session.read" {
        return Err(format!(
            "The session response type '{}' was not expected.",
            envelope.kind
        ));
    }
    Ok(envelope.payload.user)
}

fn api_agent() -> ureq::Agent {
    ureq::Agent::new_with_config(
        ureq::Agent::config_builder()
            .timeout_global(Some(API_TIMEOUT))
            .http_status_as_error(false)
            .build(),
    )
}

fn api_error(action: &str, status: u16, body: &[u8]) -> String {
    let body = String::from_utf8_lossy(body);
    let body = body.trim();
    if body.is_empty() {
        format!("{action}: HTTP {status}")
    } else {
        format!("{action}: HTTP {status}: {body}")
    }
}

fn session_entry() -> Result<keyring::v1::Entry, String> {
    keyring::v1::Entry::new(KEYRING_SERVICE, KEYRING_ACCOUNT)
        .map_err(|error| format!("Couldn't access the system keyring: {error}"))
}

fn delete_credential(entry: &keyring::v1::Entry) -> Result<(), String> {
    match entry.delete_credential() {
        Ok(()) | Err(keyring::v1::Error::NoEntry) => Ok(()),
        Err(error) => Err(format!(
            "Couldn't remove the saved session from the system keyring: {error}"
        )),
    }
}

fn store_session(session: &AuthSession) -> Result<(), String> {
    let stored = StoredSession {
        token: session.token.clone(),
        user_id: session.user.id.clone(),
        expires_at: session.expires_at,
    };
    let json = serde_json::to_string(&stored)
        .map_err(|error| format!("Couldn't encode the saved session: {error}"))?;
    session_entry()?
        .set_password(&json)
        .map_err(|error| format!("Couldn't save the session to the system keyring: {error}"))
}

fn exchange_code(
    configuration: &AuthConfiguration,
    code: &str,
    verifier: &str,
    redirect_uri: &str,
) -> Result<AuthSession, String> {
    let url = append_path(
        &configuration.api_base_url,
        &["desktop", "session", "exchange"],
    )?;
    let request_body = serde_json::to_vec(&json!({
        "code": code,
        "code_verifier": verifier,
        "redirect_uri": redirect_uri,
    }))
    .map_err(|error| format!("Couldn't encode the sign-in request: {error}"))?;
    let mut response = api_agent()
        .post(url.as_str())
        .header("Accept", "application/json")
        .header("Content-Type", "application/json")
        .send(request_body)
        .map_err(|error| format!("Couldn't complete sign-in: {error}"))?;
    let status = response.status().as_u16();
    let body = response
        .body_mut()
        .read_to_vec()
        .map_err(|error| format!("Couldn't read the sign-in response: {error}"))?;
    if !(200..300).contains(&status) {
        return Err(api_error("Couldn't complete sign-in", status, &body));
    }
    let session = parse_exchange_response(&body)?;
    store_session(&session)?;
    Ok(session)
}

fn read_session(
    configuration: &AuthConfiguration,
    stored: &StoredSession,
) -> Result<Option<AuthUser>, String> {
    let url = append_path(
        &configuration.api_base_url,
        &["user", &stored.user_id, "transition"],
    )?;
    let request_body = serde_json::to_vec(&json!({ "type": "session.read" }))
        .map_err(|error| format!("Couldn't encode the session request: {error}"))?;
    let mut response = api_agent()
        .post(url.as_str())
        .header("Accept", "application/json")
        .header("Content-Type", "application/json")
        .header("Authorization", format!("Bearer {}", stored.token))
        .send(request_body)
        .map_err(|error| format!("Couldn't read your session: {error}"))?;
    let status = response.status().as_u16();
    let body = response
        .body_mut()
        .read_to_vec()
        .map_err(|error| format!("Couldn't read the session response: {error}"))?;
    if status == 401 || status == 403 {
        return Ok(None);
    }
    if !(200..300).contains(&status) {
        return Err(api_error("Couldn't read your session", status, &body));
    }
    parse_session_read_response(&body).map(Some)
}

fn restore_session(configuration: &AuthConfiguration) -> Result<Option<AuthSession>, String> {
    let entry = session_entry()?;
    let json = match entry.get_password() {
        Ok(json) => json,
        Err(keyring::v1::Error::NoEntry) => return Ok(None),
        Err(error) => return Err(format!("Couldn't read the saved session: {error}")),
    };
    let stored: StoredSession = match serde_json::from_str(&json) {
        Ok(stored) => stored,
        Err(_) => {
            delete_credential(&entry)?;
            return Ok(None);
        }
    };
    match read_session(configuration, &stored)? {
        Some(user) => Ok(Some(AuthSession {
            user,
            token: stored.token,
            expires_at: stored.expires_at,
        })),
        None => {
            delete_credential(&entry)?;
            Ok(None)
        }
    }
}

fn end_session(configuration: &AuthConfiguration, stored: &StoredSession) -> Result<(), String> {
    let url = append_path(
        &configuration.api_base_url,
        &["user", &stored.user_id, "transition"],
    )?;
    let request_body = serde_json::to_vec(&json!({ "type": "session.ended" }))
        .map_err(|error| format!("Couldn't encode the sign-out request: {error}"))?;
    let mut response = api_agent()
        .post(url.as_str())
        .header("Accept", "application/json")
        .header("Content-Type", "application/json")
        .header("Authorization", format!("Bearer {}", stored.token))
        .send(request_body)
        .map_err(|error| format!("Couldn't end the remote session: {error}"))?;
    let status = response.status().as_u16();
    let body = response
        .body_mut()
        .read_to_vec()
        .map_err(|error| format!("Couldn't read the sign-out response: {error}"))?;
    if !(200..300).contains(&status) {
        return Err(api_error("Couldn't end the remote session", status, &body));
    }
    Ok(())
}

fn sign_out_session(configuration: &AuthConfiguration) -> Result<(), String> {
    let entry = session_entry()?;
    let json = match entry.get_password() {
        Ok(json) => json,
        Err(keyring::v1::Error::NoEntry) => return Ok(()),
        Err(error) => return Err(format!("Couldn't read the saved session: {error}")),
    };
    let stored: StoredSession = match serde_json::from_str(&json) {
        Ok(stored) => stored,
        Err(_) => {
            delete_credential(&entry)?;
            return Ok(());
        }
    };
    let network_result = end_session(configuration, &stored);
    let delete_result = delete_credential(&entry);
    match (network_result, delete_result) {
        (Ok(()), Ok(())) => Ok(()),
        (Err(network_error), Ok(())) => Err(network_error),
        (Ok(()), Err(delete_error)) => Err(delete_error),
        (Err(network_error), Err(delete_error)) => {
            Err(format!("{network_error} Also, {delete_error}"))
        }
    }
}

#[cfg(test)]
#[path = "auth_machine.test.rs"]
mod tests;
