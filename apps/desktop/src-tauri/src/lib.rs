pub mod ai_refine;
pub mod keychain;
pub mod project_io;
pub mod task_queue;
#[cfg(windows)]
mod windows;

use ai_refine::{run_ai_refine_request, DesktopAiRefineError, DesktopAiRefineRequest, DesktopAiRefineResult};
use keychain::{KeychainBackend, OsKeychainBackend, KEYCHAIN_SERVICE_NAME};
use project_io::{
    evaluate_dispatch_gate, pick_and_read_project_archive, pick_and_write_project_archive,
    read_authorized_project_archive, write_authorized_project_archive, AuthorizedPathsState,
    CompiledJobGateInput, DispatchGateCheck, OpenedProjectArchive, OsFileDialog,
};
use serde::Serialize;
use tauri::{Manager, State};
use task_queue::{
    ffmpeg_preview_compose_with, ffmpeg_probe_with, PreviewSandbox, DesktopTaskError, FfmpegComposeInput, FfmpegComposeResult,
    FfmpegProbeResult, TaskCancelResult, TaskQueryResult, TaskQueueManager, TaskResumeResult,
    TaskSubmitInput, TaskSubmitResult,
};

/// Injected into every desktop WebView window before app scripts execute so the shared
/// Web bundle (`apps/web/dist/app`) automatically routes API key storage to the OS keychain
/// and `.zsx.json` open/save through native picker-authorized Rust IPC commands.
const DESKTOP_BRIDGE_INIT_SCRIPT: &str = r#"
(function () {
  if (window.__ZSX_PLATFORM_BRIDGE__) return;
  function invokeTauri(cmd, args) {
    var internals = window.__TAURI_INTERNALS__;
    if (!internals || typeof internals.invoke !== "function") {
      return Promise.reject(new Error("Tauri IPC runtime is unavailable."));
    }
    return internals.invoke(cmd, args || {});
  }
  window.__ZSX_PLATFORM_BRIDGE__ = Object.freeze({
    isDesktopNative: true,
    platform: "tauri-desktop",
    keychain: Object.freeze({
      setApiKey: function (provider, secret) {
        return invokeTauri("desktop_set_api_key", { provider: provider, secret: secret });
      },
      hasApiKey: function (provider) {
        return invokeTauri("desktop_has_api_key", { provider: provider });
      },
      deleteApiKey: function (provider) {
        return invokeTauri("desktop_delete_api_key", { provider: provider });
      },
    }),
    projectArchive: Object.freeze({
      pickOpenArchive: function () {
        return invokeTauri("desktop_pick_open_project_archive", {});
      },
      pickSaveArchive: function (suggestedName, content) {
        return invokeTauri("desktop_pick_save_project_archive", {
          suggestedName: suggestedName,
          content: content,
        });
      },
      readAuthorizedArchive: function (path) {
        return invokeTauri("desktop_read_project_archive", { path: path });
      },
      writeAuthorizedArchive: function (path, content) {
        return invokeTauri("desktop_write_project_archive", { path: path, content: content });
      },
    }),
    aiRefine: Object.freeze({
      isAvailable: function () {
        return invokeTauri("desktop_ai_refine_available", {});
      },
      request: function (payload) {
        return invokeTauri("desktop_ai_refine_request", { payload: payload });
      },
    }),
    taskQueue: Object.freeze({
      submit: function (payload) {
        return invokeTauri("desktop_task_queue_submit", { payload: payload });
      },
      lookup: function (idempotencyKey) {
        return invokeTauri("desktop_task_queue_lookup", { idempotencyKey: idempotencyKey });
      },
      advance: function (taskId, progress) {
        return invokeTauri("desktop_task_queue_advance", { taskId: taskId, progress: progress });
      },
      cancel: function (taskId) {
        return invokeTauri("desktop_task_queue_cancel", { taskId: taskId });
      },
      query: function (taskId) {
        return invokeTauri("desktop_task_queue_query", { taskId: taskId });
      },
      resume: function () {
        return invokeTauri("desktop_task_queue_resume", {});
      },
      ffmpegProbe: function (path) {
        return invokeTauri("desktop_ffmpeg_probe", { path: path });
      },
      composePreview: function (payload) {
        return invokeTauri("desktop_ffmpeg_preview_compose", { payload: payload });
      },
    }),
  });
})();
"#;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopShellInfo {
    pub status: &'static str,
    pub version: &'static str,
    pub keychain_service_name: &'static str,
    pub paid_api_enabled: bool,
    pub supported_platforms: &'static [&'static str],
    pub windows_keychain_supported: bool,
}

#[tauri::command]
fn desktop_shell_info() -> DesktopShellInfo {
    DesktopShellInfo {
        status: "v0.2-beta",
        version: env!("CARGO_PKG_VERSION"),
        keychain_service_name: KEYCHAIN_SERVICE_NAME,
        paid_api_enabled: false,
        supported_platforms: &["linux", "macos", "windows"],
        windows_keychain_supported: true,
    }
}

