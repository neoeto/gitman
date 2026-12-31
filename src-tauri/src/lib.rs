pub mod commands;
pub mod config;
pub mod error;
pub mod git;
pub mod state;
pub mod terminal;
pub mod window;

use state::AppState;
use tauri::Manager;
use window::effects::apply_window_glass;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app_state = AppState::init().expect("Failed to initialize GitMan state");
    let init_prefs = app_state.config.read().unwrap().preferences.clone();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(app_state)
        .setup(move |app| {
            if let Some(win) = app.get_webview_window("main") {
                apply_window_glass(&win, &init_prefs.glass_mode, &init_prefs.theme);
            }
            let handle = app.handle().clone();
            {
                let state = handle.state::<AppState>();
                state.cmd_log.attach_app_handle(handle.clone());
            }
            std::thread::spawn(move || {
                let state = handle.state::<AppState>();
                state.enrich_git_env_async();
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // Workspace & prefs
            commands::workspace::get_workspace_config,
            commands::workspace::get_git_env,
            commands::workspace::set_custom_git_path,
            commands::workspace::update_preferences,
            commands::workspace::open_repository,
            commands::workspace::watch_repo,
            commands::workspace::remove_repository,
            commands::workspace::save_tabs,
            commands::workspace::save_groups,
            commands::workspace::update_repo_meta,
            commands::workspace::set_repo_favorite,
            commands::workspace::move_repo_to_group,
            commands::workspace::reorder_repositories,
            commands::workspace::relocate_repository,
            commands::workspace::scan_git_repositories,
            commands::workspace::import_repositories,
            commands::workspace::get_repos_summary,
            commands::workspace::init_repository,
            commands::workspace::clone_repository,
            commands::workspace::cancel_job,
            commands::workspace::import_background_image,
            commands::workspace::load_background_image,
            commands::workspace::get_git_command_logs,
            commands::workspace::clear_git_command_logs,
            // Terminal
            commands::terminal::terminal_create,
            commands::terminal::terminal_write,
            commands::terminal::terminal_resize,
            commands::terminal::terminal_close,
            // Status, staging, diff, commit
            commands::status::get_status,
            commands::status::stage_files,
            commands::status::stage_all,
            commands::status::unstage_files,
            commands::status::unstage_all,
            commands::status::discard_files,
            commands::status::get_file_diff,
            commands::status::get_commit_file_diff,
            commands::status::get_diff_context_lines,
            commands::status::apply_hunk_or_lines,
            commands::status::commit_changes,
            commands::status::get_last_commit_message,
            commands::status::get_recent_commit_messages,
            commands::status::get_commit_template,
            commands::status::add_to_gitignore,
            commands::status::reveal_in_file_manager,
            // History & blame
            commands::history::get_history_page,
            commands::history::get_commit_info,
            commands::history::compare_commits,
            commands::history::get_compare_file_diff,
            commands::history::get_file_branch_diff,
            commands::history::get_blame,
            commands::history::get_file_history,
            commands::history::read_file_content,
            commands::history::list_repo_files,
            commands::history::read_working_file,
            commands::history::write_working_file,
            // Refs, remotes, stash
            commands::refs::list_refs,
            commands::refs::list_remotes,
            commands::refs::add_remote,
            commands::refs::set_remote_url,
            commands::refs::rename_remote,
            commands::refs::remove_remote,
            commands::refs::create_branch,
            commands::refs::checkout_branch,
            commands::refs::rename_branch,
            commands::refs::delete_branch,
            commands::refs::merge_branch,
            commands::refs::create_tag,
            commands::refs::delete_tag,
            commands::refs::push_tag,
            commands::refs::fetch_remote,
            commands::refs::pull_branch,
            commands::refs::push_branch,
            commands::refs::list_stashes,
            commands::refs::save_stash,
            commands::refs::apply_stash,
            commands::refs::drop_stash,
            commands::refs::stash_to_branch,
            commands::refs::show_stash_diff,
            commands::refs::get_stash_files,
            commands::refs::get_stash_file_diff,
            // Worktrees
            commands::worktree::list_worktrees,
            commands::worktree::add_worktree,
            commands::worktree::remove_worktree,
            commands::worktree::lock_worktree,
            commands::worktree::unlock_worktree,
            commands::worktree::move_worktree,
            commands::worktree::prune_worktrees,
            commands::worktree::repair_worktrees,
            // Submodules
            commands::submodule::list_submodules,
            commands::submodule::update_submodules,
            commands::submodule::sync_submodules,
            commands::submodule::deinit_submodule,
            commands::submodule::add_submodule,
            // Conflicts & operations
            commands::conflict::get_operation_state,
            commands::conflict::get_conflict_content,
            commands::conflict::resolve_conflict,
            commands::conflict::run_operation_action,
            commands::conflict::open_external_mergetool,
            // Rebase, cherry-pick, revert, reset, reflog
            commands::rebase::get_rebase_commits,
            commands::rebase::execute_interactive_rebase,
            commands::rebase::rebase_onto,
            commands::rebase::cherry_pick,
            commands::rebase::revert_commit,
            commands::rebase::reset_to,
            commands::rebase::get_reflog,
            commands::rebase::inspect_edit_commit_message,
            commands::rebase::reword_commit,
            commands::rebase::squash_commits,
            commands::rebase::drop_commits,
            commands::rebase::export_patch,
            commands::rebase::apply_patch,
            commands::rebase::get_bisect_state,
            commands::rebase::bisect_action,
        ])
        .build(tauri::generate_context!())
        .expect("error while building GitMan")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                let state = app_handle.state::<AppState>();
                state.terminal.kill_all();
            }
        });
}
