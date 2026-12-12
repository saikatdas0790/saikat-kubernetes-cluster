use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use super::{
    Actors, AuthConfiguration, AuthSession, AuthUser, BrowserCallback, CallbackQuery,
    DesktopAuthMachine, Effect, Event, PreparedSignIn, State, StoredSession, build_sign_in_url,
    code_challenge, parse_callback_request_line, parse_callback_target, parse_exchange_response,
    prepare_sign_in,
};
use serde_json::json;
use uuid::Uuid;

fn user() -> AuthUser {
    AuthUser {
        id: "user-1".to_string(),
        name: "ada@example.com".to_string(),
        display_name: "Ada Lovelace".to_string(),
    }
}

fn session() -> AuthSession {
    AuthSession {
        user: user(),
        token: "desktop-token".to_string(),
        expires_at: 1_800_000_000_000,
    }
}

fn configuration() -> AuthConfiguration {
    AuthConfiguration {
        web_base_url: "https://web.example.test".to_string(),
        api_base_url: "https://api.example.test".to_string(),
    }
}

fn idle_actors() -> Actors {
    Actors {
        prepare_sign_in: Arc::new(|| {
            Ok(PreparedSignIn {
                state: "state-1".to_string(),
                verifier: "verifier-1".to_string(),
            })
        }),
        wait_for_browser: Arc::new(|_, _| Err("not used".to_string())),
        exchange_code: Arc::new(|_, _, _| Err("not used".to_string())),
        restore_session: Arc::new(|| Ok(None)),
        sign_out: Arc::new(|| Ok(())),
    }
}

fn wait_for_state(machine: &mut DesktopAuthMachine, predicate: impl Fn(&State) -> bool) {
    let deadline = Instant::now() + Duration::from_secs(2);
    loop {
        machine.drain_events();
        if predicate(&machine.state) {
            return;
        }
        assert!(
            Instant::now() < deadline,
            "timed out waiting for auth state: {:?}",
            machine.state
        );
        thread::sleep(Duration::from_millis(2));
    }
}

#[test]
fn pkce_verifier_is_two_uuid_simple_strings_and_state_is_a_uuid() {
    let first = prepare_sign_in().expect("prepare sign-in");
    let second = prepare_sign_in().expect("prepare sign-in");

    assert_eq!(first.verifier.len(), 64);
    assert!(first.verifier.bytes().all(|byte| byte.is_ascii_hexdigit()));
    assert_ne!(first.verifier, second.verifier);
    assert!(Uuid::parse_str(&first.state).is_ok());
    assert_ne!(first.state, second.state);
}

#[test]
fn pkce_challenge_is_unpadded_base64url_sha256() {
    assert_eq!(
        code_challenge("abc"),
        "ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0"
    );
    assert!(!code_challenge("abc").contains('='));
}

#[test]
fn sign_in_url_carries_the_loopback_pkce_contract() {
    let url = build_sign_in_url(
        "https://agentp.lease/",
        "state-1",
        "verifier",
        "http://127.0.0.1:49152/callback",
    );

    assert!(url.starts_with("https://agentp.lease/desktop/sign-in?"));
    assert!(url.contains("state=state-1"));
    assert!(url.contains(&format!("code_challenge={}", code_challenge("verifier"))));
    assert!(url.contains("code_challenge_method=S256"));
    assert!(url.contains("redirect_uri=http%3A%2F%2F127.0.0.1%3A49152%2Fcallback"));
}

#[test]
fn callback_parser_accepts_encoded_code_and_state() {
    let query = parse_callback_request_line("GET /callback?code=abc%20123&state=state-1 HTTP/1.1")
        .expect("callback request");
    assert_eq!(
        query,
        CallbackQuery {
            code: "abc 123".to_string(),
            state: "state-1".to_string(),
        }
    );

    assert_eq!(
        parse_callback_target("/callback?code=code&state=state").expect("callback target"),
        CallbackQuery {
            code: "code".to_string(),
            state: "state".to_string(),
        }
    );
}

