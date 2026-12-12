use eframe::egui::{self, Color32, Frame, Margin, RichText, Stroke};

use super::auth_machine::{AuthMachine, Event, State};

pub fn auth_screen(
    ui: &mut egui::Ui,
    state: &State,
    machine: &mut AuthMachine,
    surface_color: Color32,
    border_color: Color32,
    text_color: Color32,
    muted_color: Color32,
) {
    let error_color = ui.visuals().error_fg_color;
    Frame::new()
        .fill(surface_color)
        .stroke(Stroke::new(1.0, border_color))
        .corner_radius(12.0)
        .inner_margin(Margin::same(20))
        .show(ui, |ui| match state {
            State::Loading => {
                ui.horizontal(|ui| {
                    ui.spinner();
                    ui.label("Loading your session…");
                });
            }
            State::SignedOut => {
                ui.label(
                    RichText::new("Sign in to Agent Please")
                        .size(19.0)
                        .strong()
                        .color(text_color),
                );
                ui.add_space(8.0);
                ui.label(
                    RichText::new(
                        "Your browser handles sign-in. Agent Please never sees your passkey.",
                    )
                    .color(muted_color),
                );
                ui.add_space(12.0);
                if ui.button("Sign in with Browser").clicked() {
                    machine.send(Event::SignInRequested);
                }
            }
            State::Preparing => {
                ui.horizontal(|ui| {
                    ui.spinner();
                    ui.label("Preparing secure sign-in…");
                });
            }
            State::WaitingForBrowser { .. } => {
                ui.label(
                    RichText::new("Finish signing in in your browser")
                        .size(19.0)
                        .strong()
                        .color(text_color),
                );
                ui.add_space(8.0);
                ui.horizontal(|ui| {
                    ui.spinner();
                    ui.label("Waiting for the browser callback…");
                });
                ui.add_space(8.0);
                ui.label(
                    RichText::new("Return here after the browser says you can.").color(muted_color),
                );
            }
            State::Exchanging => {
                ui.horizontal(|ui| {
                    ui.spinner();
                    ui.label("Completing sign-in…");
                });
            }
            State::Authenticated { user } => {
                ui.label(
                    RichText::new(format!("Signed in as {}", user.display_name))
                        .size(19.0)
                        .strong()
                        .color(text_color),
                );
                ui.add_space(4.0);
                ui.label(RichText::new(&user.name).color(muted_color));
                ui.add_space(12.0);
                if ui.button("Account settings").clicked() {
                    machine.send(Event::AccountSettingsRequested);
                }
                ui.add_space(8.0);
                if ui.button("Sign Out").clicked() {
                    machine.send(Event::SignOutRequested);
                }
            }
            State::Failed { message } => {
                ui.label(
                    RichText::new("Sign-in needs attention")
                        .strong()
                        .color(error_color),
                );
                ui.add_space(8.0);
                ui.label(RichText::new(message).color(error_color));
                ui.add_space(12.0);
                if ui.button("Try Again").clicked() {
                    machine.send(Event::SignInRequested);
                }
            }
        });
}
