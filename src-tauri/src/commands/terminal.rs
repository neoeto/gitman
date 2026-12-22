use crate::error::AppResult;
use crate::state::AppState;
use crate::terminal::TerminalSessionInfo;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, State};

#[tauri::command]
pub fn terminal_create(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: String,
    cwd: Option<String>,
    cols: u16,
    rows: u16,
    on_output: Channel<InvokeResponseBody>,
) -> AppResult<TerminalSessionInfo> {
    let extra_path = state
        .git_env
        .read()
        .unwrap()
        .as_ref()
        .map(|info| info.path_env.clone());
    state
        .terminal
        .create(app, session_id, cwd, cols, rows, extra_path, on_output)
}

#[tauri::command]
pub fn terminal_write(
    state: State<'_, AppState>,
    session_id: String,
    data: String,
) -> AppResult<()> {
    state.terminal.write(&session_id, &data)
}

#[tauri::command]
pub fn terminal_resize(
    state: State<'_, AppState>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> AppResult<()> {
    state.terminal.resize(&session_id, cols, rows)
}

#[tauri::command]
pub fn terminal_close(state: State<'_, AppState>, session_id: String) -> AppResult<()> {
    state.terminal.close(&session_id)
}
