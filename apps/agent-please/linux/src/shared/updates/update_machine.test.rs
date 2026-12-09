use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use super::{
    Actors, DownloadedUpdate, Effect, Event, Release, State, UpdateConfiguration, UpdateMachine,
    UpdatePayload, release_from_payload, verify_manifest,
};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use ed25519_dalek::{Signer, SigningKey};
use serde_json::{Value, json};
use tempfile::tempdir;

fn release() -> Release {
    Release {
        version: "0.2.0".to_string(),
        notes: "A signed update".to_string(),
        url: "https://updates.example.com/agent-please-0.2.0.pkg".to_string(),
        sha256: "a".repeat(64),
    }
}

fn payload() -> UpdatePayload {
    UpdatePayload {
        version: "0.2.0".to_string(),
        notes: "A signed update".to_string(),
        url: "https://updates.example.com/agent-please-0.2.0.pkg".to_string(),
        sha256: "a".repeat(64),
    }
}

fn signing_key() -> SigningKey {
    SigningKey::from_bytes(&[7_u8; 32])
}

fn public_key_hex(signing_key: &SigningKey) -> String {
    signing_key
        .verifying_key()
        .to_bytes()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn signed_manifest(payload: &UpdatePayload, signing_key: &SigningKey) -> Vec<u8> {
    let payload_bytes = serde_json::to_vec(payload).expect("serialize payload");
    let signature = signing_key.sign(&payload_bytes);
    serde_json::to_vec(&json!({
        "payload": payload,
        "signature": BASE64_STANDARD.encode(signature.to_bytes()),
    }))
    .expect("serialize signed manifest")
}

fn configured(cache_directory: &Path) -> UpdateConfiguration {
    UpdateConfiguration {
        manifest_url: Some("https://updates.example.com/manifest.json".to_string()),
        public_key_hex: Some("00".repeat(32)),
        current_version: "0.1.0".to_string(),
        cache_directory: cache_directory.to_path_buf(),
    }
}

fn idle_actors() -> Actors {
    Actors {
        check: Arc::new(|| Ok(None)),
        download: Arc::new(|_| Err("not used".to_string())),
        install: Arc::new(|_| Err("not used".to_string())),
    }
}

fn wait_for_state(machine: &mut UpdateMachine, predicate: impl Fn(&State) -> bool) {
    let deadline = Instant::now() + Duration::from_secs(2);
    loop {
        machine.drain_events();
        if predicate(&machine.state) {
            return;
        }
        assert!(
            Instant::now() < deadline,
            "timed out waiting for update state: {:?}",
            machine.state
        );
        thread::sleep(Duration::from_millis(2));
    }
}

#[test]
fn check_requests_start_from_each_retryable_state() {
    for state in [
        State::Idle,
        State::UpToDate,
        State::Failed {
            message: "network unavailable".to_string(),
        },
    ] {
        let transition = UpdateMachine::transition(&state, &Event::CheckRequested);
        assert_eq!(transition.state, State::Checking);
        assert_eq!(transition.effects, vec![Effect::Check]);
    }
}

#[test]
fn check_completions_map_to_up_to_date_available_and_failed() {
    let no_update = UpdateMachine::transition(&State::Checking, &Event::CheckCompleted(Ok(None)));
    assert_eq!(no_update.state, State::UpToDate);
    assert!(no_update.effects.is_empty());

    let available = UpdateMachine::transition(
        &State::Checking,
        &Event::CheckCompleted(Ok(Some(release()))),
    );
    assert_eq!(available.state, State::Available { release: release() });
    assert!(available.effects.is_empty());

    let failed = UpdateMachine::transition(
        &State::Checking,
        &Event::CheckCompleted(Err("signature invalid".to_string())),
    );
    assert_eq!(
        failed.state,
        State::Failed {
            message: "signature invalid".to_string()
        }
    );
    assert!(failed.effects.is_empty());
}

#[test]
fn download_requests_and_completions_follow_the_available_release() {
    let requested = UpdateMachine::transition(
        &State::Available { release: release() },
        &Event::DownloadRequested,
    );
    assert_eq!(requested.state, State::Downloading { release: release() });
    assert_eq!(
        requested.effects,
        vec![Effect::Download { release: release() }]
    );

    let downloaded = DownloadedUpdate {
        release: release(),
        installer_path: PathBuf::from("/cache/agent-please-update-0.2.0.pkg"),
    };
    let completed = UpdateMachine::transition(
        &State::Downloading { release: release() },
        &Event::DownloadCompleted(Ok(downloaded.clone())),
    );
    assert_eq!(
        completed.state,
        State::Downloaded {
            downloaded: downloaded.clone()
        }
    );
    assert!(completed.effects.is_empty());

    let failed = UpdateMachine::transition(
        &State::Downloading { release: release() },
        &Event::DownloadCompleted(Err("checksum mismatch".to_string())),
    );
    assert_eq!(
        failed.state,
        State::Failed {
            message: "checksum mismatch".to_string()
        }
    );
    assert!(failed.effects.is_empty());
}

#[test]
fn install_requests_and_completions_use_the_downloaded_release() {
    let downloaded = DownloadedUpdate {
        release: release(),
        installer_path: PathBuf::from("/cache/agent-please-update-0.2.0.pkg"),
    };
    let requested = UpdateMachine::transition(
        &State::Downloaded {
            downloaded: downloaded.clone(),
        },
        &Event::InstallRequested,
    );
    assert_eq!(requested.state, State::Installing { release: release() });
    assert_eq!(
        requested.effects,
        vec![Effect::Install {
            downloaded: downloaded.clone()
        }]
    );

    let launched = UpdateMachine::transition(
        &State::Installing { release: release() },
        &Event::InstallCompleted(Ok(())),
    );
    assert_eq!(
        launched.state,
        State::InstallLaunched { release: release() }
    );
    assert!(launched.effects.is_empty());

    let failed = UpdateMachine::transition(
        &State::Installing { release: release() },
        &Event::InstallCompleted(Err("permission denied".to_string())),
    );
    assert_eq!(
        failed.state,
        State::Failed {
            message: "permission denied".to_string()
        }
    );
    assert!(failed.effects.is_empty());
}

#[test]
fn dismissal_is_blocked_only_during_download_and_install() {
    let downloaded = DownloadedUpdate {
        release: release(),
        installer_path: PathBuf::from("/cache/agent-please-update-0.2.0.pkg"),
    };
    let dismissible_states = [
        State::Idle,
        State::Checking,
        State::UpToDate,
        State::Available { release: release() },
        State::Downloaded {
            downloaded: downloaded.clone(),
        },
        State::InstallLaunched { release: release() },
        State::NotConfigured {
            message: "not configured".to_string(),
        },
        State::Failed {
            message: "failed".to_string(),
        },
    ];
    for state in dismissible_states {
        let transition = UpdateMachine::transition(&state, &Event::Dismissed);
        assert_eq!(transition.state, State::Idle);
        assert!(transition.effects.is_empty());
    }

    for state in [
        State::Downloading { release: release() },
        State::Installing { release: release() },
    ] {
        let transition = UpdateMachine::transition(&state, &Event::Dismissed);
        assert_eq!(transition.state, state);
        assert!(transition.effects.is_empty());
    }
}

#[test]
fn invalid_and_out_of_order_events_leave_state_unchanged() {
    let downloaded = DownloadedUpdate {
        release: release(),
        installer_path: PathBuf::from("/cache/agent-please-update-0.2.0.pkg"),
    };
    let cases = [
        (State::Checking, Event::CheckRequested),
        (
            State::Available { release: release() },
            Event::CheckCompleted(Ok(None)),
        ),
        (
            State::Downloaded {
                downloaded: downloaded.clone(),
            },
            Event::DownloadRequested,
        ),
        (
            State::Downloading { release: release() },
            Event::InstallRequested,
        ),
        (
            State::Installing { release: release() },
            Event::DownloadRequested,
        ),
        (
            State::InstallLaunched { release: release() },
            Event::InstallCompleted(Ok(())),
        ),
        (
            State::NotConfigured {
                message: "not configured".to_string(),
            },
            Event::CheckRequested,
        ),
        (
            State::Failed {
                message: "existing failure".to_string(),
            },
            Event::CheckCompleted(Err("late failure".to_string())),
        ),
    ];
    for (state, event) in cases {
        let transition = UpdateMachine::transition(&state, &event);
        assert_eq!(transition.state, state);
        assert!(transition.effects.is_empty());
    }
}

#[test]
fn machines_start_idle_only_when_the_build_is_configured() {
    let directory = tempdir().expect("temporary cache");
    let machine = UpdateMachine::with_actors(configured(directory.path()), idle_actors());
    assert_eq!(machine.state, State::Idle);

    let missing_url = UpdateConfiguration {
        manifest_url: None,
        ..configured(directory.path())
    };
    let machine = UpdateMachine::with_actors(missing_url, idle_actors());
    assert!(matches!(machine.state, State::NotConfigured { .. }));

    let missing_key = UpdateConfiguration {
        public_key_hex: Some(String::new()),
        ..configured(directory.path())
    };
    let machine = UpdateMachine::with_actors(missing_key, idle_actors());
    assert!(matches!(machine.state, State::NotConfigured { .. }));
}

#[test]
fn runtime_actor_completions_return_through_send_and_drain_events() {
    let directory = tempdir().expect("temporary cache");
    let release = release();
    let downloaded = DownloadedUpdate {
        release: release.clone(),
        installer_path: directory.path().join("agent-please-update-0.2.0.pkg"),
    };
    let check_release = release.clone();
    let download_release = release.clone();
    let download_result = downloaded.clone();
    let install_result = downloaded.clone();
    let actors = Actors {
        check: Arc::new(move || Ok(Some(check_release.clone()))),
        download: Arc::new(move |requested_release| {
            assert_eq!(requested_release, download_release);
            Ok(download_result.clone())
        }),
        install: Arc::new(move |downloaded_update| {
            assert_eq!(downloaded_update, install_result);
            Ok(())
        }),
    };
    let mut machine = UpdateMachine::with_actors(configured(directory.path()), actors);

    machine.send(Event::CheckRequested);
    assert_eq!(machine.state, State::Checking);
    wait_for_state(&mut machine, |state| {
        matches!(state, State::Available { .. })
    });
    assert_eq!(
        machine.state,
        State::Available {
            release: release.clone()
        }
    );

    machine.send(Event::DownloadRequested);
    assert_eq!(
        machine.state,
        State::Downloading {
            release: release.clone()
        }
    );
    wait_for_state(&mut machine, |state| {
        matches!(state, State::Downloaded { .. })
    });
    assert_eq!(
        machine.state,
        State::Downloaded {
            downloaded: downloaded.clone()
        }
    );

    machine.send(Event::InstallRequested);
    assert_eq!(
        machine.state,
        State::Installing {
            release: release.clone()
        }
    );
    wait_for_state(&mut machine, |state| {
        matches!(state, State::InstallLaunched { .. })
    });
    assert_eq!(machine.state, State::InstallLaunched { release });
}

#[test]
fn runtime_actor_failures_are_delivered_as_failed_states() {
    let directory = tempdir().expect("temporary cache");
    let actors = Actors {
        check: Arc::new(|| Err("manifest unavailable".to_string())),
        download: Arc::new(|_| Err("not used".to_string())),
        install: Arc::new(|_| Err("not used".to_string())),
    };
    let mut machine = UpdateMachine::with_actors(configured(directory.path()), actors);

    machine.send(Event::CheckRequested);
    wait_for_state(&mut machine, |state| matches!(state, State::Failed { .. }));
    assert_eq!(
        machine.state,
        State::Failed {
            message: "manifest unavailable".to_string()
        }
    );
}

#[test]
fn a_valid_signed_manifest_returns_its_payload() {
    let signing_key = signing_key();
    let manifest = signed_manifest(&payload(), &signing_key);

    assert_eq!(
        verify_manifest(&manifest, &public_key_hex(&signing_key)).expect("valid manifest"),
        payload()
    );
}

#[test]
fn tampered_payloads_and_signatures_are_rejected() {
    let signing_key = signing_key();
    let manifest = signed_manifest(&payload(), &signing_key);
    let public_key = public_key_hex(&signing_key);

    let mut tampered_payload: Value = serde_json::from_slice(&manifest).expect("manifest JSON");
    tampered_payload["payload"]["notes"] = json!("Tampered notes");
    assert!(
        verify_manifest(
            &serde_json::to_vec(&tampered_payload).expect("tampered JSON"),
            &public_key,
        )
        .is_err()
    );

    let mut tampered_signature: Value = serde_json::from_slice(&manifest).expect("manifest JSON");
    let mut signature_bytes = BASE64_STANDARD
        .decode(
            tampered_signature["signature"]
                .as_str()
                .expect("signature string"),
        )
        .expect("signature base64");
    signature_bytes[0] ^= 1;
    tampered_signature["signature"] = json!(BASE64_STANDARD.encode(signature_bytes));
    assert!(
        verify_manifest(
            &serde_json::to_vec(&tampered_signature).expect("tampered JSON"),
            &public_key,
        )
        .is_err()
    );
}

#[test]
fn a_wrong_public_key_is_rejected() {
    let signing_key = signing_key();
    let wrong_key = SigningKey::from_bytes(&[9_u8; 32]);
    let manifest = signed_manifest(&payload(), &signing_key);

    assert!(verify_manifest(&manifest, &public_key_hex(&wrong_key)).is_err());
}

#[test]
fn malformed_sha256_and_insecure_urls_are_rejected() {
    let signing_key = signing_key();
    let public_key = public_key_hex(&signing_key);

    let mut malformed_sha = payload();
    malformed_sha.sha256 = "A".repeat(64);
    let manifest = signed_manifest(&malformed_sha, &signing_key);
    assert!(
        verify_manifest(&manifest, &public_key)
            .expect_err("uppercase SHA-256 must be rejected")
            .contains("SHA-256")
    );

    let mut insecure_url = payload();
    insecure_url.url = "http://updates.example.com/agent-please.pkg".to_string();
    let manifest = signed_manifest(&insecure_url, &signing_key);
    assert!(
        verify_manifest(&manifest, &public_key)
            .expect_err("non-local HTTP must be rejected")
            .contains("HTTPS")
    );
}

#[test]
fn loopback_http_manifest_urls_are_allowed_for_local_tests() {
    let signing_key = signing_key();
    for url in [
        "http://127.0.0.1:8080/agent-please.pkg",
        "http://localhost:8080/agent-please.pkg",
        "http://[::1]:8080/agent-please.pkg",
    ] {
        let mut local_payload = payload();
        local_payload.url = url.to_string();
        let manifest = signed_manifest(&local_payload, &signing_key);

        assert_eq!(
            verify_manifest(&manifest, &public_key_hex(&signing_key))
                .expect("loopback HTTP should be accepted"),
            local_payload
        );
    }
}

fn versioned_payload(version: &str) -> UpdatePayload {
    UpdatePayload {
        version: version.to_string(),
        notes: "Notes".to_string(),
        url: "https://updates.example.com/agent-please.pkg".to_string(),
        sha256: "a".repeat(64),
    }
}

#[test]
fn only_newer_semantic_versions_are_offered() {
    let newer = release_from_payload(versioned_payload("1.2.0"), "1.1.9").expect("newer version");
    assert_eq!(newer.expect("available update").version, "1.2.0");

    assert!(
        release_from_payload(versioned_payload("1.2.0"), "1.2.0")
            .expect("current version")
            .is_none()
    );
    assert!(
        release_from_payload(versioned_payload("1.1.9"), "1.2.0")
            .expect("older version")
            .is_none()
    );
}

#[test]
fn invalid_versions_are_rejected() {
    assert!(release_from_payload(versioned_payload("not-a-version"), "1.0.0").is_err());
    assert!(release_from_payload(versioned_payload("1.1.0"), "not-a-version").is_err());
}