#[tauri::command]
fn desktop_set_api_key(provider: String, secret: String) -> Result<(), String> {
    OsKeychainBackend::new()
        .set_api_key(&provider, &secret)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn desktop_has_api_key(provider: String) -> Result<bool, String> {
    OsKeychainBackend::new()
        .has_api_key(&provider)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn desktop_delete_api_key(provider: String) -> Result<(), String> {
    OsKeychainBackend::new()
        .delete_api_key(&provider)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn desktop_pick_open_project_archive(
    auth: State<'_, AuthorizedPathsState>,
) -> Result<Option<OpenedProjectArchive>, String> {
    pick_and_read_project_archive(&OsFileDialog::new(), &auth)
}

#[tauri::command]
fn desktop_pick_save_project_archive(
    suggested_name: String,
    content: String,
    auth: State<'_, AuthorizedPathsState>,
) -> Result<Option<String>, String> {
    pick_and_write_project_archive(&OsFileDialog::new(), &auth, &suggested_name, &content)
}

#[tauri::command]
fn desktop_read_project_archive(
    path: String,
    auth: State<'_, AuthorizedPathsState>,
) -> Result<String, String> {
    read_authorized_project_archive(&path, &auth)
}

#[tauri::command]
fn desktop_write_project_archive(
    path: String,
    content: String,
    auth: State<'_, AuthorizedPathsState>,
) -> Result<(), String> {
    write_authorized_project_archive(&path, &content, &auth)
}

#[tauri::command]
fn desktop_can_dispatch_compiled_job(payload: CompiledJobGateInput) -> DispatchGateCheck {
    // v0.2-beta strictly keeps paid BYOK API dispatch disabled until v0.3 G3 authorization.
    evaluate_dispatch_gate(&payload, false)
}

#[tauri::command]
fn desktop_ai_refine_available() -> bool {
    OsKeychainBackend::new()
        .has_api_key(ai_refine::AI_REFINE_PROVIDER)
        .unwrap_or(false)
}

/// Performs a controlled OpenAI-compatible refinement request using the OS-keychain-stored
/// `ai_refine` key entirely inside Rust. The key is never returned to the WebView.
#[tauri::command]
async fn desktop_ai_refine_request(
    payload: DesktopAiRefineRequest,
) -> Result<DesktopAiRefineResult, DesktopAiRefineError> {
    tauri::async_runtime::spawn_blocking(move || run_ai_refine_request(payload))
        .await
        .map_err(|e| DesktopAiRefineError {
            code: "runtime_error".into(),
            message: format!("Controlled AI request task failed: {e}"),
        })?
}

#[tauri::command]
fn desktop_task_queue_submit(
    payload: serde_json::Value,
    queue: State<'_, TaskQueueManager>,
) -> Result<TaskSubmitResult, DesktopTaskError> {
    queue.submit(&TaskSubmitInput::from_ipc(payload)?)
}

#[tauri::command]
fn desktop_task_queue_lookup(
    idempotency_key: String,
    queue: State<'_, TaskQueueManager>,
) -> Result<Option<TaskQueryResult>, DesktopTaskError> {
    queue.lookup(&idempotency_key)
}

#[tauri::command]
fn desktop_task_queue_advance(
    task_id: String,
    progress: f64,
    queue: State<'_, TaskQueueManager>,
) -> Result<TaskQueryResult, DesktopTaskError> {
    queue.advance(&task_id, progress)
}

#[tauri::command]
fn desktop_task_queue_cancel(
    task_id: String,
    queue: State<'_, TaskQueueManager>,
) -> Result<TaskCancelResult, DesktopTaskError> {
    queue.cancel(&task_id)
}

#[tauri::command]
fn desktop_task_queue_query(
    task_id: String,
    queue: State<'_, TaskQueueManager>,
) -> Result<TaskQueryResult, DesktopTaskError> {
    queue.query(&task_id)
}

#[tauri::command]
fn desktop_task_queue_resume(
    queue: State<'_, TaskQueueManager>,
) -> Result<TaskResumeResult, DesktopTaskError> {
    queue.resume()
}

#[tauri::command]
fn desktop_ffmpeg_probe(
    path: String,
    auth: State<'_, AuthorizedPathsState>,
    preview: State<'_, PreviewSandbox>,
) -> Result<FfmpegProbeResult, DesktopTaskError> {
    let sandbox = preview.path()?;
    ffmpeg_probe_with(&path, &sandbox, Some(&auth))
}

#[tauri::command]
fn desktop_ffmpeg_preview_compose(
    payload: FfmpegComposeInput,
    auth: State<'_, AuthorizedPathsState>,
    preview: State<'_, PreviewSandbox>,
) -> Result<FfmpegComposeResult, DesktopTaskError> {
    let sandbox = preview.path()?;
    ffmpeg_preview_compose_with(
        &payload,
        &sandbox,
        Some(&auth),
        task_queue::resolve_ffmpeg_tool(),
        None,
    )
}

pub fn run() {
    let bridge_plugin = tauri::plugin::Builder::<tauri::Wry, ()>::new("zsx-desktop-bridge")
        .js_init_script(DESKTOP_BRIDGE_INIT_SCRIPT.to_string())
        .build();

    tauri::Builder::default()
        .manage(AuthorizedPathsState::default())
        .setup(|app| {
            app.manage(TaskQueueManager::with_local_storage(app.path().app_local_data_dir().ok()));
            Ok(())
        })
        .manage(PreviewSandbox::default())
        .plugin(bridge_plugin)
        .invoke_handler(tauri::generate_handler![
            desktop_shell_info,
            desktop_set_api_key,
            desktop_has_api_key,
            desktop_delete_api_key,
            desktop_pick_open_project_archive,
            desktop_pick_save_project_archive,
            desktop_read_project_archive,
            desktop_write_project_archive,
            desktop_can_dispatch_compiled_job,
            desktop_ai_refine_available,
            desktop_ai_refine_request,
            desktop_task_queue_submit,
            desktop_task_queue_lookup,
            desktop_task_queue_advance,
            desktop_task_queue_cancel,
            desktop_task_queue_query,
            desktop_task_queue_resume,
            desktop_ffmpeg_probe,
            desktop_ffmpeg_preview_compose,
        ])
        .run(tauri::generate_context!())
        .expect("error while running ZhongShengXiang desktop shell");
}
