//! C1/T16 desktop task queue, local mock dispatch service and FFmpeg preview pipeline.
//!
//! Security invariants:
//! - Paid/network dispatch is disabled; only the local mock service is contacted.
//! - Concurrency is capped at 2 (`MAX_CONCURRENCY`).
//! - Raw API keys, long-lived signed URLs and private media never enter task logs or exports.
//! - A task whose submit outcome is unknown (`submit_unknown`) is resolved by querying the
//!   remote id / idempotency key; it is NEVER blindly resubmitted and never double charged.
//! - FFmpeg/ffprobe are invoked via argument vectors (never a shell), with strict path and
//!   parameter validation. When ffmpeg is missing, composition degrades gracefully and keeps
//!   the original assets plus delivery manifest intact.

mod d1;
use crate::project_io::AuthorizedPathsState;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

pub const MAX_CONCURRENCY: usize = 2;
const MAX_PROMPT_CHARS: usize = 60_000;
const MAX_IDEMPOTENCY_KEY_CHARS: usize = 128;
const MAX_PREVIEW_DURATION_SEC: f64 = 600.0;
const MAX_DIMENSION: u32 = 4096;
const MIN_DIMENSION: u32 = 16;
const MAX_FPS: f64 = 120.0;
const MAX_PROBE_BYTES: usize = 1024 * 1024;
const MEDIA_EXTENSIONS: &[&str] = &["mp4", "webm", "mov", "mkv", "m4a", "mp3", "wav", "ogg", "aac", "flac"];
const PREVIEW_SANDBOX_DIR_NAME: &str = "zsx-preview-sandbox";

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DesktopTaskError {
    pub code: String,
    pub message: String,
}

impl DesktopTaskError {
    fn new(code: &str, message: impl Into<String>) -> Self {
        Self { code: code.into(), message: message.into() }
    }
}

