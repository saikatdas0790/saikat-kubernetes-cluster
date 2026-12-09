use std::time::Duration;

use eframe::egui::{
    self, Align, Color32, Frame, Layout, Margin, RichText, ScrollArea, Stroke, TextEdit,
    ViewportCommand,
};

use super::home_machine::{AgentPleaseMachine, Event, SaveState, State};
use crate::shared::updates::update_machine::{State as UpdateState, UpdateMachine};

const LIGHT_BACKGROUND: Color32 = Color32::from_rgb(0xFA, 0xF7, 0xF0);
const LIGHT_SURFACE: Color32 = Color32::from_rgb(0xFF, 0xFC, 0xF6);
const LIGHT_TEXT: Color32 = Color32::from_rgb(0x17, 0x21, 0x1F);
const LIGHT_MUTED: Color32 = Color32::from_rgb(0x5A, 0x65, 0x61);
const LIGHT_BORDER: Color32 = Color32::from_rgb(0xE3, 0xDC, 0xD0);
const DARK_BACKGROUND: Color32 = Color32::from_rgb(0x10, 0x17, 0x15);
const DARK_SURFACE: Color32 = Color32::from_rgb(0x17, 0x23, 0x1F);
const DARK_TEXT: Color32 = Color32::from_rgb(0xED, 0xF3, 0xED);
const DARK_MUTED: Color32 = Color32::from_rgb(0xA8, 0xB4, 0xAD);
const DARK_BORDER: Color32 = Color32::from_rgb(0x2C, 0x3A, 0x34);
const ACCENT: Color32 = Color32::from_rgb(0x0F, 0x4C, 0x4A);
const ACCENT_DARK: Color32 = Color32::from_rgb(0x8A, 0xD8, 0xB4);
const ERROR: Color32 = Color32::from_rgb(0xA1, 0x2B, 0x2B);

pub struct AgentPleaseScreen {
    machine: AgentPleaseMachine,
    update_machine: UpdateMachine,
}

impl AgentPleaseScreen {
    pub fn new(machine: AgentPleaseMachine, update_machine: UpdateMachine) -> Self {
        Self {
            machine,
            update_machine,
        }
    }

    fn apply_theme(&self, context: &egui::Context) {
        let dark = context.theme() == egui::Theme::Dark;
        let mut visuals = if dark {
            egui::Visuals::dark()
        } else {
            egui::Visuals::light()
        };
        visuals.panel_fill = if dark {
            DARK_BACKGROUND
        } else {
            LIGHT_BACKGROUND
        };
        visuals.window_fill = if dark { DARK_SURFACE } else { LIGHT_SURFACE };
        visuals.extreme_bg_color = if dark { DARK_SURFACE } else { LIGHT_SURFACE };
        visuals.selection.bg_fill = if dark { ACCENT_DARK } else { ACCENT };
        visuals.hyperlink_color = if dark { ACCENT_DARK } else { ACCENT };
        context.set_visuals(visuals);
    }
}

impl eframe::App for AgentPleaseScreen {
    fn logic(&mut self, context: &egui::Context, _frame: &mut eframe::Frame) {
        self.machine.drain_events();
        self.update_machine.drain_events();
        let application_busy = matches!(&self.machine.state, State::Loading);
        let update_busy = matches!(
            &self.update_machine.state,
            UpdateState::Checking
                | UpdateState::Downloading { .. }
                | UpdateState::Installing { .. }
        );
        if application_busy || update_busy {
            context.request_repaint_after(Duration::from_millis(100));
        }
    }

