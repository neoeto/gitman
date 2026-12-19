// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Headless self-invoked helper modes for cross-platform interactive rebase / reword
    if let Some(mode) = std::env::args().nth(1) {
        if mode == "--git-seq-editor" {
            gitman_lib::git::ops_rebase::apply_sequence_plan_cli();
            return;
        }
        if mode == "--git-editor" {
            gitman_lib::git::ops_rebase::apply_editor_msg_cli();
            return;
        }
    }

    gitman_lib::run()
}