impl std::fmt::Display for DesktopTaskError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for DesktopTaskError {}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TaskBudgetLimit {
    #[serde(default)]
    pub known: bool,
    #[serde(default)]
    pub max_amount: Option<f64>,
    #[serde(default)]
    pub currency: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TaskAuthorizationScope {
    pub project_id: String,
    #[serde(default)]
    pub shot_id: Option<String>,
    #[serde(default)]
    pub allow_paid: bool,
    #[serde(default)]
    pub allow_network: bool,
    #[serde(default = "default_operator")]
    pub operator: String,
}

fn default_operator() -> String {
    "user".into()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TaskBinding {
    pub idempotency_key: String,
    pub project_id: String,
    pub shot_id: String,
    pub request_fingerprint: String,
    pub prompt: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub negative: Option<String>,
    #[serde(default)]
    pub params: serde_json::Value,
    pub target_model: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub budget_limit: Option<TaskBudgetLimit>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub authorization_scope: Option<TaskAuthorizationScope>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TaskSubmitInput {
    pub project_id: String,
    pub shot_id: String,
    pub idempotency_key: String,
    pub target_model: String,
    pub prompt: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub negative: Option<String>,
    #[serde(default)]
    pub params: serde_json::Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub generation_record_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub batch_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub budget_amount: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub currency: Option<String>,
    #[serde(default)]
    pub allow_paid: bool,
    #[serde(default)]
    pub allow_network: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TaskStatus {
    SubmitUnknown,
    Queued,
    Accepted,
    Running,
    CancelPending,
    Canceled,
    ResultReady,
    DownloadFailed,
    Archived,
    Failed,
    Expired,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskAttempt {
    pub at: String,
    pub kind: String,
    pub outcome: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote_task_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TaskBilling {
    pub accepted_submissions: u32,
    pub charged_count: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskRecord {
    pub id: String,
    pub project_id: String,
    pub shot_id: String,
    pub status: TaskStatus,
    pub binding: TaskBinding,
    pub provider: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote_task_id: Option<String>,
    #[serde(default)]
    pub remote_progress: f64,
    #[serde(default)]
    pub attempts: Vec<TaskAttempt>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub result: Option<serde_json::Value>,
    #[serde(default)]
    pub billing: TaskBilling,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cancel_requested_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cancel_confirmed_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub failure_code: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub failure_message: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskSubmitResult {
    pub task: TaskRecord,
    pub accepted_submissions: u32,
    pub concurrency: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskCancelResult {
    pub status: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote_task_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskResumeResult {
    pub resumed: Vec<String>,
    pub charged_during_resume: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskQueryResult {
    pub task: TaskRecord,
    pub accepted_submissions: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegProbeResult {
    pub available: bool,
    #[serde(default)]
    pub duration_sec: Option<f64>,
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
    #[serde(default)]
    pub fps: Option<f64>,
    #[serde(default)]
    pub has_audio: Option<bool>,
    #[serde(default)]
    pub audio_channels: Option<u32>,
    #[serde(default)]
    pub video_codec: Option<String>,
    #[serde(default)]
    pub audio_codec: Option<String>,
    #[serde(default)]
    pub container: Option<String>,
    #[serde(default)]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegComposeInput {
    pub output_path: String,
    pub duration_sec: f64,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    #[serde(default = "default_true")]
    pub with_audio: bool,
    #[serde(default)]
    pub color: Option<String>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegComposeResult {
    pub ok: bool,
    #[serde(default)]
    pub output_path: Option<String>,
    #[serde(default)]
    pub duration_sec: Option<f64>,
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
    #[serde(default)]
    pub fps: Option<f64>,
    #[serde(default)]
    pub has_audio: Option<bool>,
    #[serde(default)]
    pub probe: Option<FfmpegProbeResult>,
    #[serde(default)]
    pub degraded: bool,
    #[serde(default)]
    pub retained_assets: Vec<String>,
    #[serde(default)]
    pub message: Option<String>,
}

fn now_iso() -> String {
    let dur = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
    format!("{}.{:03}Z", dur.as_secs(), dur.subsec_millis())
}

/// Scrubs raw secrets and long-lived signed URL query parameters from any text.
pub fn scrub_sensitive_text(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let bytes = input.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let rest = &input[i..];
        if rest.starts_with("http://") || rest.starts_with("https://") {
            let end = rest
                .find(|c: char| c.is_whitespace() || c == '"' || c == '<' || c == '>')
                .unwrap_or(rest.len());
            let url = &rest[..end];
            let lower = url.to_ascii_lowercase();
            let signed = lower.contains("?signature=")
                || lower.contains("&signature=")
                || lower.contains("?token=")
                || lower.contains("&token=")
                || lower.contains("?expires=")
                || lower.contains("&expires=")
                || lower.contains("x-amz-signature=")
                || lower.contains("sig=");
            if signed {
                out.push_str("[stripped:sensitive-url]");
            } else {
                out.push_str(url);
            }
            i += end;
        } else {
            let ch = rest.chars().next().unwrap();
            out.push(ch);
            i += ch.len_utf8();
        }
    }
    out
}

/// Validates an absolute normalized media path shape (no traversal/NUL/shell metacharacters).
/// Note: lexical validation alone NEVER authorizes a path; callers must pass through
/// `authorize_media_output_path` or `authorize_media_probe_path` before any ffmpeg/ffprobe run.
pub fn validate_local_media_path(raw: &str) -> Result<String, DesktopTaskError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err(DesktopTaskError::new("invalid_path", "Path is empty or contains invalid characters."));
    }
    if !Path::new(trimmed).is_absolute() {
        return Err(DesktopTaskError::new("invalid_path", "Path must be absolute."));
    }
    let path = Path::new(trimmed);
    for comp in path.components() {
        match comp {
            Component::ParentDir => {
                return Err(DesktopTaskError::new("invalid_path", "Path traversal ('..') is forbidden."));
            }
            // canonicalize() emits verbatim drive prefixes on Windows. Network
            // shares and devices are outside the local preview contract.
            #[cfg(windows)]
            Component::Prefix(prefix) if matches!(prefix.kind(),
                std::path::Prefix::Disk(_) | std::path::Prefix::VerbatimDisk(_)) => {}
            Component::RootDir | Component::Normal(_) => {}
            _ => return Err(DesktopTaskError::new("invalid_path", "Path must be normalized.")),
        }
    }
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| DesktopTaskError::new("invalid_path", "Path must include a file name."))?;
    if name.starts_with('.') || name.contains("..") || !name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-')) {
        return Err(DesktopTaskError::new("invalid_path", "File name contains unsupported characters."));
    }
    Ok(trimmed.to_string())
}

/// Validates that the target file extension belongs to known media containers.
pub fn validate_media_extension(path: &str) -> Result<(), DesktopTaskError> {
    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .ok_or_else(|| DesktopTaskError::new("invalid_media_extension", "Media path must have a file extension."))?;
    if !MEDIA_EXTENSIONS.contains(&ext.as_str()) {
        return Err(DesktopTaskError::new(
            "invalid_media_extension",
            format!("Media extension '.{ext}' is not permitted for FFmpeg operations."),
        ));
    }
    Ok(())
}

fn reject_symlink_if_exists(path: &Path) -> Result<(), DesktopTaskError> {
    if let Ok(meta) = fs::symlink_metadata(path) {
        if meta.file_type().is_symlink() {
            return Err(DesktopTaskError::new("symlink_forbidden", "Symlink targets are forbidden for FFmpeg I/O."));
        }
        if !meta.is_file() {
            return Err(DesktopTaskError::new("invalid_path", "Target path exists and is not a regular file."));
        }
    }
    Ok(())
}

fn canonicalize_dir_checked(dir: &Path) -> Result<PathBuf, DesktopTaskError> {
    if let Ok(meta) = fs::symlink_metadata(dir) {
        if meta.file_type().is_symlink() {
            return Err(DesktopTaskError::new("symlink_forbidden", "Parent directory must not be a symlink."));
        }
    }
    dir.canonicalize()
        .map_err(|e| DesktopTaskError::new("invalid_path", format!("Parent directory cannot be canonicalized: {e}")))
}

/// Each running instance owns a fresh directory. A WebView can request a leaf
/// name, never choose the sandbox root or reuse another instance's previews.
#[derive(Default)]
pub struct PreviewSandbox(std::sync::OnceLock<Result<tempfile::TempDir, DesktopTaskError>>);

impl PreviewSandbox {
    pub fn path(&self) -> Result<PathBuf, DesktopTaskError> {
        let dir = self.0.get_or_init(|| {
            let mut builder = tempfile::Builder::new();
            builder.prefix(PREVIEW_SANDBOX_DIR_NAME);
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                builder.permissions(fs::Permissions::from_mode(0o700));
            }
            builder.tempdir()
            .map_err(|_| DesktopTaskError::new("sandbox_unavailable", "Cannot create preview directory."))
        }).as_ref().map_err(Clone::clone)?;
        canonicalize_dir_checked(dir.path())
    }
}

/// Authorizes a candidate output path for FFmpeg composition:
///  - It MUST reside directly inside `sandbox_dir` (canonicalized, non-symlink), OR
///  - it MUST be an exact file path previously authorized through the native picker (`auth.is_file_authorized`).
/// Never accepts arbitrary paths like ~/.bashrc or outside-temp directories.
pub fn authorize_media_output_path(
    raw_path: &str,
    sandbox_dir: &Path,
    auth: Option<&AuthorizedPathsState>,
) -> Result<String, DesktopTaskError> {
    let path = Path::new(raw_path);
    let requested = if path.file_name() == Some(path.as_os_str()) {
        sandbox_dir.join(path)
    } else {
        path.to_owned()
    };
    let lexical = validate_local_media_path(&requested.to_string_lossy())?;
    validate_media_extension(&lexical)?;
    let candidate = Path::new(&lexical);
    let file_name = candidate
        .file_name()
        .ok_or_else(|| DesktopTaskError::new("invalid_path", "Missing file name."))?;
    let parent = candidate
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| DesktopTaskError::new("invalid_path", "Missing parent directory."))?;
    let canonical_parent = canonicalize_dir_checked(parent)?;
    reject_symlink_if_exists(candidate)?;
    let resolved = canonical_parent.join(file_name);

    let canonical_sandbox = canonicalize_dir_checked(sandbox_dir)?;
    if canonical_parent == canonical_sandbox {
        return Ok(resolved.to_string_lossy().into_owned());
    }

    if let Some(auth) = auth {
        // Only exact picker-authorized file paths outside the sandbox are allowed.
        if auth.is_file_authorized(&resolved) {
            return Ok(resolved.to_string_lossy().into_owned());
        }
    }

    Err(DesktopTaskError::new(
        "unauthorized_media_path",
        "Output path is outside the controlled preview sandbox and has not been authorized by a native file picker.",
    ))
}

/// Authorizes a probe target: it must be a regular non-symlink media file either inside the
/// preview sandbox or at an exact picker-authorized path.
pub fn authorize_media_probe_path(
    raw_path: &str,
    sandbox_dir: &Path,
    auth: Option<&AuthorizedPathsState>,
) -> Result<String, DesktopTaskError> {
    let lexical = validate_local_media_path(raw_path)?;
    validate_media_extension(&lexical)?;
    let path = Path::new(&lexical);
    let file_name = path
        .file_name()
        .ok_or_else(|| DesktopTaskError::new("invalid_path", "Missing file name."))?;
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| DesktopTaskError::new("invalid_path", "Missing parent directory."))?;
    let canonical_parent = canonicalize_dir_checked(parent)?;
    reject_symlink_if_exists(path)?;
    let resolved = canonical_parent.join(file_name);
    if canonical_parent != canonicalize_dir_checked(sandbox_dir)?
        && !auth.is_some_and(|state| state.is_file_authorized(&resolved))
    {
        return Err(DesktopTaskError::new("unauthorized_media_path", "Select the specific media file first."));
    }
    if !resolved.is_file() {
        return Err(DesktopTaskError::new("file_not_found", "Media file does not exist."));
    }
    Ok(resolved.to_string_lossy().into_owned())
}

/// Validates a color string for ffmpeg `color=` filter (hex 0xRRGGBB or named ascii).
pub fn validate_color(raw: Option<&str>) -> Result<String, DesktopTaskError> {
    let color = raw.unwrap_or("0x1e293b").trim();
    if let Some(hex) = color.strip_prefix("0x") {
        if hex.len() == 6 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
            return Ok(color.to_string());
        }
    } else if !color.is_empty() && color.len() <= 32 && color.chars().all(|c| c.is_ascii_alphabetic()) {
        return Ok(color.to_string());
    }
    Err(DesktopTaskError::new("invalid_color", "Preview color must be 0xRRGGBB or an ASCII color name."))
}

#[derive(Debug, Default)]
pub struct MockServiceState {
    pub accepted_submissions: u32,
    pub tasks: Vec<TaskRecord>,
    pub peak_concurrency: usize,
    pub submit_attempts: u32,
    pub idempotency_index: HashMap<String, usize>,
}

impl MockServiceState {
    fn active_count(&self) -> usize {
        self.tasks
            .iter()
            .filter(|t| matches!(t.status, TaskStatus::Accepted | TaskStatus::Running | TaskStatus::CancelPending))
            .count()
    }
}

#[derive(Debug, Default)]
pub struct TaskQueueManager {
    inner: Mutex<QueueInner>,
    storage: Option<Result<d1::Storage, DesktopTaskError>>,
}

#[derive(Debug, Default)]
struct QueueInner {
    service: MockServiceState,
    persisted_tasks: Vec<TaskRecord>,
    next_remote_id: u32,
}

fn validate_submit(input: &TaskSubmitInput) -> Result<(), DesktopTaskError> {
    if input.prompt.trim().is_empty() {
        return Err(DesktopTaskError::new("dispatch_blocked", "Compiled prompt is empty."));
    }
    if input.prompt.len() > MAX_PROMPT_CHARS {
        return Err(DesktopTaskError::new("invalid_request", "Prompt exceeds the controlled request size limit."));
    }
    if input.allow_paid || input.allow_network {
        return Err(DesktopTaskError::new("paid_dispatch_disabled", "Paid/network dispatch is disabled in this phase."));
    }
    let key = input.idempotency_key.trim();
    if key.starts_with("d1:") || input.params["scope"] == "offline_text_only" {
        return d1::validate_receipt(input);
    }
    if key.is_empty() || key.len() > MAX_IDEMPOTENCY_KEY_CHARS {
        return Err(DesktopTaskError::new("invalid_idempotency_key", "Idempotency key is missing or malformed."));
    }
    if !key.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | ':' | '-')) {
        return Err(DesktopTaskError::new("invalid_idempotency_key", "Idempotency key contains unsupported characters."));
    }
    if input.project_id.trim().is_empty() || input.shot_id.trim().is_empty() || input.target_model.trim().is_empty() {
        return Err(DesktopTaskError::new("invalid_request", "Project, shot and target model are required."));
    }
    Ok(())
}

fn make_binding(input: &TaskSubmitInput) -> TaskBinding {
    let fingerprint_source = format!(
        "{}|{}|{}|{}",
        input.shot_id, input.prompt, input.params, input.target_model
    );
    TaskBinding {
        idempotency_key: input.idempotency_key.trim().to_string(),
        project_id: input.project_id.clone(),
        shot_id: input.shot_id.clone(),
        request_fingerprint: input.idempotency_key.strip_prefix("d1:").map(str::to_owned)
            .unwrap_or_else(|| stable_hex(&fingerprint_source)),
        prompt: input.prompt.clone(),
        negative: input.negative.as_ref().map(|n| scrub_sensitive_text(n)),
        params: input.params.clone(),
        target_model: input.target_model.clone(),
        budget_limit: Some(TaskBudgetLimit {
            known: input.budget_amount.is_some(),
            max_amount: input.budget_amount,
            currency: input.currency.clone(),
        }),
        authorization_scope: Some(TaskAuthorizationScope {
            project_id: input.project_id.clone(),
            shot_id: Some(input.shot_id.clone()),
            allow_paid: false,
            allow_network: false,
            operator: default_operator(),
        }),
    }
}

/// Deterministic non-cryptographic fingerprint (FNV-1a 64-bit) sufficient for request identity.
pub fn stable_hex(input: &str) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in input.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

fn new_mock_task(binding: TaskBinding, remote_number: Option<u32>, now: String) -> TaskRecord {
    let d1 = binding.idempotency_key.starts_with("d1:");
    let id = if d1 { format!("task-{}", binding.request_fingerprint) }
        else { format!("task-{}", stable_hex(&binding.idempotency_key)) };
    let remote_task_id = remote_number.map(|n| format!("mock-remote-{n}"));
    let accepted = remote_task_id.is_some();
    TaskRecord {
        id,
        project_id: binding.project_id.clone(),
        shot_id: binding.shot_id.clone(),
        status: if accepted { TaskStatus::Accepted } else { TaskStatus::SubmitUnknown },
        binding,
        provider: "mock-local".into(),
        remote_task_id: remote_task_id.clone(),
        remote_progress: if accepted && !d1 { 10.0 } else { 0.0 },
        attempts: vec![TaskAttempt {
            at: now.clone(), kind: "submit".into(),
            outcome: if accepted { "ok" } else { "pending" }.into(),
            remote_task_id,
            note: Some(if accepted { "accepted" } else { "concurrency_full" }.into()),
        }],
        result: None,
        billing: TaskBilling {
            accepted_submissions: u32::from(accepted),
            // C1 exercises a simulated charge. D1 records only local acceptance.
            charged_count: u32::from(accepted && !d1),
        },
        cancel_requested_at: None, cancel_confirmed_at: None,
        failure_code: (d1 && !accepted).then(|| "concurrency_full".into()), failure_message: None,
        created_at: now.clone(), updated_at: now,
    }
}

fn mock_result(task: &TaskRecord) -> Result<serde_json::Value, DesktopTaskError> {
    let remote = task.remote_task_id.as_deref()
        .ok_or_else(|| DesktopTaskError::new("invalid_transition", "Task has not been accepted."))?;
    Ok(serde_json::json!({
        "mediaUri": format!("mock://result/{remote}"),
        "mediaKind": if task.binding.target_model == "qwen_image" { "image" } else { "video" },
        "source": "mock_service",
    }))
}

impl TaskQueueManager {
    pub fn new() -> Self {
        Self::default()
    }

    fn lock(&self) -> Result<std::sync::MutexGuard<'_, QueueInner>, DesktopTaskError> {
        self.inner.lock().map_err(|_| DesktopTaskError::new("internal_error", "Task queue lock poisoned."))
    }

    /// Submits a task. On timeout/network failure the task stays `submit_unknown`; it is never
    /// blindly resubmitted. A duplicate idempotency key resolves to the existing task without charging.
    pub fn submit(&self, input: &TaskSubmitInput) -> Result<TaskSubmitResult, DesktopTaskError> {
        validate_submit(input)?;
        let binding = make_binding(input);
        if binding.idempotency_key.starts_with("d1:") { self.check_storage()?; }
        let mut inner = self.lock()?;
        let concurrency = inner.service.active_count();
        let accepted = concurrency < MAX_CONCURRENCY;
        let slot = inner.persisted_tasks.iter().position(|t| t.binding.idempotency_key == binding.idempotency_key);
        let remote = inner.service.tasks.iter().find(|t| t.binding.idempotency_key == binding.idempotency_key);
        if let Some(existing) = slot.map(|i| &inner.persisted_tasks[i]).or(remote) {
            if binding.idempotency_key.starts_with("d1:") && existing.binding != binding {
                return Err(DesktopTaskError::new("idempotency_conflict", "Receipt conflicts with the original request."));
            }
            // Only an explicit D1 submit can promote a known capacity rejection.
            // Lookup and restart never allocate a slot, even if capacity has returned.
            let retry = accepted && remote.is_none() && binding.idempotency_key.starts_with("d1:")
                && existing.status == TaskStatus::SubmitUnknown && existing.remote_task_id.is_none()
                && existing.failure_code.as_deref() == Some("concurrency_full")
                && existing.billing.accepted_submissions == 0 && existing.billing.charged_count == 0;
            if !retry {
                return Ok(TaskSubmitResult {
                    task: existing.clone(), accepted_submissions: inner.service.accepted_submissions, concurrency,
                });
            }
        }
        let number = if accepted {
            Some(inner.next_remote_id.checked_add(1).filter(|n| *n != u32::MAX)
                .ok_or_else(|| DesktopTaskError::new("id_exhausted", "Local task IDs exhausted."))?)
        } else { None };
        let mut task = new_mock_task(binding, number, now_iso());
        if let Some(index) = slot {
            let previous = &inner.persisted_tasks[index];
            task.created_at = previous.created_at.clone();
            task.attempts.splice(..0, previous.attempts.iter().cloned());
        }
        self.save_receipt(&task)?;
        if let Some(index) = slot {
            inner.persisted_tasks[index] = task.clone();
        } else {
            inner.persisted_tasks.push(task.clone());
        }
        inner.service.submit_attempts += 1;
        if !accepted {
            return Ok(TaskSubmitResult { task, accepted_submissions: inner.service.accepted_submissions, concurrency });
        }
        inner.service.accepted_submissions += 1;
        inner.next_remote_id += 1;
        let index = inner.service.tasks.len();
        inner.service.idempotency_index.insert(task.binding.idempotency_key.clone(), index);
        inner.service.tasks.push(task.clone());
        inner.service.peak_concurrency = inner.service.peak_concurrency.max(inner.service.active_count());
        let concurrency = inner.service.active_count();
        Ok(TaskSubmitResult { task, accepted_submissions: inner.service.accepted_submissions, concurrency })
    }

    /// Resolves an unknown-submit task by querying the local mock service by idempotency key.
    pub fn query(&self, task_id: &str) -> Result<TaskQueryResult, DesktopTaskError> {
        let mut inner = self.lock()?;
        let task = inner
            .persisted_tasks
            .iter()
            .find(|t| t.id == task_id)
            .cloned()
            .ok_or_else(|| DesktopTaskError::new("task_not_found", "Task was not found."))?;
        // The native simulator commits D1 progress and billing before acknowledging changes.
        if task.binding.idempotency_key.starts_with("d1:") {
            return Ok(TaskQueryResult { task, accepted_submissions: inner.service.accepted_submissions });
        }
        let remote = task
            .remote_task_id
            .as_ref()
            .and_then(|rid| inner.service.tasks.iter().find(|t| t.remote_task_id.as_deref() == Some(rid.as_str())).cloned())
            .or_else(|| {
                inner
                    .service
                    .idempotency_index
                    .get(&task.binding.idempotency_key)
                    .and_then(|idx| inner.service.tasks.get(*idx).cloned())
            });
        let mut next = task.clone();
        let now = now_iso();
        if let Some(remote) = remote {
            next.remote_task_id = remote.remote_task_id.clone();
            next.remote_progress = remote.remote_progress;
            next.billing = remote.billing.clone();
            if next.status == TaskStatus::SubmitUnknown {
                next.status = remote.status.clone();
            } else if next.status == TaskStatus::CancelPending && remote.status == TaskStatus::Canceled {
                next.status = TaskStatus::Canceled;
                next.cancel_confirmed_at = Some(now.clone());
            } else if remote.status == TaskStatus::Canceled
                && matches!(next.status, TaskStatus::Accepted | TaskStatus::Queued | TaskStatus::Running)
            {
                next.status = TaskStatus::Canceled;
            } else if remote.status == TaskStatus::ResultReady
                && matches!(next.status, TaskStatus::Accepted | TaskStatus::Queued | TaskStatus::Running | TaskStatus::CancelPending)
            {
                next.status = TaskStatus::ResultReady;
            } else if remote.status == TaskStatus::Running
                && matches!(next.status, TaskStatus::Accepted | TaskStatus::Queued)
            {
                next.status = TaskStatus::Running;
            }
            next.attempts.push(TaskAttempt {
                at: now.clone(),
                kind: "query".into(),
                outcome: "ok".into(),
                remote_task_id: remote.remote_task_id.clone(),
                note: None,
            });
        } else {
            next.attempts.push(TaskAttempt {
                at: now.clone(),
                kind: "query".into(),
                outcome: "not_found".into(),
                remote_task_id: None,
                note: None,
            });
        }
        next.updated_at = now;
        if let Some(slot) = inner.persisted_tasks.iter_mut().find(|t| t.id == task_id) {
            *slot = next.clone();
        }
        Ok(TaskQueryResult { task: next, accepted_submissions: inner.service.accepted_submissions })
    }

    /// Requests cancellation; returns `cancel_pending` until the service confirms.
    pub fn cancel(&self, task_id: &str) -> Result<TaskCancelResult, DesktopTaskError> {
        let mut inner = self.lock()?;
        let Some(task) = inner.persisted_tasks.iter_mut().find(|t| t.id == task_id) else {
            return Ok(TaskCancelResult { status: "not_found".into(), remote_task_id: None });
        };
        let now = now_iso();
        if matches!(task.status, TaskStatus::CancelPending) {
            return Ok(TaskCancelResult { status: "cancel_pending".into(), remote_task_id: task.remote_task_id.clone() });
        }
        // Mirrors TASK_TRANSITIONS in packages/spec/src/task.ts: only active/queued/submit_unknown
        // tasks can transition to cancel_pending. Terminal states and result_ready cannot be canceled.
        if !matches!(
            task.status,
            TaskStatus::SubmitUnknown | TaskStatus::Queued | TaskStatus::Accepted | TaskStatus::Running
        ) {
            return Err(DesktopTaskError::new(
                "invalid_transition",
                format!("Task in status {:?} cannot transition to cancel_pending.", task.status),
            ));
        }
        if task.binding.idempotency_key.starts_with("d1:")
            && (task.binding.target_model != "wan" || task.status != TaskStatus::Accepted)
        {
            return Err(DesktopTaskError::new("invalid_transition", "Only a waiting video can be canceled."));
        }
        let mut pending = task.clone();
        pending.status = TaskStatus::CancelPending;
        pending.cancel_requested_at = Some(now.clone());
        pending.updated_at = now;
        self.save_receipt(&pending)?;
        *task = pending;
        let remote_task_id = task.remote_task_id.clone();
        if let Some(remote) = remote_task_id.as_ref().and_then(|rid| {
            inner.service.tasks.iter_mut().find(|t| t.remote_task_id.as_deref() == Some(rid.as_str()))
        }) {
            remote.status = TaskStatus::CancelPending;
        }
        Ok(TaskCancelResult { status: "cancel_pending".into(), remote_task_id })
    }

    /// Resumes non-terminal tasks after restart from saved remote ids; never charges again.
    pub fn resume(&self) -> Result<TaskResumeResult, DesktopTaskError> {
        let ids: Vec<String> = {
            let inner = self.lock()?;
            inner
                .persisted_tasks
                .iter()
                .filter(|t| {
                    matches!(
                        t.status,
                        TaskStatus::SubmitUnknown
                            | TaskStatus::Queued
                            | TaskStatus::Accepted
                            | TaskStatus::Running
                            | TaskStatus::CancelPending
                            | TaskStatus::ResultReady
                            | TaskStatus::DownloadFailed
                    )
                })
                .map(|t| t.id.clone())
                .collect()
        };
        // Reconciling an earlier acceptance updates the client without a new service charge.
        // Count operations in this resume only. Concurrent submissions belong to their own jobs.
        let mut resumed = Vec::new();
        for id in ids {
            let queried = self.query(&id)?;
            if queried.task.remote_task_id.is_some() || queried.task.status == TaskStatus::SubmitUnknown {
                resumed.push(id);
            }
        }
        Ok(TaskResumeResult { resumed, charged_during_resume: 0 })
    }

    /// Zero only confirms a pending cancellation. Late callbacks must not reopen finished tasks.
    pub fn advance(&self, task_id: &str, progress: f64) -> Result<TaskQueryResult, DesktopTaskError> {
        if !(0.0..=100.0).contains(&progress) {
            return Err(DesktopTaskError::new("invalid_progress", "Progress must be in [0, 100]."));
        }
        let mut inner = self.lock()?;
        let accepted_submissions = inner.service.accepted_submissions;
        let slot = inner.persisted_tasks.iter_mut().find(|t| t.id == task_id)
            .ok_or_else(|| DesktopTaskError::new("task_not_found", "Task was not found."))?;
        let mut task = slot.clone();
        let now = now_iso();
        match task.status {
            TaskStatus::CancelPending if progress == 0.0 => {
                task.status = TaskStatus::Canceled;
                task.cancel_confirmed_at = Some(now.clone());
            }
            TaskStatus::Accepted | TaskStatus::Running if progress > 0.0 => {
                if task.status == TaskStatus::Running && progress <= task.remote_progress {
                    return Ok(TaskQueryResult { task, accepted_submissions });
                }
                task.remote_progress = progress;
                if progress == 100.0 {
                    task.status = TaskStatus::ResultReady;
                    task.result = Some(mock_result(&task)?);
                } else {
                    task.status = TaskStatus::Running;
                }
            }
            TaskStatus::ResultReady | TaskStatus::Canceled | TaskStatus::Expired |
            TaskStatus::Archived | TaskStatus::Failed | TaskStatus::DownloadFailed => {
                return Ok(TaskQueryResult { task, accepted_submissions });
            }
            _ => return Err(DesktopTaskError::new("invalid_transition", "Progress is not valid in this task state.")),
        }
        task.updated_at = now;
        self.save_receipt(&task)?;
        *slot = task.clone();
        if let Some(remote) = inner.service.tasks.iter_mut().find(|remote| remote.id == task_id) {
            *remote = task.clone();
        }
        Ok(TaskQueryResult { task, accepted_submissions })
    }

    pub fn peak_concurrency(&self) -> usize {
        self.lock().map(|i| i.service.peak_concurrency).unwrap_or(0)
    }

    /// Snapshot of persisted task records for restart tests/UI persistence.
    pub fn snapshot_tasks(&self) -> Vec<TaskRecord> {
        self.lock().map(|i| i.persisted_tasks.clone()).unwrap_or_default()
    }

    /// Restores persisted task records into a fresh manager (simulating app restart).
    /// Remote mock state is reconstructed from saved remote ids/progress; no charge is added.
    pub fn restore_persisted_tasks(&self, tasks: Vec<TaskRecord>) -> Result<(), DesktopTaskError> {
        let mut inner = self.lock()?;
        let mut unique_tasks: Vec<TaskRecord> = Vec::with_capacity(tasks.len());
        for t in tasks {
            if let Some(existing) = unique_tasks.iter_mut().find(|e| e.id == t.id) {
                *existing = t;
            } else {
                unique_tasks.push(t);
            }
        }
        inner.persisted_tasks = unique_tasks.clone();
        inner.service.tasks = unique_tasks
            .iter()
            .filter(|t| t.remote_task_id.is_some())
            .cloned()
            .collect();
        inner.service.idempotency_index.clear();
        let keys: Vec<(String, usize)> = inner
            .service
            .tasks
            .iter()
            .enumerate()
            .map(|(idx, remote)| (remote.binding.idempotency_key.clone(), idx))
            .collect();
        for (key, idx) in keys {
            inner.service.idempotency_index.insert(key, idx);
        }
        inner.service.accepted_submissions = inner
            .service
            .tasks
            .iter()
            .filter(|t| t.billing.charged_count > 0 || t.billing.accepted_submissions > 0)
            .count() as u32;
        inner.service.peak_concurrency = inner.service.active_count();
        inner.next_remote_id = unique_tasks
            .iter()
            .filter_map(|t| t.remote_task_id.as_deref())
            .filter_map(|rid| rid.strip_prefix("mock-remote-").and_then(|n| n.parse::<u32>().ok()))
            .max()
            .unwrap_or(0);
        Ok(())
    }
}

/// Locates ffmpeg/ffprobe from explicit override or PATH; returns None when unavailable.
/// - `ffmpeg`: uses `ZSX_FFMPEG_PATH` if set.
/// - `ffprobe`: uses `ZSX_FFPROBE_PATH` if set; otherwise derives `<dir-of-ZSX_FFMPEG_PATH>/ffprobe`
///   from `ZSX_FFMPEG_PATH` (never string-concatenates `ffmpeg` + `probe`).
pub fn resolve_ffmpeg_tool() -> Option<String> {
    resolve_tool("ffmpeg")
}

fn configured_tool(name: &str, ffmpeg: Option<&str>, probe: Option<&str>) -> Option<String> {
    let explicit = if name == "ffprobe" { probe } else { ffmpeg };
    let valid = |path: &PathBuf| path.is_absolute() && path.is_file();
    let path = explicit.map(str::trim).map(PathBuf::from).filter(valid).or_else(|| {
        if name != "ffprobe" { return None; }
        Some(Path::new(ffmpeg?.trim()).parent()?.join("ffprobe")).filter(valid)
    })?;
    Some(path.to_string_lossy().into_owned())
}

fn resolve_tool(name: &str) -> Option<String> {
    let ffmpeg = std::env::var("ZSX_FFMPEG_PATH").ok();
    let probe = std::env::var("ZSX_FFPROBE_PATH").ok();
    if let Some(path) = configured_tool(name, ffmpeg.as_deref(), probe.as_deref()) {
        return Some(path);
    }
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        let candidate = dir.join(name);
        if candidate.is_file() {
            return Some(candidate.to_string_lossy().into_owned());
        }
    }
    None
}

