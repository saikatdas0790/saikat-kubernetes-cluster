use std::env;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{SystemTime, UNIX_EPOCH};

use directories::ProjectDirs;
use rusqlite::{Connection, params};
use serde::Serialize;
use uuid::Uuid;

pub const APPLICATION_DIRECTORY_NAME: &str = "agent-please";
pub const DATABASE_FILE_NAME: &str = "state.sqlite3";
pub const BLOBS_DIRECTORY_NAME: &str = "blobs";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Note {
    pub id: String,
    pub body: String,
    pub created_at_milliseconds: i64,
    pub pending_sync: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SaveState {
    Idle,
    Saving,
    Failed { message: String },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum State {
    Loading,
    Ready {
        notes: Vec<Note>,
        draft: String,
        save: SaveState,
    },
    LoadFailed {
        message: String,
    },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Event {
    Started,
    NotesLoaded(Result<Vec<Note>, String>),
    DraftChanged(String),
    SaveRequested,
    NoteSaved(Result<Note, String>),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Effect {
    LoadNotes,
    SaveNote { body: String },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Transition {
    pub state: State,
    pub effects: Vec<Effect>,
}

pub struct Actors {
    pub load_notes: Arc<dyn Fn() -> Result<Vec<Note>, String> + Send + Sync>,
    pub save_note: Arc<dyn Fn(String) -> Result<Note, String> + Send + Sync>,
}

pub struct AgentPleaseMachine {
    pub state: State,
    actors: Actors,
    sender: Sender<Event>,
    receiver: Receiver<Event>,
}

impl AgentPleaseMachine {
    pub fn open(data_directory: PathBuf) -> Result<Self, String> {
        let store = Arc::new(Mutex::new(LocalStore::open(&data_directory)?));
        Ok(Self::with_store(store))
    }

    pub fn with_store(store: Arc<Mutex<LocalStore>>) -> Self {
        let load_store = Arc::clone(&store);
        let save_store = Arc::clone(&store);
        let (sender, receiver) = std::sync::mpsc::channel();
        let actors = Actors {
            load_notes: Arc::new(move || {
                load_store
                    .lock()
                    .map_err(|_| "The local store lock is unavailable.".to_string())?
                    .load_notes()
            }),
            save_note: Arc::new(move |body| {
                save_store
                    .lock()
                    .map_err(|_| "The local store lock is unavailable.".to_string())?
                    .append_note(&body, SystemTime::now())
            }),
        };
        Self {
            state: State::Loading,
            actors,
            sender,
            receiver,
        }
    }

    pub fn transition(state: &State, event: &Event) -> Transition {
        match (state, event) {
            (State::Loading | State::LoadFailed { .. }, Event::Started) => Transition {
                state: State::Loading,
                effects: vec![Effect::LoadNotes],
            },
            (State::Loading, Event::NotesLoaded(Ok(notes))) => Transition {
                state: State::Ready {
                    notes: notes.clone(),
                    draft: String::new(),
                    save: SaveState::Idle,
                },
                effects: Vec::new(),
            },
            (State::Loading, Event::NotesLoaded(Err(message))) => Transition {
                state: State::LoadFailed {
                    message: message.clone(),
                },
                effects: Vec::new(),
            },
            (State::Ready { notes, draft, save }, Event::DraftChanged(new_draft))
                if !matches!(save, SaveState::Saving) =>
            {
                Transition {
                    state: State::Ready {
                        notes: notes.clone(),
                        draft: new_draft.clone(),
                        save: SaveState::Idle,
                    },
                    effects: Vec::new(),
                }
            }
            (State::Ready { notes, draft, save }, Event::SaveRequested)
                if !draft.trim().is_empty() && !matches!(save, SaveState::Saving) =>
            {
                Transition {
                    state: State::Ready {
                        notes: notes.clone(),
                        draft: draft.clone(),
                        save: SaveState::Saving,
                    },
                    effects: vec![Effect::SaveNote {
                        body: draft.clone(),
                    }],
                }
            }
            (
                State::Ready {
                    notes,
                    draft: _,
                    save: SaveState::Saving,
                },
                Event::NoteSaved(Ok(note)),
            ) => {
                let mut updated_notes = vec![note.clone()];
                updated_notes.extend(notes.iter().cloned());
                Transition {
                    state: State::Ready {
                        notes: updated_notes,
                        draft: String::new(),
                        save: SaveState::Idle,
                    },
                    effects: Vec::new(),
                }
            }
            (
                State::Ready {
                    notes,
                    draft,
                    save: SaveState::Saving,
                },
                Event::NoteSaved(Err(message)),
            ) => Transition {
                state: State::Ready {
                    notes: notes.clone(),
                    draft: draft.clone(),
                    save: SaveState::Failed {
                        message: message.clone(),
                    },
                },
                effects: Vec::new(),
            },
            _ => Transition {
                state: state.clone(),
                effects: Vec::new(),
            },
        }
    }

    pub fn send(&mut self, event: Event) {
        let transition = Self::transition(&self.state, &event);
        self.state = transition.state;
        for effect in transition.effects {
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
            Effect::LoadNotes => {
                let load_notes = Arc::clone(&self.actors.load_notes);
                thread::spawn(move || {
                    let _ = sender.send(Event::NotesLoaded(load_notes()));
                });
            }
            Effect::SaveNote { body } => {
                let save_note = Arc::clone(&self.actors.save_note);
                thread::spawn(move || {
                    let _ = sender.send(Event::NoteSaved(save_note(body)));
                });
            }
        }
    }
}

#[derive(Serialize)]
struct OutboxPayload<'a> {
    note_id: &'a str,
    body: &'a str,
    created_at_milliseconds: i64,
}

pub struct LocalStore {
    connection: Connection,
}

impl LocalStore {
    pub fn open(data_directory: &Path) -> Result<Self, String> {
        std::fs::create_dir_all(data_directory).map_err(|error| {
            format!(
                "Couldn't create the local data directory {}: {error}",
                data_directory.display()
            )
        })?;
        std::fs::create_dir_all(data_directory.join(BLOBS_DIRECTORY_NAME)).map_err(|error| {
            format!(
                "Couldn't create the local blobs directory in {}: {error}",
                data_directory.display()
            )
        })?;
        let database_path = data_directory.join(DATABASE_FILE_NAME);
        let connection = Connection::open(&database_path).map_err(|error| {
            format!(
                "Couldn't open the local database {}: {error}",
                database_path.display()
            )
        })?;
        connection
            .execute_batch(
                "PRAGMA journal_mode = WAL;
                 PRAGMA synchronous = FULL;
                 PRAGMA foreign_keys = ON;
                 PRAGMA busy_timeout = 5000;
                 CREATE TABLE IF NOT EXISTS notes (
                     id TEXT PRIMARY KEY NOT NULL,
                     body TEXT NOT NULL,
                     created_at_milliseconds INTEGER NOT NULL
                 ) STRICT;
                 CREATE TABLE IF NOT EXISTS outbox (
                     command_id TEXT PRIMARY KEY NOT NULL,
                     note_id TEXT NOT NULL UNIQUE REFERENCES notes(id),
                     operation TEXT NOT NULL,
                     payload_json TEXT NOT NULL,
                     created_at_milliseconds INTEGER NOT NULL,
                     attempts INTEGER NOT NULL DEFAULT 0,
                     last_error TEXT
                 ) STRICT;
                 CREATE INDEX IF NOT EXISTS outbox_created_at
                     ON outbox(created_at_milliseconds);
                 PRAGMA user_version = 1;",
            )
            .map_err(|error| format!("Couldn't initialize the local database: {error}"))?;
        Ok(Self { connection })
    }

    pub fn load_notes(&self) -> Result<Vec<Note>, String> {
        let mut statement = self
            .connection
            .prepare(
                "SELECT notes.id,
                        notes.body,
                        notes.created_at_milliseconds,
                        CASE WHEN outbox.command_id IS NULL THEN 0 ELSE 1 END
                 FROM notes
                 LEFT JOIN outbox ON outbox.note_id = notes.id
                 ORDER BY notes.created_at_milliseconds DESC, notes.id DESC",
            )
            .map_err(|error| format!("Couldn't read local notes: {error}"))?;
        let notes = statement
            .query_map([], |row| {
                Ok(Note {
                    id: row.get(0)?,
                    body: row.get(1)?,
                    created_at_milliseconds: row.get(2)?,
                    pending_sync: row.get::<_, i64>(3)? != 0,
                })
            })
            .map_err(|error| format!("Couldn't read local notes: {error}"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| format!("Couldn't read local notes: {error}"))?;
        Ok(notes)
    }

    pub fn append_note(&mut self, body: &str, now: SystemTime) -> Result<Note, String> {
        if body.trim().is_empty() {
            return Err("Write a note before saving it.".to_string());
        }
        let note_identifier = Uuid::new_v4().to_string();
        let command_identifier = Uuid::new_v4().to_string();
        let created_at_milliseconds = now
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as i64;
        let payload_json = serde_json::to_string(&OutboxPayload {
            note_id: &note_identifier,
            body,
            created_at_milliseconds,
        })
        .map_err(|error| format!("Couldn't encode the local outbox entry: {error}"))?;
        let transaction = self
            .connection
            .transaction()
            .map_err(|error| format!("Couldn't start the local save: {error}"))?;
        transaction
            .execute(
                "INSERT INTO notes (id, body, created_at_milliseconds)
                 VALUES (?1, ?2, ?3)",
                params![note_identifier, body, created_at_milliseconds],
            )
            .map_err(|error| format!("Couldn't save the local note: {error}"))?;
        transaction
            .execute(
                "INSERT INTO outbox (
                     command_id,
                     note_id,
                     operation,
                     payload_json,
                     created_at_milliseconds
                 ) VALUES (?1, ?2, 'note.created', ?3, ?4)",
                params![
                    command_identifier,
                    note_identifier,
                    payload_json,
                    created_at_milliseconds
                ],
            )
            .map_err(|error| format!("Couldn't save the local outbox entry: {error}"))?;
        transaction
            .commit()
            .map_err(|error| format!("Couldn't commit the local save: {error}"))?;
        Ok(Note {
            id: note_identifier,
            body: body.to_string(),
            created_at_milliseconds,
            pending_sync: true,
        })
    }

    pub fn pending_outbox_count(&self) -> Result<usize, String> {
        let count = self
            .connection
            .query_row("SELECT COUNT(*) FROM outbox", [], |row| {
                row.get::<_, i64>(0)
            })
            .map_err(|error| format!("Couldn't count local outbox entries: {error}"))?;
        Ok(count as usize)
    }
}

pub fn default_data_directory() -> PathBuf {
    if let Some(path) = env::var_os("AGENT_PLEASE_DATA_DIR") {
        return PathBuf::from(path);
    }
    if let Ok(executable_path) = env::current_exe()
        && let Some(executable_directory) = executable_path.parent()
    {
        let portable_directory = executable_directory.join(APPLICATION_DIRECTORY_NAME);
        if portable_directory.is_dir() {
            return portable_directory;
        }
    }
    ProjectDirs::from("", "", APPLICATION_DIRECTORY_NAME)
        .map(|project_directories| project_directories.data_local_dir().to_path_buf())
        .unwrap_or_else(|| PathBuf::from(".").join(APPLICATION_DIRECTORY_NAME))
}

#[cfg(test)]
#[path = "home_machine.test.rs"]
mod tests;
