use std::time::{Duration, UNIX_EPOCH};

use super::{AgentPleaseMachine, Effect, Event, LocalStore, Note, SaveState, State};
use tempfile::tempdir;

fn note(identifier: &str, body: &str) -> Note {
    Note {
        id: identifier.to_string(),
        body: body.to_string(),
        created_at_milliseconds: 42,
        pending_sync: true,
    }
}

#[test]
fn started_loads_the_local_projection() {
    let transition = AgentPleaseMachine::transition(&State::Loading, &Event::Started);
    assert_eq!(transition.state, State::Loading);
    assert_eq!(transition.effects, vec![Effect::LoadNotes]);
}

#[test]
fn loaded_notes_open_an_empty_composer() {
    let notes = vec![note("note-1", "Remember the milk")];
    let transition =
        AgentPleaseMachine::transition(&State::Loading, &Event::NotesLoaded(Ok(notes.clone())));
    assert_eq!(
        transition.state,
        State::Ready {
            notes,
            draft: String::new(),
            save: SaveState::Idle,
        }
    );
    assert!(transition.effects.is_empty());
}

#[test]
fn a_failed_load_can_be_retried() {
    let failed = State::LoadFailed {
        message: "disk unavailable".to_string(),
    };
    let transition = AgentPleaseMachine::transition(&failed, &Event::Started);
    assert_eq!(transition.state, State::Loading);
    assert_eq!(transition.effects, vec![Effect::LoadNotes]);
}

#[test]
fn saving_emits_a_single_transactional_effect() {
    let state = State::Ready {
        notes: Vec::new(),
        draft: "A note written offline".to_string(),
        save: SaveState::Idle,
    };
    let transition = AgentPleaseMachine::transition(&state, &Event::SaveRequested);
    assert_eq!(
        transition.state,
        State::Ready {
            notes: Vec::new(),
            draft: "A note written offline".to_string(),
            save: SaveState::Saving,
        }
    );
    assert_eq!(
        transition.effects,
        vec![Effect::SaveNote {
            body: "A note written offline".to_string(),
        }]
    );
}

#[test]
fn empty_and_duplicate_saves_are_noops() {
    let empty = State::Ready {
        notes: Vec::new(),
        draft: "   ".to_string(),
        save: SaveState::Idle,
    };
    let transition = AgentPleaseMachine::transition(&empty, &Event::SaveRequested);
    assert_eq!(transition.state, empty);
    assert!(transition.effects.is_empty());

    let saving = State::Ready {
        notes: Vec::new(),
        draft: "A note".to_string(),
        save: SaveState::Saving,
    };
    let transition = AgentPleaseMachine::transition(&saving, &Event::SaveRequested);
    assert_eq!(transition.state, saving);
    assert!(transition.effects.is_empty());
}

#[test]
fn a_saved_note_is_projected_and_the_draft_clears() {
    let state = State::Ready {
        notes: vec![note("older", "Older note")],
        draft: "A note written offline".to_string(),
        save: SaveState::Saving,
    };
    let saved = note("new", "A note written offline");
    let transition = AgentPleaseMachine::transition(&state, &Event::NoteSaved(Ok(saved.clone())));
    assert_eq!(
        transition.state,
        State::Ready {
            notes: vec![saved, note("older", "Older note")],
            draft: String::new(),
            save: SaveState::Idle,
        }
    );
}

#[test]
fn a_failed_save_preserves_the_draft() {
    let state = State::Ready {
        notes: Vec::new(),
        draft: "Keep me".to_string(),
        save: SaveState::Saving,
    };
    let transition =
        AgentPleaseMachine::transition(&state, &Event::NoteSaved(Err("disk full".to_string())));
    assert_eq!(
        transition.state,
        State::Ready {
            notes: Vec::new(),
            draft: "Keep me".to_string(),
            save: SaveState::Failed {
                message: "disk full".to_string(),
            },
        }
    );
}

#[test]
fn edits_during_a_save_are_ignored() {
    let state = State::Ready {
        notes: Vec::new(),
        draft: "Original".to_string(),
        save: SaveState::Saving,
    };
    let transition = AgentPleaseMachine::transition(
        &state,
        &Event::DraftChanged("Changed concurrently".to_string()),
    );
    assert_eq!(transition.state, state);
}

#[test]
fn sqlite_commit_contains_the_note_and_outbox_entry() {
    let directory = tempdir().expect("temporary directory");
    let mut store = LocalStore::open(directory.path()).expect("open store");
    let now = UNIX_EPOCH + Duration::from_millis(1_700_000_000_123);
    let saved = store
        .append_note("Transactional note", now)
        .expect("save note");

    assert!(saved.pending_sync);
    assert_eq!(store.pending_outbox_count().expect("outbox count"), 1);
    assert_eq!(store.load_notes().expect("load notes"), vec![saved]);
}

#[test]
fn sqlite_store_survives_reopening_and_rejects_blank_notes() {
    let directory = tempdir().expect("temporary directory");
    let now = UNIX_EPOCH + Duration::from_millis(1_700_000_000_123);
    let saved = {
        let mut store = LocalStore::open(directory.path()).expect("open store");
        store.append_note("Durable note", now).expect("save note")
    };

    let mut reopened = LocalStore::open(directory.path()).expect("reopen store");
    assert_eq!(
        reopened.load_notes().expect("load notes"),
        vec![saved.clone()]
    );
    assert!(
        reopened
            .append_note("   ", now)
            .expect_err("blank note should fail")
            .contains("Write a note")
    );
    assert_eq!(reopened.load_notes().expect("load notes"), vec![saved]);
}