    fn ui(&mut self, ui: &mut egui::Ui, _frame: &mut eframe::Frame) {
        let context = ui.ctx().clone();
        self.apply_theme(&context);
        let application_state = self.machine.state.clone();
        let update_state = self.update_machine.state.clone();
        let dark = context.theme() == egui::Theme::Dark;
        let text_color = if dark { DARK_TEXT } else { LIGHT_TEXT };
        let muted_color = if dark { DARK_MUTED } else { LIGHT_MUTED };
        let border_color = if dark { DARK_BORDER } else { LIGHT_BORDER };
        let surface_color = if dark { DARK_SURFACE } else { LIGHT_SURFACE };

        egui::Panel::top("desktop_menu_bar").show(ui, |ui| {
            ui.horizontal(|ui| {
                ui.menu_button("File", |ui| {
                    if ui.button("Quit Agent Please").clicked() {
                        context.send_viewport_cmd(ViewportCommand::Close);
                    }
                });
                ui.menu_button("Help", |ui| {
                    if ui.button("Check for Updates").clicked() {
                        self.update_machine
                            .send(crate::shared::updates::update_machine::Event::CheckRequested);
                        ui.close();
                    }
                });
            });
        });

        egui::CentralPanel::default()
            .frame(
                Frame::new()
                    .fill(if dark {
                        DARK_BACKGROUND
                    } else {
                        LIGHT_BACKGROUND
                    })
                    .inner_margin(Margin::same(24)),
            )
            .show(ui, |ui| {
                ScrollArea::vertical().show(ui, |ui| {
                    ui.set_max_width(960.0);
                    ui.vertical_centered(|ui| {
                        ui.label(
                            RichText::new("Agent Please")
                                .size(32.0)
                                .strong()
                                .color(text_color),
                        );
                        ui.label(
                            RichText::new("Your local-first desktop space")
                                .size(15.0)
                                .color(muted_color),
                        );
                    });
                    ui.add_space(24.0);

                    match application_state {
                        State::Loading => {
                            ui.vertical_centered(|ui| {
                                ui.add_space(80.0);
                                ui.spinner();
                                ui.label("Opening your local space…");
                            });
                        }
                        State::LoadFailed { message } => {
                            Frame::new()
                                .fill(surface_color)
                                .stroke(Stroke::new(1.0, ERROR))
                                .corner_radius(12.0)
                                .inner_margin(Margin::same(20))
                                .show(ui, |ui| {
                                    ui.label(
                                        RichText::new("Agent Please couldn't open its local store")
                                            .strong()
                                            .color(ERROR),
                                    );
                                    ui.label(message);
                                    if ui.button("Try Again").clicked() {
                                        self.machine.send(Event::Started);
                                    }
                                });
                        }
                        State::Ready {
                            notes,
                            draft,
                            save,
                        } => {
                            Frame::new()
                                .fill(surface_color)
                                .stroke(Stroke::new(1.0, border_color))
                                .corner_radius(12.0)
                                .inner_margin(Margin::same(20))
                                .show(ui, |ui| {
                                    ui.label(
                                        RichText::new("Write something while offline")
                                            .size(19.0)
                                            .strong()
                                            .color(text_color),
                                    );
                                    ui.add_space(8.0);
                                    let saving = matches!(&save, SaveState::Saving);
                                    let mut edited_draft = draft.clone();
                                    let response = ui.add_enabled(
                                        !saving,
                                        TextEdit::multiline(&mut edited_draft)
                                            .desired_rows(5)
                                            .desired_width(f32::INFINITY)
                                            .hint_text("A thought, a plan, or something to remember…"),
                                    );
                                    if response.changed() {
                                        self.machine.send(Event::DraftChanged(edited_draft));
                                    }
                                    ui.add_space(10.0);
                                    ui.horizontal(|ui| {
                                        let can_save =
                                            !saving && !draft.trim().is_empty();
                                        if ui
                                            .add_enabled(can_save, egui::Button::new("Save locally"))
                                            .clicked()
                                        {
                                            self.machine.send(Event::SaveRequested);
                                        }
                                        if saving {
                                            ui.spinner();
                                            ui.label("Saving in one local transaction…");
                                        }
                                    });
                                    if let SaveState::Failed { message } = &save {
                                        ui.add_space(8.0);
                                        ui.label(RichText::new(message).color(ERROR));
                                    }
                                });

                            ui.add_space(20.0);
                            ui.label(
                                RichText::new("Local notes")
                                    .size(19.0)
                                    .strong()
                                    .color(text_color),
                            );
                            ui.add_space(8.0);
                            if notes.is_empty() {
                                ui.label(
                                    RichText::new(
                                        "Nothing here yet. Your first note will stay on this device until sync is connected.",
                                    )
                                    .color(muted_color),
                                );
                            } else {
                                for note in notes {
                                    Frame::new()
                                        .fill(surface_color)
                                        .stroke(Stroke::new(1.0, border_color))
                                        .corner_radius(10.0)
                                        .inner_margin(Margin::same(16))
                                        .show(ui, |ui| {
                                            ui.label(RichText::new(note.body).color(text_color));
                                            ui.add_space(6.0);
                                            ui.with_layout(
                                                Layout::right_to_left(Align::Center),
                                                |ui| {
                                                    ui.label(
                                                        RichText::new(if note.pending_sync {
                                                            "Pending sync"
                                                        } else {
                                                            "Synced"
                                                        })
                                                        .size(12.0)
                                                        .color(muted_color),
                                                    );
                                                },
                                            );
                                        });
                                    ui.add_space(8.0);
                                }
                            }
                        }
                    }

                    ui.add_space(24.0);
                    update_card(
                        ui,
                        update_state,
                        &mut self.update_machine,
                        surface_color,
                        border_color,
                        text_color,
                        muted_color,
                    );
                    ui.add_space(24.0);
                });
            });
    }
}

