#![windows_subsystem = "windows"]

use agent_please_windows::routes::home::home_screen::HomeScreen;
use windows_reactor::App;

fn main() {
    App::run_component::<HomeScreen>(()).unwrap();
}