#[test]
fn callback_parser_rejects_wrong_paths_and_missing_values() {
    assert!(
        parse_callback_target("/other?code=code&state=state")
            .expect_err("wrong path")
            .contains("/callback")
    );
    assert!(
        parse_callback_target("/callback?code=code")
            .expect_err("missing state")
            .contains("state")
    );
    assert!(
        parse_callback_request_line("POST /callback?code=code&state=state HTTP/1.1")
            .expect_err("wrong method")
            .contains("GET")
    );
}

#[test]
fn started_restores_the_keyring_session() {
    let transition = DesktopAuthMachine::transition(&State::Loading, &Event::Started);
    assert_eq!(transition.state, State::Loading);
    assert_eq!(transition.effects, vec![Effect::RestoreSession]);

    let restored = DesktopAuthMachine::transition(
        &State::Loading,
        &Event::SessionRestored(Ok(Some(session()))),
    );
    assert_eq!(restored.state, State::Authenticated { user: user() });
    assert!(restored.effects.is_empty());

    let signed_out =
        DesktopAuthMachine::transition(&State::Loading, &Event::SessionRestored(Ok(None)));
    assert_eq!(signed_out.state, State::SignedOut);

    let failed = DesktopAuthMachine::transition(
        &State::Loading,
        &Event::SessionRestored(Err("network unavailable".to_string())),
    );
    assert_eq!(
        failed.state,
        State::Failed {
            message: "network unavailable".to_string()
        }
    );
}

#[test]
fn sign_in_preparation_moves_to_waiting_for_browser() {
    for state in [
        State::SignedOut,
        State::Failed {
            message: "previous failure".to_string(),
        },
    ] {
        let requested = DesktopAuthMachine::transition(&state, &Event::SignInRequested);
        assert_eq!(requested.state, State::Preparing);
        assert_eq!(requested.effects, vec![Effect::PrepareSignIn]);
    }

    let prepared = DesktopAuthMachine::transition(
        &State::Preparing,
        &Event::SignInPrepared(Ok(PreparedSignIn {
            state: "state-1".to_string(),
            verifier: "verifier-1".to_string(),
        })),
    );
    assert_eq!(
        prepared.state,
        State::WaitingForBrowser {
            state: "state-1".to_string(),
            verifier: "verifier-1".to_string(),
        }
    );
    assert_eq!(
        prepared.effects,
        vec![Effect::WaitForBrowser {
            state: "state-1".to_string(),
            verifier: "verifier-1".to_string(),
        }]
    );

    let failed = DesktopAuthMachine::transition(
        &State::Preparing,
        &Event::SignInPrepared(Err("randomness unavailable".to_string())),
    );
    assert!(matches!(failed.state, State::Failed { .. }));
}

#[test]
fn matching_browser_state_starts_the_exchange() {
    let waiting = State::WaitingForBrowser {
        state: "expected-state".to_string(),
        verifier: "verifier".to_string(),
    };
    let callback = BrowserCallback {
        code: "authorization-code".to_string(),
        state: "expected-state".to_string(),
        redirect_uri: "http://127.0.0.1:49152/callback".to_string(),
    };
    let transition =
        DesktopAuthMachine::transition(&waiting, &Event::BrowserCallbackReceived(Ok(callback)));
    assert_eq!(transition.state, State::Exchanging);
    assert_eq!(
        transition.effects,
        vec![Effect::ExchangeCode {
            code: "authorization-code".to_string(),
            verifier: "verifier".to_string(),
            redirect_uri: "http://127.0.0.1:49152/callback".to_string(),
        }]
    );
}

#[test]
fn callback_state_mismatch_fails_without_exchanging_the_code() {
    let waiting = State::WaitingForBrowser {
        state: "expected-state".to_string(),
        verifier: "verifier".to_string(),
    };
    let callback = BrowserCallback {
        code: "authorization-code".to_string(),
        state: "attacker-state".to_string(),
        redirect_uri: "http://127.0.0.1:49152/callback".to_string(),
    };
    let transition =
        DesktopAuthMachine::transition(&waiting, &Event::BrowserCallbackReceived(Ok(callback)));
    match transition.state {
        State::Failed { message } => {
            assert!(message.contains("state"));
            assert!(message.contains("did not match"));
        }
        state => panic!("expected failed state, got {state:?}"),
    }
    assert!(transition.effects.is_empty());
}

