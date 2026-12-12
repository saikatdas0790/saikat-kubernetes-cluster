use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::{Duration, Instant};

use super::{
    Actors, AuthMachine, AuthSession, AuthUser, BrowserCallback, CallbackQuery, Effect, Event,
    PreparedSignIn, State, Transition, generate_pkce_verifier, parse_callback_request,
    parse_callback_target, parse_exchange_response, pkce_challenge, sign_in_url,
};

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
        token: "token-123".to_string(),
        expires_at: 1_800_000_000_000,
    }
}

fn prepared() -> PreparedSignIn {
    PreparedSignIn {
        state: "state-123".to_string(),
        verifier: "verifier-123".to_string(),
    }
}

fn callback() -> BrowserCallback {
    BrowserCallback {
        code: "code-123".to_string(),
        state: "state-123".to_string(),
        redirect_uri: "http://127.0.0.1:4321/callback".to_string(),
    }
}

fn idle_actors() -> Actors {
    Actors {
        prepare: Arc::new(|| Ok(prepared())),
        wait_for_browser: Arc::new(|_, _| Err("not used".to_string())),
        exchange: Arc::new(|_, _, _| Err("not used".to_string())),
        restore: Arc::new(|| Ok(None)),
        sign_out: Arc::new(|| Ok(())),
    }
}