fn parse_fps(raw: &str) -> Option<f64> {
    if let Some((num, den)) = raw.split_once('/') {
        let n: f64 = num.parse().ok()?;
        let d: f64 = den.parse().ok()?;
        if d > 0.0 && n > 0.0 {
            return Some((n / d * 1000.0).round() / 1000.0);
        }
        return None;
    }
    raw.parse::<f64>().ok().filter(|v| *v > 0.0)
}

/// Parses ffprobe JSON output into a probe result.
pub fn parse_ffprobe_json(raw: &str) -> FfmpegProbeResult {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(raw) else {
        return FfmpegProbeResult { available: false, error: Some("ffprobe output is not valid JSON".into()), ..Default::default() };
    };
    let streams = value.get("streams").and_then(|s| s.as_array()).cloned().unwrap_or_default();
    let format = value.get("format").cloned().unwrap_or(serde_json::Value::Null);
    let duration_sec = format
        .get("duration")
        .and_then(|d| d.as_str())
        .and_then(|d| d.parse::<f64>().ok());
    let container = format.get("format_name").and_then(|f| f.as_str()).map(|s| s.to_string());
    let video = streams.iter().find(|s| s.get("codec_type").and_then(|c| c.as_str()) == Some("video"));
    let audio = streams.iter().find(|s| s.get("codec_type").and_then(|c| c.as_str()) == Some("audio"));
    let width = video.and_then(|v| v.get("width")).and_then(|w| w.as_u64()).map(|w| w as u32);
    let height = video.and_then(|v| v.get("height")).and_then(|h| h.as_u64()).map(|h| h as u32);
    let fps = video
        .and_then(|v| v.get("avg_frame_rate").or_else(|| v.get("r_frame_rate")))
        .and_then(|f| f.as_str())
        .and_then(parse_fps);
    let video_codec = video.and_then(|v| v.get("codec_name")).and_then(|c| c.as_str()).map(|s| s.to_string());
    let audio_channels = audio.and_then(|a| a.get("channels")).and_then(|c| c.as_u64()).map(|c| c as u32);
    let audio_codec = audio.and_then(|a| a.get("codec_name")).and_then(|c| c.as_str()).map(|s| s.to_string());
    FfmpegProbeResult {
        available: true,
        duration_sec,
        width,
        height,
        fps,
        has_audio: Some(audio.is_some()),
        audio_channels,
        video_codec,
        audio_codec,
        container,
        error: None,
    }
}