fn update_card(
    ui: &mut egui::Ui,
    state: UpdateState,
    machine: &mut UpdateMachine,
    surface_color: Color32,
    border_color: Color32,
    text_color: Color32,
    muted_color: Color32,
) {
    Frame::new()
        .fill(surface_color)
        .stroke(Stroke::new(1.0, border_color))
        .corner_radius(12.0)
        .inner_margin(Margin::same(20))
        .show(ui, |ui| {
            ui.label(
                RichText::new("Desktop updates")
                    .size(19.0)
                    .strong()
                    .color(text_color),
            );
            ui.add_space(8.0);
            match state {
                UpdateState::NotConfigured { message } => {
                    ui.label(RichText::new(message).color(muted_color));
                }
                UpdateState::Idle => {
                    ui.label(
                        RichText::new(format!(
                            "Version {} is installed. Updates are downloaded in-app when you ask.",
                            env!("CARGO_PKG_VERSION")
                        ))
                        .color(muted_color),
                    );
                    if ui.button("Check for Updates").clicked() {
                        machine.send(crate::shared::updates::update_machine::Event::CheckRequested);
                    }
                }
                UpdateState::Checking => {
                    ui.horizontal(|ui| {
                        ui.spinner();
                        ui.label("Checking for a newer version…");
                    });
                }
                UpdateState::UpToDate => {
                    ui.label("Agent Please is up to date.");
                    if ui.button("Check Again").clicked() {
                        machine.send(crate::shared::updates::update_machine::Event::CheckRequested);
                    }
                }
                UpdateState::Available { release } => {
                    ui.label(
                        RichText::new(format!("Version {} is available", release.version))
                            .strong()
                            .color(text_color),
                    );
                    if !release.notes.is_empty() {
                        ui.label(RichText::new(release.notes).color(muted_color));
                    }
                    if ui.button("Download Update").clicked() {
                        machine.send(crate::shared::updates::update_machine::Event::DownloadRequested);
                    }
                }
                UpdateState::Downloading { release } => {
                    ui.horizontal(|ui| {
                        ui.spinner();
                        ui.label(format!("Downloading version {}…", release.version));
                    });
                }
                UpdateState::Downloaded { downloaded } => {
                    ui.label(
                        RichText::new(format!(
                            "Version {} is ready to install",
                            downloaded.release.version
                        ))
                        .strong()
                        .color(text_color),
                    );
                    ui.label(
                        RichText::new(
                            "The installer is verified. Your operating system may ask for permission.",
                        )
                        .color(muted_color),
                    );
                    if ui.button("Install Update").clicked() {
                        machine.send(crate::shared::updates::update_machine::Event::InstallRequested);
                    }
                }
                UpdateState::Installing { release } => {
                    ui.horizontal(|ui| {
                        ui.spinner();
                        ui.label(format!("Opening the installer for {}…", release.version));
                    });
                }
                UpdateState::InstallLaunched { release } => {
                    ui.label(
                        RichText::new(format!(
                            "The installer for version {} is open.",
                            release.version
                        ))
                        .color(text_color),
                    );
                    ui.label(
                        RichText::new("Quit Agent Please to finish updating.")
                            .color(muted_color),
                    );
                    if ui.button("Quit and Continue").clicked() {
                        ui.ctx().send_viewport_cmd(ViewportCommand::Close);
                    }
                }
                UpdateState::Failed { message } => {
                    ui.label(RichText::new(message).color(ERROR));
                    if ui.button("Try Again").clicked() {
                        machine.send(crate::shared::updates::update_machine::Event::CheckRequested);
                    }
                }
            }
        });
}
