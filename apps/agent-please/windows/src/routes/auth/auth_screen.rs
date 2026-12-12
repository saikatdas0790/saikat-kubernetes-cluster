use super::auth_machine::{Event as AuthEvent, State as AuthState};
use crate::routes::home::home_screen::{HomeScreen, Message};
use windows_reactor::*;

pub fn render(state: &AuthState, context: &mut ViewContext<HomeScreen>) -> View {
    match state {
        AuthState::Loading => StackPanel::new()
            .spacing(12.0)
            .children((
                TextBlock::new().text("Agent Please"),
                ProgressRing::new()
                    .is_active(true)
                    .is_indeterminate(true),
                TextBlock::new().text("Checking your session…"),
            ))
            .into(),
        AuthState::SignedOut => StackPanel::new()
            .spacing(12.0)
            .children((
                TextBlock::new().text("Agent Please"),
                TextBlock::new()
                    .text("Sign in with your browser to sync your notes across devices.")
                    .text_wrapping(TextWrapping::Wrap),
                Button::new()
                    .content("Sign in with browser")
                    .on_click(context.message(Message::Auth(AuthEvent::SignInRequested))),
            ))
            .into(),
        AuthState::Preparing => StackPanel::new()
            .spacing(12.0)
            .children((
                TextBlock::new().text("Agent Please"),
                ProgressRing::new()
                    .is_active(true)
                    .is_indeterminate(true),
                TextBlock::new().text("Preparing a secure browser sign-in…"),
            ))
            .into(),
        AuthState::WaitingForBrowser { .. } => StackPanel::new()
            .spacing(12.0)
            .children((
                TextBlock::new().text("Agent Please"),
                ProgressRing::new()
                    .is_active(true)
                    .is_indeterminate(true),
                TextBlock::new()
                    .text("Finish signing in using your browser. This window will continue automatically.")
                    .text_wrapping(TextWrapping::Wrap),
            ))
            .into(),
        AuthState::Exchanging => StackPanel::new()
            .spacing(12.0)
            .children((
                TextBlock::new().text("Agent Please"),
                ProgressRing::new()
                    .is_active(true)
                    .is_indeterminate(true),
                TextBlock::new().text("Completing sign-in…"),
            ))
            .into(),
        AuthState::Authenticated { user } => StackPanel::new()
            .spacing(12.0)
            .children((
                TextBlock::new().text(format!("Signed in as {}", user.display_name)),
                Button::new()
                    .content("Account settings")
                    .on_click(
                        context.message(Message::Auth(
                            AuthEvent::AccountSettingsRequested,
                        ))
                    ),
                Button::new()
                    .content("Sign out")
                    .on_click(context.message(Message::Auth(AuthEvent::SignOutRequested))),
            ))
            .into(),
        AuthState::Failed { message } => StackPanel::new()
            .spacing(12.0)
            .children((
                TextBlock::new().text("Agent Please"),
                TextBlock::new()
                    .text(message.clone())
                    .text_wrapping(TextWrapping::Wrap),
                Button::new()
                    .content("Try again")
                    .on_click(context.message(Message::Auth(AuthEvent::SignInRequested))),
            ))
            .into(),
    }
}
