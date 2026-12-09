use std::rc::Rc;
use std::sync::{Arc, Mutex};
use std::time::SystemTime;

use super::home_machine::{
    AgentPleaseMachine, Effect, Event as HomeEvent, LocalStore, SaveState, State,
    default_data_directory,
};
use windows_reactor::*;

pub struct HomeScreen {
    state: State,
    store: Option<Arc<Mutex<LocalStore>>>,
}

#[derive(Clone)]
pub enum Message {
    Machine(HomeEvent),
}

impl Component for HomeScreen {
    type Input = ();
    type Message = Message;

    fn create(_input: &(), context: &ComponentContext<Self>) -> Self {
        let (mut state, store) = match LocalStore::open(&default_data_directory()) {
            Ok(store) => (State::Loading, Some(Arc::new(Mutex::new(store)))),
            Err(message) => (State::LoadFailed { message }, None),
        };
        let transition = AgentPleaseMachine::transition(&state, &HomeEvent::Started);
        state = transition.state;
        for effect in transition.effects {
            if let Effect::LoadNotes = effect
                && let Some(store) = &store
            {
                let store = Arc::clone(store);
                context.spawn_background(move |_| {
                    let notes = store
                        .lock()
                        .map_err(|_| "The local store lock is unavailable.".to_string())
                        .and_then(|store| store.load_notes());
                    Message::Machine(HomeEvent::NotesLoaded(notes))
                });
            }
        }
        Self { state, store }
    }

    fn update(&mut self, message: Message, context: &ComponentContext<Self>) {
        match message {
            Message::Machine(event) => {
                let transition = AgentPleaseMachine::transition(&self.state, &event);
                self.state = transition.state;
                for effect in transition.effects {
                    match effect {
                        Effect::LoadNotes => {
                            if let Some(store) = &self.store {
                                let store = Arc::clone(store);
                                context.spawn_background(move |_| {
                                    let notes = store
                                        .lock()
                                        .map_err(|_| {
                                            "The local store lock is unavailable.".to_string()
                                        })
                                        .and_then(|store| store.load_notes());
                                    Message::Machine(HomeEvent::NotesLoaded(notes))
                                });
                            }
                        }
                        Effect::SaveNote { body } => {
                            if let Some(store) = &self.store {
                                let store = Arc::clone(store);
                                context.spawn_background(move |_| {
                                    let saved = store
                                        .lock()
                                        .map_err(|_| {
                                            "The local store lock is unavailable.".to_string()
                                        })
                                        .and_then(|mut store| {
                                            store.append_note(&body, SystemTime::now())
                                        });
                                    Message::Machine(HomeEvent::NoteSaved(saved))
                                });
                            }
                        }
                    }
                }
            }
        }
    }

    fn view(&self, _input: &(), context: &mut ViewContext<Self>) -> View {
        match &self.state {
            State::Loading => StackPanel::new()
                .spacing(12.0)
                .children((
                    TextBlock::new().text("Agent Please"),
                    TextBlock::new().text("Opening your local space…"),
                ))
                .into(),
            State::LoadFailed { message } => StackPanel::new()
                .spacing(12.0)
                .children((
                    TextBlock::new().text("Agent Please"),
                    TextBlock::new().text(message.clone()),
                    Button::new()
                        .content("Try Again")
                        .on_click(context.message(Message::Machine(HomeEvent::Started))),
                ))
                .into(),
            State::Ready { notes, draft, save } => {
                let saving = matches!(save, SaveState::Saving);
                let notes_text = if notes.is_empty() {
                    "Nothing here yet. Your first note will stay on this device until sync is connected."
                        .to_string()
                } else {
                    notes
                        .iter()
                        .map(|note| {
                            format!(
                                "{} — {}",
                                note.body,
                                if note.pending_sync {
                                    "Pending sync"
                                } else {
                                    "Synced"
                                }
                            )
                        })
                        .collect::<Vec<_>>()
                        .join("\n")
                };
                let save_status = match save {
                    SaveState::Idle => "",
                    SaveState::Saving => "Saving in one local transaction…",
                    SaveState::Failed { message } => message,
                };
                StackPanel::new()
                    .spacing(12.0)
                    .children((
                        TextBlock::new().text("Agent Please"),
                        TextBlock::new().text("Write something while offline"),
                        TextBox::new()
                            .text(draft.clone())
                            .placeholder_text("A thought, a plan, or something to remember…")
                            .is_enabled(!saving)
                            .on_text_changed(context.callback(|value: Rc<str>| {
                                Message::Machine(HomeEvent::DraftChanged(value.to_string()))
                            })),
                        Button::new()
                            .content("Save locally")
                            .is_enabled(!saving && !draft.trim().is_empty())
                            .on_click(context.message(Message::Machine(HomeEvent::SaveRequested))),
                        TextBlock::new().text(save_status),
                        TextBlock::new().text("Local notes"),
                        TextBlock::new()
                            .text(notes_text)
                            .text_wrapping(TextWrapping::Wrap),
                    ))
                    .into()
            }
        }
    }
}