#[test]
fn exchange_success_authenticates_and_failure_is_visible() {
    let authenticated =
        DesktopAuthMachine::transition(&State::Exchanging, &Event::SessionExchanged(Ok(session())));
    assert_eq!(authenticated.state, State::Authenticated { user: user() });
    assert!(authenticated.effects.is_empty());

    let failed = DesktopAuthMachine::transition(
        &State::Exchanging,
        &Event::SessionExchanged(Err("invalid code".to_string())),
    );
    assert_eq!(
        failed.state,
        State::Failed {
            message: "invalid code".to_string()
        }
    );
}

#[test]
fn sign_out_clears_the_ui_then_reports_network_failure() {
    let requested = DesktopAuthMachine::transition(
        &State::Authenticated { user: user() },
        &Event::SignOutRequested,
    );
    assert_eq!(requested.state, State::SignedOut);
    assert_eq!(requested.effects, vec![Effect::SignOut]);

    let completed = DesktopAuthMachine::transition(&State::SignedOut, &Event::SessionEnded(Ok(())));
    assert_eq!(completed.state, State::SignedOut);

    let failed = DesktopAuthMachine::transition(
        &State::SignedOut,
        &Event::SessionEnded(Err("network unavailable".to_string())),
    );
    assert_eq!(
        failed.state,
        State::Failed {
            message: "network unavailable".to_string()
        }
    );
}

#[test]
fn out_of_order_events_leave_state_and_effects_untouched() {
    let cases = [
        (
            State::Authenticated { user: user() },
            Event::SignInRequested,
        ),
        (State::SignedOut, Event::SessionExchanged(Ok(session()))),
        (
            State::WaitingForBrowser {
                state: "state-1".to_string(),
                verifier: "verifier-1".to_string(),
            },
            Event::SessionEnded(Ok(())),
        ),
    ];
    for (state, event) in cases {
        let transition = DesktopAuthMachine::transition(&state, &event);
        assert_eq!(transition.state, state);
        assert!(transition.effects.is_empty());
    }
}

#[test]
fn exchange_response_parsing_reads_the_desktop_session_contract() {
    let response = json!({
        "type": "desktop.session.created",
        "payload": {
            "user": {
                "id": "user-1",
                "name": "ada@example.com",
                "displayName": "Ada Lovelace"
            },
            "token": "desktop-token",
            "expiresAt": 1_800_000_000_000_i64
        }
    })
    .to_string();

    let parsed = parse_exchange_response(&response).expect("exchange response");
    assert_eq!(parsed, session());
    assert_eq!(
        serde_json::to_value(StoredSession::from(&parsed)).expect("stored session"),
        json!({
            "token": "desktop-token",
            "userId": "user-1",
            "expiresAt": 1_800_000_000_000_i64
        })
    );

    let wrong_type = response.replace("desktop.session.created", "session.created");
    assert!(
        parse_exchange_response(&wrong_type)
            .expect_err("wrong response type")
            .contains("type")
    );
    assert!(parse_exchange_response("{}").is_err());
}

