use std::rc::Rc;
use std::sync::{Arc, Mutex};
use std::time::SystemTime;

use super::home_machine::{
    AgentPleaseMachine, Effect, Event as HomeEvent, LocalStore, SaveState, State,
    default_data_directory,
};
use crate::routes::auth::auth_machine::{
    AuthConfiguration, DesktopAuthMachine, Effect as AuthEffect, Event as AuthEvent,
    State as AuthState,
};
use crate::routes::auth::auth_screen;
use windows_reactor::*;

pub struct HomeScreen {
    state: State,
    store: Option<Arc<Mutex<LocalStore>>>,
    auth: DesktopAuthMachine,
}

#[derive(Clone)]
pub enum Message {
    Machine(HomeEvent),
    Auth(AuthEvent),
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
        let mut screen = Self {
            state,
            store,
            auth: DesktopAuthMachine::new(AuthConfiguration::from_environment()),
        };
        for effect in transition.effects {
            if let Effect::LoadNotes = effect
                && let Some(store) = &screen.store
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
        screen.update(Message::Auth(AuthEvent::Started), context);
        screen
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
            Message::Auth(event) => {
                let effects = self.auth.apply(event);
                for effect in effects {
                    self.run_auth_effect(effect, context);
                }
            }
        }
    }

    fn view(&self, _input: &(), context: &mut ViewContext<Self>) -> View {
        let auth_view = auth_screen::render(&self.auth.state, context);
        if matches!(&self.auth.state, AuthState::Authenticated { .. }) {
            StackPanel::new()
                .spacing(12.0)
                .children((auth_view, self.notes_view(context)))
                .into()
        } else {
            auth_view
        }
    }
}

impl HomeScreen {
    fn run_auth_effect(&self, effect: AuthEffect, context: &ComponentContext<Self>) {
        match effect {
            AuthEffect::PrepareSignIn => {
                let actor = Arc::clone(&self.auth.actors().prepare_sign_in);
                context
                    .spawn_background(move |_| Message::Auth(AuthEvent::SignInPrepared(actor())));
            }
            AuthEffect::WaitForBrowser { state, verifier } => {
                let actor = Arc::clone(&self.auth.actors().wait_for_browser);
                context.spawn_background(move |_| {
                    Message::Auth(AuthEvent::BrowserCallbackReceived(actor(state, verifier)))
                });
            }
            AuthEffect::ExchangeCode {
                code,
                verifier,
                redirect_uri,
            } => {
                let actor = Arc::clone(&self.auth.actors().exchange_code);
                context.spawn_background(move |_| {
                    Message::Auth(AuthEvent::SessionExchanged(actor(
                        code,
                        verifier,
                        redirect_uri,
                    )))
                });
            }
            AuthEffect::RestoreSession => {
                let actor = Arc::clone(&self.auth.actors().restore_session);
                context
                    .spawn_background(move |_| Message::Auth(AuthEvent::SessionRestored(actor())));
            }
            AuthEffect::SignOut => {
                let actor = Arc::clone(&self.auth.actors().sign_out);
                context.spawn_background(move |_| Message::Auth(AuthEvent::SessionEnded(actor())));
            }
        }
    }

    fn notes_view(&self, context: &mut ViewContext<Self>) -> View {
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