pub fn ffmpeg_probe_with(
    raw_path: &str,
    sandbox_dir: &Path,
    auth: Option<&AuthorizedPathsState>,
) -> Result<FfmpegProbeResult, DesktopTaskError> {
    let path = authorize_media_probe_path(raw_path, sandbox_dir, auth)?;
    let Some(ffprobe) = resolve_tool("ffprobe") else {
        return Ok(FfmpegProbeResult { available: false, error: Some("ffprobe is not installed.".into()), ..Default::default() });
    };
    run_probe(&path, &ffprobe)
}

fn run_probe(path: &str, ffprobe: &str) -> Result<FfmpegProbeResult, DesktopTaskError> {
    let output = Command::new(ffprobe)
        .args([
            "-v",
            "error",
            "-protocol_whitelist", "file",
            "-format_whitelist", "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mp3,wav,ogg,aac,flac",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
        ])
        .arg(path)
        .output();
    match output {
        Ok(out) if out.status.success() => {
            if out.stdout.len() > MAX_PROBE_BYTES {
                return Ok(FfmpegProbeResult { available: false, error: Some("ffprobe output exceeded size limit.".into()), ..Default::default() });
            }
            let text = String::from_utf8_lossy(&out.stdout);
            Ok(parse_ffprobe_json(&text))
        }
        Ok(_) => Ok(FfmpegProbeResult {
            available: false,
            error: Some("Unable to inspect the selected media.".into()),
            ..Default::default()
        }),
        Err(err) => Ok(FfmpegProbeResult { available: false, error: Some(format!("Failed to run ffprobe: {err}")), ..Default::default() }),
    }
}