fn wait_for_state(machine: &mut AuthMachine, predicate: impl Fn(&State) -> bool) {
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
fn pkce_verifiers_are_two_simple_uuids() {
    let verifier = generate_pkce_verifier();
    assert_eq!(verifier.len(), 64);
    assert!(verifier.bytes().all(|byte| byte.is_ascii_hexdigit()));
    assert_ne!(verifier, generate_pkce_verifier());
}

#[test]
fn pkce_challenge_matches_the_s256_test_vector() {
    assert_eq!(
        pkce_challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
        "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
    );
}

#[test]
fn sign_in_url_contains_the_pkce_and_loopback_parameters() {
    let url = sign_in_url(
        "https://agentp.lease",
        "state-123",
        "verifier-123",
        "http://127.0.0.1:4321/callback",
    )
    .expect("build sign-in URL");
    assert!(url.starts_with("https://agentp.lease/desktop/sign-in?"));
    assert!(url.contains("state=state-123"));
    assert!(url.contains("code_challenge_method=S256"));
    assert!(url.contains("redirect_uri=http%3A%2F%2F127.0.0.1%3A4321%2Fcallback"));
}

#[test]
fn callback_request_parsing_extracts_code_and_state() {
    let request = "GET /callback?code=code-123&state=state-123 HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n";
    assert_eq!(
        parse_callback_request(request).expect("parse callback"),
        CallbackQuery {
            code: "code-123".to_string(),
            state: "state-123".to_string(),
        }
    );
}

#[test]
fn callback_parsing_rejects_wrong_paths_and_missing_values() {
    assert!(parse_callback_target("/other?code=code&state=state").is_err());
    assert!(parse_callback_target("/callback?code=code").is_err());
    assert!(parse_callback_target("/callback?state=state").is_err());
    assert!(parse_callback_request("POST /callback?code=code&state=state HTTP/1.1").is_err());
}

#[test]
fn started_restores_a_saved_session() {
    let started = AuthMachine::transition(&State::Loading, &Event::Started);
    assert_eq!(
        started,
        Transition {
            state: State::Loading,
            effects: vec![Effect::RestoreSession],
        }
    );

    let restored = AuthMachine::transition(
        &State::Loading,
        &Event::RestoreCompleted(Ok(Some(session()))),
    );
    assert_eq!(restored.state, State::Authenticated { user: user() });
    assert!(restored.effects.is_empty());

    let signed_out = AuthMachine::transition(&State::Loading, &Event::RestoreCompleted(Ok(None)));
    assert_eq!(signed_out.state, State::SignedOut);
    assert!(signed_out.effects.is_empty());

    let retried = AuthMachine::transition(
        &State::Failed {
            message: "keyring unavailable".to_string(),
        },
        &Event::Started,
    );
    assert_eq!(
        retried,
        Transition {
            state: State::Loading,
            effects: vec![Effect::RestoreSession],
        }
    );
}

#[test]
fn sign_in_prepares_and_then_waits_for_the_browser() {
    let requested = AuthMachine::transition(&State::SignedOut, &Event::SignInRequested);
    assert_eq!(
        requested,
        Transition {
            state: State::Preparing,
            effects: vec![Effect::PrepareSignIn],
        }
    );

    let waiting =
        AuthMachine::transition(&State::Preparing, &Event::PrepareCompleted(Ok(prepared())));
    assert_eq!(
        waiting.state,
        State::WaitingForBrowser {
            state: "state-123".to_string(),
            verifier: "verifier-123".to_string(),
        }
    );
    assert_eq!(
        waiting.effects,
        vec![Effect::WaitForBrowser {
            state: "state-123".to_string(),
            verifier: "verifier-123".to_string(),
        }]
    );
}

#[test]
fn matching_callback_starts_exchange_and_mismatched_state_fails() {
    let waiting = State::WaitingForBrowser {
        state: "state-123".to_string(),
        verifier: "verifier-123".to_string(),
    };
    let exchange = AuthMachine::transition(&waiting, &Event::CallbackReceived(Ok(callback())));
    assert_eq!(exchange.state, State::Exchanging);
    assert_eq!(
        exchange.effects,
        vec![Effect::ExchangeCode {
            code: "code-123".to_string(),
            verifier: "verifier-123".to_string(),
            redirect_uri: "http://127.0.0.1:4321/callback".to_string(),
        }]
    );

    let mismatched = AuthMachine::transition(
        &waiting,
        &Event::CallbackReceived(Ok(BrowserCallback {
            state: "attacker-state".to_string(),
            ..callback()
        })),
    );
    assert!(matches!(mismatched.state, State::Failed { .. }));
    assert!(mismatched.effects.is_empty());
}

#[test]
fn exchange_completion_authenticates_the_user() {
    let authenticated =
        AuthMachine::transition(&State::Exchanging, &Event::ExchangeCompleted(Ok(session())));
    assert_eq!(authenticated.state, State::Authenticated { user: user() });
    assert!(authenticated.effects.is_empty());

    let failed = AuthMachine::transition(
        &State::Exchanging,
        &Event::ExchangeCompleted(Err("code expired".to_string())),
    );
    assert_eq!(
        failed.state,
        State::Failed {
            message: "code expired".to_string()
        }
    );
}

#[test]
fn sign_out_requests_the_effect_and_returns_to_signed_out() {
    let requested = AuthMachine::transition(
        &State::Authenticated { user: user() },
        &Event::SignOutRequested,
    );
    assert_eq!(
        requested,
        Transition {
            state: State::Loading,
            effects: vec![Effect::SignOut],
        }
    );

    let signed_out = AuthMachine::transition(&State::Loading, &Event::SignOutCompleted(Ok(())));
    assert_eq!(signed_out.state, State::SignedOut);
    assert!(signed_out.effects.is_empty());

    let failed = AuthMachine::transition(
        &State::Loading,
        &Event::SignOutCompleted(Err("network unavailable".to_string())),
    );
    assert_eq!(
        failed.state,
        State::Failed {
            message: "network unavailable".to_string()
        }
    );
}

#[test]
fn exchange_json_parsing_reads_the_desktop_session() {
    let body = br#"{"type":"desktop.session.created","payload":{"user":{"id":"user-1","name":"ada@example.com","displayName":"Ada Lovelace"},"token":"token-123","expiresAt":1800000000000}}"#;
    assert_eq!(
        parse_exchange_response(body).expect("parse exchange response"),
        session()
    );
}

#[test]
fn exchange_json_parsing_rejects_unexpected_types() {
    let body = br#"{"type":"session.failed","payload":{"user":{"id":"user-1","name":"ada@example.com","displayName":"Ada Lovelace"},"token":"token-123","expiresAt":1800000000000}}"#;
    assert!(parse_exchange_response(body).is_err());
}

#[test]
fn restore_actor_completion_drives_the_authenticated_state() {
    let restore_called = Arc::new(AtomicBool::new(false));
    let restore_called_by_actor = Arc::clone(&restore_called);
    let restored_session = session();
    let mut actors = idle_actors();
    actors.restore = Arc::new(move || {
        restore_called_by_actor.store(true, Ordering::SeqCst);
        Ok(Some(restored_session.clone()))
    });
    let mut machine = AuthMachine::with_actors(actors);
    machine.send(Event::Started);
    wait_for_state(&mut machine, |state| {
        matches!(state, State::Authenticated { .. })
    });
    assert!(restore_called.load(Ordering::SeqCst));
    assert_eq!(machine.state, State::Authenticated { user: user() });
}

#[test]
fn restore_actor_without_a_session_returns_to_signed_out() {
    let mut machine = AuthMachine::with_actors(idle_actors());
    machine.send(Event::Started);
    wait_for_state(&mut machine, |state| matches!(state, State::SignedOut));
    assert_eq!(machine.state, State::SignedOut);
}

#[test]
fn sign_out_actor_runs_and_returns_to_signed_out() {
    let sign_out_called = Arc::new(AtomicBool::new(false));
    let sign_out_called_by_actor = Arc::clone(&sign_out_called);
    let mut actors = idle_actors();
    actors.restore = Arc::new(|| Ok(Some(session())));
    actors.sign_out = Arc::new(move || {
        sign_out_called_by_actor.store(true, Ordering::SeqCst);
        Ok(())
    });
    let mut machine = AuthMachine::with_actors(actors);
    machine.send(Event::Started);
    wait_for_state(&mut machine, |state| {
        matches!(state, State::Authenticated { .. })
    });

    machine.send(Event::SignOutRequested);
    wait_for_state(&mut machine, |state| matches!(state, State::SignedOut));
    assert!(sign_out_called.load(Ordering::SeqCst));
}

#[test]
fn sign_out_actor_failure_reports_the_error() {
    let mut actors = idle_actors();
    actors.restore = Arc::new(|| Ok(Some(session())));
    actors.sign_out = Arc::new(|| Err("network unavailable".to_string()));
    let mut machine = AuthMachine::with_actors(actors);
    machine.send(Event::Started);
    wait_for_state(&mut machine, |state| {
        matches!(state, State::Authenticated { .. })
    });

    machine.send(Event::SignOutRequested);
    wait_for_state(&mut machine, |state| matches!(state, State::Failed { .. }));
    assert_eq!(
        machine.state,
        State::Failed {
            message: "network unavailable".to_string()
        }
    );
}

#[test]
fn account_settings_opens_the_browser_from_an_authenticated_session() {
    let authenticated = State::Authenticated { user: user() };
    let transition = AuthMachine::transition(&authenticated, &Event::AccountSettingsRequested);

    assert_eq!(transition.state, authenticated);
    assert_eq!(transition.effects, vec![Effect::OpenAccountSettings]);
}