#[test]
fn actor_completions_drive_the_complete_browser_flow() {
    let prepared = PreparedSignIn {
        state: "state-1".to_string(),
        verifier: "verifier-1".to_string(),
    };
    let exchange_calls = Arc::new(Mutex::new(Vec::new()));
    let actors = Actors {
        prepare_sign_in: Arc::new({
            let prepared = prepared.clone();
            move || Ok(prepared.clone())
        }),
        wait_for_browser: Arc::new({
            let prepared = prepared.clone();
            move |state, verifier| {
                assert_eq!(state, prepared.state);
                assert_eq!(verifier, prepared.verifier);
                Ok(BrowserCallback {
                    code: "authorization-code".to_string(),
                    state: prepared.state.clone(),
                    redirect_uri: "http://127.0.0.1:49152/callback".to_string(),
                })
            }
        }),
        exchange_code: Arc::new({
            let exchange_calls = Arc::clone(&exchange_calls);
            move |code, verifier, redirect_uri| {
                *exchange_calls.lock().expect("exchange calls") =
                    vec![(code, verifier, redirect_uri)];
                Ok(session())
            }
        }),
        restore_session: Arc::new(|| Ok(None)),
        sign_out: Arc::new(|| Ok(())),
    };
    let mut machine = DesktopAuthMachine::with_actors(configuration(), actors);

    machine.send(Event::Started);
    wait_for_state(&mut machine, |state| matches!(state, State::SignedOut));
    machine.send(Event::SignInRequested);
    assert_eq!(machine.state, State::Preparing);
    wait_for_state(&mut machine, |state| {
        matches!(state, State::Authenticated { .. })
    });
    assert_eq!(machine.state, State::Authenticated { user: user() });
    assert_eq!(
        *exchange_calls.lock().expect("exchange calls"),
        vec![(
            "authorization-code".to_string(),
            "verifier-1".to_string(),
            "http://127.0.0.1:49152/callback".to_string(),
        )]
    );
}

#[test]
fn restore_actor_results_arrive_through_the_machine_channel() {
    let actors = Actors {
        restore_session: Arc::new(|| Ok(Some(session()))),
        ..idle_actors()
    };
    let mut machine = DesktopAuthMachine::with_actors(configuration(), actors);
    machine.send(Event::Started);
    wait_for_state(&mut machine, |state| {
        matches!(state, State::Authenticated { .. })
    });
    assert_eq!(machine.state, State::Authenticated { user: user() });

    let actors = Actors {
        restore_session: Arc::new(|| Err("keyring locked".to_string())),
        ..idle_actors()
    };
    let mut machine = DesktopAuthMachine::with_actors(configuration(), actors);
    machine.send(Event::Started);
    wait_for_state(&mut machine, |state| matches!(state, State::Failed { .. }));
    assert_eq!(
        machine.state,
        State::Failed {
            message: "keyring locked".to_string()
        }
    );
}

#[test]
fn sign_out_actor_results_arrive_through_the_machine_channel() {
    let sign_out_calls = Arc::new(Mutex::new(0));
    let actors = Actors {
        restore_session: Arc::new(|| Ok(Some(session()))),
        sign_out: Arc::new({
            let sign_out_calls = Arc::clone(&sign_out_calls);
            move || {
                *sign_out_calls.lock().expect("sign-out calls") += 1;
                Err("network unavailable".to_string())
            }
        }),
        ..idle_actors()
    };
    let mut machine = DesktopAuthMachine::with_actors(configuration(), actors);
    machine.send(Event::Started);
    wait_for_state(&mut machine, |state| {
        matches!(state, State::Authenticated { .. })
    });

    machine.send(Event::SignOutRequested);
    assert_eq!(machine.state, State::SignedOut);
    wait_for_state(&mut machine, |state| matches!(state, State::Failed { .. }));
    assert_eq!(*sign_out_calls.lock().expect("sign-out calls"), 1);
    assert_eq!(
        machine.state,
        State::Failed {
            message: "network unavailable".to_string()
        }
    );
}

#[test]
fn apply_returns_effects_without_running_them_for_reactor() {
    let mut machine = DesktopAuthMachine::with_actors(configuration(), idle_actors());
    let effects = machine.apply(Event::Started);
    assert_eq!(machine.state, State::Loading);
    assert_eq!(effects, vec![Effect::RestoreSession]);
}

#[test]
fn account_settings_opens_the_browser_from_an_authenticated_session() {
    let authenticated = State::Authenticated { user: user() };
    let transition =
        DesktopAuthMachine::transition(&authenticated, &Event::AccountSettingsRequested);

    assert_eq!(transition.state, authenticated);
    assert_eq!(transition.effects, vec![Effect::OpenAccountSettings]);
}