pub fn ffmpeg_preview_compose_with(
    input: &FfmpegComposeInput,
    sandbox_dir: &Path,
    auth: Option<&AuthorizedPathsState>,
    ffmpeg_bin: Option<String>,
    probe_bin_override: Option<&str>,
) -> Result<FfmpegComposeResult, DesktopTaskError> {
    let output_path = authorize_media_output_path(&input.output_path, sandbox_dir, auth)?;
    if !input.duration_sec.is_finite() || input.duration_sec <= 0.0 || input.duration_sec > MAX_PREVIEW_DURATION_SEC {
        return Err(DesktopTaskError::new("invalid_duration", "Preview duration must be within (0, 600] seconds."));
    }
    if !(MIN_DIMENSION..=MAX_DIMENSION).contains(&input.width) || !(MIN_DIMENSION..=MAX_DIMENSION).contains(&input.height) {
        return Err(DesktopTaskError::new("invalid_dimensions", "Preview dimensions must be within [16, 4096]."));
    }
    if !input.fps.is_finite() || input.fps <= 0.0 || input.fps > MAX_FPS {
        return Err(DesktopTaskError::new("invalid_fps", "Preview fps must be within (0, 120]."));
    }
    let color = validate_color(input.color.as_deref())?;
    let probe_bin = probe_bin_override.map(str::to_owned).or_else(|| resolve_tool("ffprobe"));
    let missing = if ffmpeg_bin.is_none() { "ffmpeg" } else { "ffprobe" };
    let (Some(ffmpeg), Some(ffprobe)) = (ffmpeg_bin, probe_bin) else {
        return Ok(FfmpegComposeResult {
            ok: false,
            output_path: None,
            duration_sec: None,
            width: None,
            height: None,
            fps: None,
            has_audio: None,
            probe: Some(FfmpegProbeResult { available: false, error: Some(format!("{missing} is not installed.")), ..Default::default() }),
            degraded: true,
            retained_assets: vec![output_path],
            message: Some(format!("{missing} unavailable; original assets and delivery manifest retained.")),
        });
    };
    let size = format!("{}x{}", input.width, input.height);
    let duration = format!("{}", input.duration_sec);
    let fps = format!("{}", input.fps);
    let mut cmd = Command::new(ffmpeg);
    cmd.args(["-n", "-nostdin", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i"]);
    cmd.arg(format!("color=c={color}:s={size}:r={fps}:d={duration}"));
    if input.with_audio {
        cmd.args(["-f", "lavfi", "-i"]);
        cmd.arg(format!("sine=frequency=440:duration={duration}"));
    }
    cmd.args(["-c:v", "libx264", "-pix_fmt", "yuv420p"]);
    if input.with_audio {
        cmd.args(["-c:a", "aac", "-shortest"]);
    }
    cmd.arg(&output_path);
    match cmd.output() {
        Ok(out) if out.status.success() => {
            let path = authorize_media_probe_path(&output_path, sandbox_dir, auth)?;
            let probe = run_probe(&path, &ffprobe)?;
            let verified = probe.available && probe.width == Some(input.width) && probe.height == Some(input.height)
                && probe.has_audio == Some(input.with_audio)
                && probe.fps.is_some_and(|fps| (fps - input.fps).abs() < 0.1)
                && probe.duration_sec.is_some_and(|d| (d - input.duration_sec).abs() <= 1.0 / input.fps + 0.05);
            Ok(FfmpegComposeResult {
                ok: verified,
                output_path: verified.then(|| output_path.clone()),
                duration_sec: probe.duration_sec,
                width: probe.width,
                height: probe.height,
                fps: probe.fps,
                has_audio: probe.has_audio,
                probe: Some(probe),
                degraded: !verified,
                retained_assets: if verified { Vec::new() } else { vec![output_path] },
                message: (!verified).then(|| "Preview verification failed; original assets retained.".into()),
            })
        }
        Ok(_) => Ok(FfmpegComposeResult {
            ok: false,
            output_path: None,
            duration_sec: None,
            width: None,
            height: None,
            fps: None,
            has_audio: None,
            probe: None,
            degraded: true,
            retained_assets: vec![output_path],
            message: Some("Preview creation failed. Check the output name and media settings.".into()),
        }),
        Err(err) => Ok(FfmpegComposeResult {
            ok: false,
            output_path: None,
            duration_sec: None,
            width: None,
            height: None,
            fps: None,
            has_audio: None,
            probe: None,
            degraded: true,
            retained_assets: vec![output_path],
            message: Some(format!("Failed to run ffmpeg: {err}")),
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_input(key: &str) -> TaskSubmitInput {
        TaskSubmitInput {
            project_id: "proj-1".into(),
            shot_id: "shot-1".into(),
            idempotency_key: key.into(),
            target_model: "kling".into(),
            prompt: "一位青年在雨夜撑伞".into(),
            negative: None,
            params: serde_json::json!({ "aspect_ratio": "16:9" }),
            generation_record_id: None,
            batch_id: None,
            budget_amount: Some(5.0),
            currency: Some("CNY".into()),
            allow_paid: false,
            allow_network: false,
        }
    }

    #[test]
    fn validates_paths_and_rejects_traversal_and_shell_metacharacters() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        assert!(validate_local_media_path(&root.join("preview.mp4").to_string_lossy()).is_ok());
        // Preserve the raw parent component even when the Windows root has a
        // verbatim prefix. Joining a PathBuf can normalize it before validation.
        let sep = std::path::MAIN_SEPARATOR;
        let traversal = format!("{}{sep}..{sep}other.mp4", root.display());
        assert!(validate_local_media_path(&traversal).is_err());
        for name in ["a;rm.mp4", "a b.mp4", "a\0.mp4"] {
            assert!(validate_local_media_path(&root.join(name).to_string_lossy()).is_err());
        }
        for bad in ["", "relative.mp4", r"\\server\share\preview.mp4", r"\\.\PIPE\preview.mp4"] {
            assert!(validate_local_media_path(bad).is_err(), "expected reject: {bad}");
        }
    }

    #[test]
    fn media_ipc_rejects_outside_sandbox_non_media_extension_and_symlinks() {
        let sandbox_parent = tempfile::tempdir().unwrap();
        let sandbox_dir = sandbox_parent.path().join("sandbox");
        fs::create_dir(&sandbox_dir).unwrap();
        let sandbox_canonical = sandbox_dir.canonicalize().unwrap();

        let outside_dir = tempfile::tempdir().unwrap();
        let outside_bashrc_like = outside_dir.path().join("preview.mp4");
        fs::write(&outside_bashrc_like, b"sentinel-do-not-overwrite").unwrap();

        // 1. Outside sandbox and not authorized -> rejected
        let err = authorize_media_output_path(&outside_bashrc_like.to_string_lossy(), &sandbox_dir, None).unwrap_err();
        assert_eq!(err.code, "unauthorized_media_path");

        // Non-media extension (.bashrc / .zsx.json / .txt) even inside sandbox -> rejected
        let bad_ext = sandbox_canonical.join("evil.txt");
        assert_eq!(authorize_media_output_path(bad_ext.to_string_lossy().as_ref(), &sandbox_canonical, None).unwrap_err().code, "invalid_media_extension");
        let home_rc = sandbox_canonical.join("config.zsx.json");
        assert_eq!(authorize_media_output_path(home_rc.to_string_lossy().as_ref(), &sandbox_canonical, None).unwrap_err().code, "invalid_media_extension");

        // Valid inside sandbox -> accepted
        let good = sandbox_canonical.join("preview.mp4");
        assert!(authorize_media_output_path(good.to_string_lossy().as_ref(), &sandbox_canonical, None).is_ok());

        // 2. Symlink parent directory escaping sandbox -> rejected
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            let link_dir = tempfile::tempdir().unwrap();
            let link_path = link_dir.path().join("escape");
            symlink(&sandbox_canonical, &link_path).unwrap();
            let target_via_link = link_path.join("escape.mp4");
            // lexical parent is link_path (symlink) -> rejected by canonicalize_dir_checked
            assert!(authorize_media_output_path(target_via_link.to_string_lossy().as_ref(), &sandbox_canonical, None).is_err());

            // Symlink file target inside sandbox pointing to outside file -> rejected
            let outside_secret = outside_dir.path().join("secret.mp4");
            fs::write(&outside_secret, b"original-secret").unwrap();
            let link_file = sandbox_canonical.join("link.mp4");
            symlink(&outside_secret, &link_file).unwrap();
            assert_eq!(authorize_media_output_path(link_file.to_string_lossy().as_ref(), &sandbox_canonical, None).unwrap_err().code, "symlink_forbidden");
            assert_eq!(fs::read(&outside_secret).unwrap(), b"original-secret");

            // Probe rejects symlink files and unauthorized paths outside sandbox
            assert_eq!(authorize_media_probe_path(link_file.to_string_lossy().as_ref(), &sandbox_canonical, None).unwrap_err().code, "symlink_forbidden");
            assert_eq!(authorize_media_probe_path(outside_bashrc_like.to_string_lossy().as_ref(), &sandbox_canonical, None).unwrap_err().code, "unauthorized_media_path");

            // Full IPC-layer compose with outside path MUST fail before touching ffmpeg
            let compose_res = ffmpeg_preview_compose_with(
                &FfmpegComposeInput {
                    output_path: outside_bashrc_like.to_string_lossy().into_owned(),
                    duration_sec: 1.0,
                    width: 320,
                    height: 180,
                    fps: 24.0,
                    with_audio: false,
                    color: None,
                },
                &sandbox_canonical,
                None,
                Some("/usr/bin/ffmpeg".into()),
                None,
            );
            assert_eq!(compose_res.unwrap_err().code, "unauthorized_media_path");
            assert_eq!(fs::read(&outside_bashrc_like).unwrap(), b"sentinel-do-not-overwrite");

            // Picker-authorized exact file outside sandbox IS allowed
            let auth_state = AuthorizedPathsState::default();
            let canon_outside = outside_bashrc_like.canonicalize().unwrap();
            auth_state.authorize_media_path_for_record(&canon_outside).unwrap();
            assert!(authorize_media_output_path(outside_bashrc_like.to_string_lossy().as_ref(), &sandbox_canonical, Some(&auth_state)).is_ok());
        }
    }

    #[test]
    fn sandbox_is_private_per_instance_and_removed_on_drop() {
        let first = PreviewSandbox::default();
        let path = first.path().unwrap();
        assert_eq!(first.path().unwrap(), path);
        assert_ne!(PreviewSandbox::default().path().unwrap(), path);
        drop(first);
        assert!(!path.exists());
    }

    #[test]
    fn media_permission_is_exact_and_an_existing_output_is_preserved() {
        let sandbox = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let auth = AuthorizedPathsState::default();
        let media = outside.path().join("approved.mp4");
        let sibling = outside.path().join("other.mp4");
        fs::write(&media, b"original").unwrap();
        fs::write(&sibling, b"another").unwrap();
        auth.authorize_media_path_for_record(&media.canonicalize().unwrap()).unwrap();
        assert!(authorize_media_probe_path(&media.to_string_lossy(), sandbox.path(), Some(&auth)).is_ok());
        assert_eq!(authorize_media_probe_path(&sibling.to_string_lossy(), sandbox.path(), Some(&auth)).unwrap_err().code, "unauthorized_media_path");
        let input = FfmpegComposeInput {
            output_path: media.to_string_lossy().into_owned(), duration_sec: 0.25,
            width: 32, height: 32, fps: 24.0, with_audio: false, color: None,
        };
        let res = ffmpeg_preview_compose_with(&input, sandbox.path(), Some(&auth), resolve_tool("ffmpeg"), None).unwrap();
        assert!(!res.ok);
        assert_eq!(fs::read(&media).unwrap(), b"original");
        let preview = FfmpegComposeInput { output_path: "clip.mp4".into(), ..input };
        let failed = ffmpeg_preview_compose_with(&preview, sandbox.path(), None, resolve_tool("ffmpeg"), Some("/nonexistent/ffprobe")).unwrap();
        assert!(failed.degraded && !failed.ok && failed.output_path.is_none());
    }

    #[test]
    fn resolve_tool_ffprobe_uses_sibling_or_explicit_env_not_concat() {
        let dir = tempfile::tempdir().unwrap();
        let ffmpeg_bin = dir.path().join("ffmpeg");
        let ffprobe_bin = dir.path().join("ffprobe");
        fs::write(&ffmpeg_bin, b"#!/bin/sh").unwrap();
        fs::write(&ffprobe_bin, b"#!/bin/sh").unwrap();
        let resolved_probe = configured_tool("ffprobe", ffmpeg_bin.to_str(), None);
        let resolved_ffmpeg = configured_tool("ffmpeg", ffmpeg_bin.to_str(), None);
        let explicit_probe = configured_tool("ffprobe", None, ffprobe_bin.to_str());
        assert_eq!(resolved_ffmpeg.as_deref(), Some(ffmpeg_bin.to_string_lossy().as_ref()));
        assert_eq!(resolved_probe.as_deref(), Some(ffprobe_bin.to_string_lossy().as_ref()));
        assert_eq!(explicit_probe.as_deref(), Some(ffprobe_bin.to_string_lossy().as_ref()));
    }

    #[test]
    fn rejects_paid_network_empty_prompt_and_bad_idempotency_keys() {
        let mgr = TaskQueueManager::new();
        let mut paid = sample_input("k1");
        paid.allow_paid = true;
        assert_eq!(mgr.submit(&paid).unwrap_err().code, "paid_dispatch_disabled");
        let mut net = sample_input("k2");
        net.allow_network = true;
        assert_eq!(mgr.submit(&net).unwrap_err().code, "paid_dispatch_disabled");
        let mut empty = sample_input("k3");
        empty.prompt = "   ".into();
        assert_eq!(mgr.submit(&empty).unwrap_err().code, "dispatch_blocked");
        let bad_key = sample_input("bad key; drop table");
        assert_eq!(mgr.submit(&bad_key).unwrap_err().code, "invalid_idempotency_key");
    }

    #[test]
    fn records_acceptance_and_caps_concurrency_at_two() {
        let mgr = TaskQueueManager::new();
        let r1 = mgr.submit(&sample_input("k1")).unwrap();
        let r2 = mgr.submit(&sample_input("k2")).unwrap();
        let r3 = mgr.submit(&sample_input("k3")).unwrap();
        assert_eq!(r1.task.status, TaskStatus::Accepted);
        assert_eq!(r2.task.status, TaskStatus::Accepted);
        assert_eq!(r3.task.status, TaskStatus::SubmitUnknown);
        assert_eq!(r3.accepted_submissions, 2);
        assert_eq!(r3.concurrency, 2);
        assert_eq!(mgr.peak_concurrency(), MAX_CONCURRENCY);
    }

    #[test]
    fn duplicate_idempotency_key_does_not_resubmit_or_charge_twice() {
        let mgr = TaskQueueManager::new();
        let first = mgr.submit(&sample_input("idem-dup")).unwrap();
        let second = mgr.submit(&sample_input("idem-dup")).unwrap();
        assert_eq!(first.accepted_submissions, 1);
        assert_eq!(second.accepted_submissions, 1);
        assert_eq!(second.task.id, first.task.id);
        assert_eq!(second.task.billing.charged_count, 1);
    }

    #[test]
    fn cancel_reports_pending_then_confirms_and_query_resolves_without_charge() {
        let mgr = TaskQueueManager::new();
        let submitted = mgr.submit(&sample_input("k-cancel")).unwrap();
        let cancelled = mgr.cancel(&submitted.task.id).unwrap();
        assert_eq!(cancelled.status, "cancel_pending");
        let queried = mgr.query(&submitted.task.id).unwrap();
        assert_eq!(queried.task.status, TaskStatus::CancelPending);
        assert_eq!(queried.accepted_submissions, 1);
        let resumed = mgr.resume().unwrap();
        assert_eq!(resumed.charged_during_resume, 0);
    }

    #[test]
    fn restart_resume_queries_saved_remote_id_without_double_charge() {
        let mgr = TaskQueueManager::new();
        let a = mgr.submit(&sample_input("k-a")).unwrap();
        let b = mgr.submit(&sample_input("k-b")).unwrap();
        mgr.advance(&a.task.id, 60.0).unwrap();
        mgr.advance(&b.task.id, 100.0).unwrap();
        // Simulate an app restart: a fresh manager restored from the saved snapshot.
        let restarted = TaskQueueManager::new();
        restarted.restore_persisted_tasks(mgr.snapshot_tasks()).unwrap();
        let resumed = restarted.resume().unwrap();
        assert_eq!(resumed.resumed.len(), 2);
        assert_eq!(resumed.charged_during_resume, 0);
        let qa = restarted.query(&a.task.id).unwrap();
        assert_eq!(qa.task.status, TaskStatus::Running);
        assert_eq!(qa.task.remote_progress, 60.0);
        let qb = restarted.query(&b.task.id).unwrap();
        assert_eq!(qb.task.status, TaskStatus::ResultReady);
        assert_eq!(qa.accepted_submissions, 2);
        assert_eq!(qa.task.billing.charged_count, 1);
    }

    #[test]
    fn resume_keeps_local_download_failure_when_remote_result_is_ready() {
        let mgr = TaskQueueManager::new();
        let id = mgr.submit(&sample_input("download-retry")).unwrap().task.id;
        mgr.advance(&id, 100.0).unwrap();
        mgr.lock().unwrap().persisted_tasks[0].status = TaskStatus::DownloadFailed;
        assert_eq!(mgr.resume().unwrap().charged_during_resume, 0);
        assert_eq!(mgr.snapshot_tasks()[0].status, TaskStatus::DownloadFailed);
    }

    #[test]
    fn scrub_sensitive_text_strips_signed_urls_and_keeps_plain_urls() {
        let scrubbed = scrub_sensitive_text("see https://cdn.example.com/a.mp4?X-Amz-Signature=SECRET&X-Amz-Expires=10 and https://example.com/ok.mp4");
        assert!(scrubbed.contains("[stripped:sensitive-url]"));
        assert!(!scrubbed.contains("SECRET"));
        assert!(scrubbed.contains("https://example.com/ok.mp4"));
    }

    #[test]
    fn parses_ffprobe_json_and_handles_missing_binary_gracefully() {
        let raw = r#"{"streams":[{"codec_type":"video","codec_name":"h264","width":640,"height":360,"avg_frame_rate":"24/1"},{"codec_type":"audio","codec_name":"aac","channels":1}],"format":{"duration":"4.000000","format_name":"mov,mp4,m4a,3gp,3g2,mj2"}}"#;
        let parsed = parse_ffprobe_json(raw);
        assert!(parsed.available);
        assert_eq!(parsed.width, Some(640));
        assert_eq!(parsed.height, Some(360));
        assert_eq!(parsed.fps, Some(24.0));
        assert_eq!(parsed.has_audio, Some(true));
        assert_eq!(parsed.audio_channels, Some(1));
        assert_eq!(parsed.duration_sec, Some(4.0));
        // A nonexistent file must report unavailable gracefully, never panic.
        let sandbox = tempfile::tempdir().unwrap();
        let missing_err = ffmpeg_probe_with(&sandbox.path().join("missing.mp4").to_string_lossy(), sandbox.path(), None).unwrap_err();
        assert_eq!(missing_err.code, "file_not_found");
    }

    #[test]
    fn validates_color_and_compose_bounds() {
        assert!(validate_color(Some("0x1e293b")).is_ok());
        assert!(validate_color(Some("black")).is_ok());
        assert!(validate_color(Some("0xGGGGGG")).is_err());
        assert!(validate_color(Some("red; rm -rf /")).is_err());
        let sandbox = tempfile::tempdir().unwrap();
        let bad = FfmpegComposeInput {
            output_path: sandbox.path().join("zsx-preview.mp4").to_string_lossy().into_owned(),
            duration_sec: 0.0,
            width: 640,
            height: 360,
            fps: 24.0,
            with_audio: true,
            color: None,
        };
        assert_eq!(ffmpeg_preview_compose_with(&bad, sandbox.path(), None, resolve_tool("ffmpeg"), None).unwrap_err().code, "invalid_duration");
    }

    #[test]
    fn ffmpeg_preview_compose_when_available_produces_probeable_video() {
        if resolve_tool("ffmpeg").is_none() || resolve_tool("ffprobe").is_none() {
            // Graceful-degradation path when binaries are absent.
            let dir = tempfile::tempdir().unwrap();
            let out = dir.path().join("preview.mp4");
            let res = ffmpeg_preview_compose_with(&FfmpegComposeInput {
                output_path: out.to_string_lossy().into_owned(),
                duration_sec: 1.0,
                width: 320,
                height: 180,
                fps: 24.0,
                with_audio: true,
                color: Some("0x1e293b".into()),
            }, dir.path(), None, resolve_tool("ffmpeg"), None)
            .unwrap();
            assert!(!res.ok);
            assert!(res.degraded);
            assert!(res.retained_assets.iter().any(|p| p.ends_with("preview.mp4")));
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let out = dir.path().join("preview.mp4");
        let res = ffmpeg_preview_compose_with(&FfmpegComposeInput {
            output_path: out.to_string_lossy().into_owned(),
            duration_sec: 1.0,
            width: 320,
            height: 180,
            fps: 24.0,
            with_audio: true,
            color: Some("0x1e293b".into()),
        }, dir.path(), None, resolve_tool("ffmpeg"), None)
        .unwrap();
        assert!(res.ok, "compose failed: {:?}", res.message);
        let probe = res.probe.expect("probe present");
        assert!(probe.available);
        assert_eq!(probe.width, Some(320));
        assert_eq!(probe.height, Some(180));
        assert!((probe.fps.unwrap_or(0.0) - 24.0).abs() < 0.1);
        assert_eq!(probe.has_audio, Some(true));
        assert!((probe.duration_sec.unwrap_or(0.0) - 1.0).abs() < 0.25);
    }

    #[test]
    fn missing_ffmpeg_degrades_and_retains_original_assets() {
        let dir = tempfile::tempdir().unwrap();
        let out = dir.path().join("retained_preview.mp4");
        let res = ffmpeg_preview_compose_with(
            &FfmpegComposeInput {
                output_path: out.to_string_lossy().into_owned(),
                duration_sec: 2.0,
                width: 640,
                height: 360,
                fps: 24.0,
                with_audio: true,
                color: Some("0x1e293b".into()),
            },
            dir.path(),
            None,
            None,
            None,
        )
        .unwrap();
        assert!(!res.ok);
        assert!(res.degraded);
        assert!(!out.exists(), "must not fabricate a composed file when ffmpeg is missing");
        let canonical = dir.path().canonicalize().unwrap().join("retained_preview.mp4");
        assert_eq!(res.retained_assets, vec![canonical.to_string_lossy().into_owned()]);
        assert!(res.message.as_deref().unwrap_or("").contains("retained"));
        let probe_err = ffmpeg_probe_with(out.to_string_lossy().as_ref(), dir.path(), None).unwrap_err();
        assert_eq!(probe_err.code, "file_not_found");
    }

    #[test]
    fn concurrency_full_submit_unknown_dedupes_by_idempotency_key() {
        let mgr = TaskQueueManager::new();
        let _a = mgr.submit(&sample_input("ca")).unwrap();
        let _b = mgr.submit(&sample_input("cb")).unwrap();
        // Queue is full (2 active); submit k-overflow -> SubmitUnknown
        let r1 = mgr.submit(&sample_input("k-overflow")).unwrap();
        let r2 = mgr.submit(&sample_input("k-overflow")).unwrap();
        let r3 = mgr.submit(&sample_input("k-overflow")).unwrap();
        assert_eq!(r1.task.status, TaskStatus::SubmitUnknown);
        assert_eq!(r2.task.id, r1.task.id);
        assert_eq!(r3.task.id, r1.task.id);
        assert_eq!(r1.accepted_submissions, 2);
        assert_eq!(r3.accepted_submissions, 2);
        let snap = mgr.snapshot_tasks();
        assert_eq!(snap.len(), 3, "persisted_tasks must not accumulate duplicate SubmitUnknown records");
        assert_eq!(snap.iter().filter(|t| t.id == r1.task.id).count(), 1);
    }

    #[test]
    fn restore_persisted_tasks_rebuilds_idempotency_index_for_submit_unknown() {
        let original = TaskQueueManager::new();
        let _a = original.submit(&sample_input("ia")).unwrap();
        let _b = original.submit(&sample_input("ib")).unwrap();
        let unknown = original.submit(&sample_input("i-overflow")).unwrap();
        assert_eq!(unknown.task.status, TaskStatus::SubmitUnknown);

        // Server already accepted that idempotency key once (hidden from client during submit timeout):
        let server_side = TaskQueueManager::new();
        let mut accepted_remote = server_side.submit(&sample_input("i-overflow")).unwrap();
        accepted_remote.task.remote_task_id = Some("mock-remote-3".into());

        // Simulate restart: new manager restores persisted tasks and receives server's remote index,
        // or queries by idempotency key against the restored remote table.
        let restarted = TaskQueueManager::new();
        restarted.restore_persisted_tasks(original.snapshot_tasks()).unwrap();
        // Inject the server's remote acceptance that happened during the lost response:
        {
            let mut inner = restarted.lock().unwrap();
            let idx = inner.service.tasks.len();
            let mut remote_copy = accepted_remote.task.clone();
            remote_copy.status = TaskStatus::Accepted;
            inner.service.tasks.push(remote_copy);
            inner.service.idempotency_index.insert("i-overflow".to_string(), idx);
            inner.service.accepted_submissions = 3;
        }
        assert_eq!(restarted.resume().unwrap().charged_during_resume, 0);
        // Query the previously SubmitUnknown task: it must find the remote task via rebuilt key lookup
        // and update persisted_tasks (not append a duplicate).
        let queried = restarted.query(&unknown.task.id).unwrap();
        assert_eq!(queried.task.status, TaskStatus::Accepted);
        assert_eq!(queried.task.remote_task_id, accepted_remote.task.remote_task_id);
        assert_eq!(queried.task.billing.charged_count, 1);
        assert_eq!(restarted.snapshot_tasks().len(), 3);

        // Also verify pure restore without server injection maps idempotency keys of restored remote tasks:
        let pure_restart = TaskQueueManager::new();
        pure_restart.restore_persisted_tasks(original.snapshot_tasks()).unwrap();
        {
            // Move one known task into SubmitUnknown with a cleared remote_task_id to force key-based lookup
            let mut inner = pure_restart.lock().unwrap();
            inner.persisted_tasks[0].status = TaskStatus::SubmitUnknown;
            inner.persisted_tasks[0].remote_task_id = None;
        }
        let by_key = pure_restart.query(&original.snapshot_tasks()[0].id).unwrap();
        assert_eq!(by_key.task.status, TaskStatus::Accepted, "must resolve via rebuilt idempotency_index");
        assert!(by_key.task.remote_task_id.is_some());
    }

    #[test]
    fn cancel_enforces_state_machine_and_rejects_terminal_and_result_ready() {
        let mgr = TaskQueueManager::new();
        // ResultReady -> cancel rejected
        let t_ready = mgr.submit(&sample_input("r-ready")).unwrap();
        mgr.advance(&t_ready.task.id, 100.0).unwrap();
        let err = mgr.cancel(&t_ready.task.id).unwrap_err();
        assert_eq!(err.code, "invalid_transition");

        // Failed / Expired / Archived / Canceled -> cancel rejected
        for status in [TaskStatus::Archived, TaskStatus::Failed, TaskStatus::Expired, TaskStatus::Canceled] {
            let mgr2 = TaskQueueManager::new();
            let t = mgr2.submit(&sample_input("t-status")).unwrap();
            {
                let mut inner = mgr2.lock().unwrap();
                inner.persisted_tasks[0].status = status.clone();
            }
            let err2 = mgr2.cancel(&t.task.id).unwrap_err();
            assert_eq!(err2.code, "invalid_transition", "status {:?} must reject cancel", status);
        }

        // Running -> cancel_pending allowed, repeated cancel idempotent
        let mgr3 = TaskQueueManager::new();
        let t_run = mgr3.submit(&sample_input("t-run")).unwrap();
        mgr3.advance(&t_run.task.id, 50.0).unwrap();
        assert_eq!(mgr3.query(&t_run.task.id).unwrap().task.status, TaskStatus::Running);
        assert_eq!(mgr3.cancel(&t_run.task.id).unwrap().status, "cancel_pending");
        assert_eq!(mgr3.cancel(&t_run.task.id).unwrap().status, "cancel_pending");
    }
}
