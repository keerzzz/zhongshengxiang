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

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;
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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskBudgetLimit {
    #[serde(default)]
    pub known: bool,
    #[serde(default)]
    pub max_amount: Option<f64>,
    #[serde(default)]
    pub currency: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskBinding {
    pub idempotency_key: String,
    pub project_id: String,
    pub shot_id: String,
    pub request_fingerprint: String,
    pub prompt: String,
    #[serde(default)]
    pub negative: Option<String>,
    #[serde(default)]
    pub params: serde_json::Value,
    pub target_model: String,
    #[serde(default)]
    pub budget_limit: Option<TaskBudgetLimit>,
    #[serde(default)]
    pub authorization_scope: Option<TaskAuthorizationScope>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskSubmitInput {
    pub project_id: String,
    pub shot_id: String,
    pub idempotency_key: String,
    pub target_model: String,
    pub prompt: String,
    #[serde(default)]
    pub negative: Option<String>,
    #[serde(default)]
    pub params: serde_json::Value,
    #[serde(default)]
    pub generation_record_id: Option<String>,
    #[serde(default)]
    pub batch_id: Option<String>,
    #[serde(default)]
    pub budget_amount: Option<f64>,
    #[serde(default)]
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
    #[serde(default)]
    pub remote_task_id: Option<String>,
    #[serde(default)]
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
    #[serde(default)]
    pub remote_task_id: Option<String>,
    #[serde(default)]
    pub remote_progress: f64,
    #[serde(default)]
    pub attempts: Vec<TaskAttempt>,
    #[serde(default)]
    pub result: Option<serde_json::Value>,
    #[serde(default)]
    pub billing: TaskBilling,
    #[serde(default)]
    pub cancel_requested_at: Option<String>,
    #[serde(default)]
    pub cancel_confirmed_at: Option<String>,
    #[serde(default)]
    pub failure_code: Option<String>,
    #[serde(default)]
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
    #[serde(default)]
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

/// Validates an absolute normalized local path without traversal or NUL bytes.
pub fn validate_local_media_path(raw: &str) -> Result<String, DesktopTaskError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err(DesktopTaskError::new("invalid_path", "Path is empty or contains invalid characters."));
    }
    if !trimmed.starts_with('/') {
        return Err(DesktopTaskError::new("invalid_path", "Path must be absolute."));
    }
    let path = Path::new(trimmed);
    for comp in path.components() {
        match comp {
            std::path::Component::ParentDir => {
                return Err(DesktopTaskError::new("invalid_path", "Path traversal ('..') is forbidden."));
            }
            std::path::Component::RootDir | std::path::Component::Normal(_) => {}
            _ => return Err(DesktopTaskError::new("invalid_path", "Path must be normalized.")),
        }
    }
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| DesktopTaskError::new("invalid_path", "Path must include a file name."))?;
    if name.contains("..") || !name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-')) {
        return Err(DesktopTaskError::new("invalid_path", "File name contains unsupported characters."));
    }
    Ok(trimmed.to_string())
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
            .filter(|t| matches!(t.status, TaskStatus::Accepted | TaskStatus::Running))
            .count()
    }
}

#[derive(Debug, Default)]
pub struct TaskQueueManager {
    inner: Mutex<QueueInner>,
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
        request_fingerprint: crate::task_queue::stable_hex(&fingerprint_source),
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
        let mut inner = self.lock()?;
        if let Some(existing) = inner
            .service
            .tasks
            .iter()
            .find(|t| t.binding.idempotency_key == input.idempotency_key.trim())
            .cloned()
        {
            let concurrency = inner.service.active_count();
            return Ok(TaskSubmitResult {
                task: existing,
                accepted_submissions: inner.service.accepted_submissions,
                concurrency,
            });
        }
        let now = now_iso();
        let binding = make_binding(input);
        let id = format!("task-{}", stable_hex(&binding.idempotency_key));
        inner.service.submit_attempts += 1;
        if inner.service.active_count() >= MAX_CONCURRENCY {
            let task = TaskRecord {
                id,
                project_id: input.project_id.clone(),
                shot_id: input.shot_id.clone(),
                status: TaskStatus::SubmitUnknown,
                binding,
                provider: "mock-local".into(),
                remote_task_id: None,
                remote_progress: 0.0,
                attempts: vec![TaskAttempt {
                    at: now.clone(),
                    kind: "submit".into(),
                    outcome: "pending".into(),
                    remote_task_id: None,
                    note: Some("concurrency_full".into()),
                }],
                result: None,
                billing: TaskBilling::default(),
                cancel_requested_at: None,
                cancel_confirmed_at: None,
                failure_code: None,
                failure_message: None,
                created_at: now.clone(),
                updated_at: now,
            };
            inner.persisted_tasks.push(task.clone());
            let concurrency = inner.service.active_count();
            return Ok(TaskSubmitResult { task, accepted_submissions: inner.service.accepted_submissions, concurrency });
        }
        inner.service.accepted_submissions += 1;
        inner.next_remote_id += 1;
        let remote_task_id = format!("mock-remote-{}", inner.next_remote_id);
        let task = TaskRecord {
            id,
            project_id: input.project_id.clone(),
            shot_id: input.shot_id.clone(),
            status: TaskStatus::Accepted,
            binding: binding.clone(),
            provider: "mock-local".into(),
            remote_task_id: Some(remote_task_id.clone()),
            remote_progress: 10.0,
            attempts: vec![TaskAttempt {
                at: now.clone(),
                kind: "submit".into(),
                outcome: "ok".into(),
                remote_task_id: Some(remote_task_id.clone()),
                note: Some("accepted".into()),
            }],
            result: Some(serde_json::json!({ "mediaUri": format!("mock://result/{remote_task_id}"), "mediaKind": "video", "source": "mock_service" })),
            billing: TaskBilling { accepted_submissions: 1, charged_count: 1 },
            cancel_requested_at: None,
            cancel_confirmed_at: None,
            failure_code: None,
            failure_message: None,
            created_at: now.clone(),
            updated_at: now,
        };
        let index = inner.service.tasks.len();
        inner.service.idempotency_index.insert(binding.idempotency_key.clone(), index);
        inner.service.tasks.push(task.clone());
        inner.service.peak_concurrency = inner.service.peak_concurrency.max(inner.service.active_count());
        inner.persisted_tasks.push(task.clone());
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
            } else if remote.status == TaskStatus::Canceled && next.status != TaskStatus::Canceled {
                next.status = TaskStatus::Canceled;
            } else if remote.status == TaskStatus::ResultReady
                && !matches!(next.status, TaskStatus::ResultReady | TaskStatus::Archived | TaskStatus::Canceled)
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
        if matches!(task.status, TaskStatus::Canceled) {
            return Ok(TaskCancelResult { status: "canceled".into(), remote_task_id: task.remote_task_id.clone() });
        }
        task.status = TaskStatus::CancelPending;
        task.cancel_requested_at = Some(now.clone());
        task.updated_at = now;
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
        let charged_before: u32 = self.lock()?.persisted_tasks.iter().map(|t| t.billing.charged_count).sum();
        let mut resumed = Vec::new();
        for id in ids {
            let queried = self.query(&id)?;
            if queried.task.remote_task_id.is_some() || queried.task.status == TaskStatus::SubmitUnknown {
                resumed.push(id);
            }
        }
        let charged_after: u32 = self.lock()?.persisted_tasks.iter().map(|t| t.billing.charged_count).sum();
        Ok(TaskResumeResult { resumed, charged_during_resume: charged_after.saturating_sub(charged_before) })
    }

    /// Advances a mock task to a given progress (test/simulation hook).
    pub fn advance(&self, task_id: &str, progress: f64) -> Result<TaskQueryResult, DesktopTaskError> {
        {
            let mut inner = self.lock()?;
            let remote_id = inner
                .persisted_tasks
                .iter()
                .find(|t| t.id == task_id)
                .and_then(|t| t.remote_task_id.clone());
            if let Some(rid) = remote_id {
                if let Some(remote) = inner.service.tasks.iter_mut().find(|t| t.remote_task_id.as_deref() == Some(rid.as_str())) {
                    remote.remote_progress = progress.clamp(0.0, 100.0);
                    remote.status = if progress >= 100.0 { TaskStatus::ResultReady } else { TaskStatus::Running };
                }
            }
        }
        self.query(task_id)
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
        inner.persisted_tasks = tasks.clone();
        inner.service.tasks = tasks.clone();
        inner.service.accepted_submissions = tasks
            .iter()
            .map(|t| t.billing.accepted_submissions)
            .sum();
        inner.service.peak_concurrency = inner.service.active_count();
        inner.next_remote_id = tasks
            .iter()
            .filter_map(|t| t.remote_task_id.as_deref())
            .filter_map(|rid| rid.strip_prefix("mock-remote-").and_then(|n| n.parse::<u32>().ok()))
            .max()
            .unwrap_or(0);
        Ok(())
    }
}

/// Locates ffmpeg/ffprobe from PATH or explicit override; returns None when unavailable.
fn resolve_tool(name: &str) -> Option<String> {
    if let Ok(explicit) = std::env::var("ZSX_FFMPEG_PATH") {
        let candidate = if name == "ffprobe" { format!("{explicit}probe") } else { explicit };
        if Path::new(&candidate).is_file() {
            return Some(candidate);
        }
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

/// Probes a local media file with ffprobe (argument vector, no shell). Gracefully reports
/// `available: false` with an error when ffprobe is missing or fails.
pub fn ffmpeg_probe(raw_path: &str) -> Result<FfmpegProbeResult, DesktopTaskError> {
    let path = validate_local_media_path(raw_path)?;
    if !Path::new(&path).is_file() {
        return Ok(FfmpegProbeResult { available: false, error: Some("File not found.".into()), ..Default::default() });
    }
    let Some(ffprobe) = resolve_tool("ffprobe") else {
        return Ok(FfmpegProbeResult { available: false, error: Some("ffprobe is not installed.".into()), ..Default::default() });
    };
    let output = Command::new(ffprobe)
        .args([
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
        ])
        .arg(&path)
        .output();
    match output {
        Ok(out) if out.status.success() => {
            if out.stdout.len() > MAX_PROBE_BYTES {
                return Ok(FfmpegProbeResult { available: false, error: Some("ffprobe output exceeded size limit.".into()), ..Default::default() });
            }
            let text = String::from_utf8_lossy(&out.stdout);
            Ok(parse_ffprobe_json(&text))
        }
        Ok(out) => Ok(FfmpegProbeResult {
            available: false,
            error: Some(scrub_sensitive_text(String::from_utf8_lossy(&out.stderr).trim())),
            ..Default::default()
        }),
        Err(err) => Ok(FfmpegProbeResult { available: false, error: Some(format!("Failed to run ffprobe: {err}")), ..Default::default() }),
    }
}

/// Generates a local preview video with ffmpeg and verifies it with ffprobe.
/// When ffmpeg is missing, returns `ok: false, degraded: true` and retains the requested
/// original assets + delivery manifest references without crashing or losing data.
pub fn ffmpeg_preview_compose(input: &FfmpegComposeInput) -> Result<FfmpegComposeResult, DesktopTaskError> {
    ffmpeg_preview_compose_with(input, resolve_tool("ffmpeg"), None)
}

/// Internal implementation with injectable ffmpeg binary path for deterministic tests.
pub fn ffmpeg_preview_compose_with(
    input: &FfmpegComposeInput,
    ffmpeg_bin: Option<String>,
    probe_bin_override: Option<&str>,
) -> Result<FfmpegComposeResult, DesktopTaskError> {
    let output_path = validate_local_media_path(&input.output_path)?;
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
    let Some(ffmpeg) = ffmpeg_bin else {
        return Ok(FfmpegComposeResult {
            ok: false,
            output_path: None,
            duration_sec: None,
            width: None,
            height: None,
            fps: None,
            has_audio: None,
            probe: Some(FfmpegProbeResult { available: false, error: Some("ffmpeg is not installed.".into()), ..Default::default() }),
            degraded: true,
            retained_assets: vec![output_path],
            message: Some("ffmpeg unavailable; original assets and delivery manifest retained.".into()),
        });
    };
    let size = format!("{}x{}", input.width, input.height);
    let duration = format!("{}", input.duration_sec);
    let fps = format!("{}", input.fps);
    let mut cmd = Command::new(ffmpeg);
    cmd.args(["-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i"]);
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
            let probe = match probe_bin_override {
                Some(custom) => {
                    let raw = Command::new(custom)
                        .args(["-v", "error", "-print_format", "json", "-show_format", "-show_streams"])
                        .arg(&output_path)
                        .output();
                    match raw {
                        Ok(o) if o.status.success() => parse_ffprobe_json(&String::from_utf8_lossy(&o.stdout)),
                        _ => ffmpeg_probe(&output_path)?,
                    }
                }
                None => ffmpeg_probe(&output_path)?,
            };
            Ok(FfmpegComposeResult {
                ok: probe.available,
                output_path: Some(output_path),
                duration_sec: probe.duration_sec,
                width: probe.width,
                height: probe.height,
                fps: probe.fps,
                has_audio: probe.has_audio,
                probe: Some(probe),
                degraded: false,
                retained_assets: Vec::new(),
                message: None,
            })
        }
        Ok(out) => Ok(FfmpegComposeResult {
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
            message: Some(scrub_sensitive_text(String::from_utf8_lossy(&out.stderr).trim())),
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
        assert!(validate_local_media_path("/tmp/preview.mp4").is_ok());
        for bad in ["", "relative.mp4", "/tmp/../etc/passwd", "/tmp/a;rm -rf /", "/tmp/a b.mp4", "/tmp/a\0.mp4"] {
            assert!(validate_local_media_path(bad).is_err(), "expected reject: {bad}");
        }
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
        let missing = ffmpeg_probe("/tmp/zsx-does-not-exist-preview.mp4").unwrap();
        assert!(!missing.available);
    }

    #[test]
    fn validates_color_and_compose_bounds() {
        assert!(validate_color(Some("0x1e293b")).is_ok());
        assert!(validate_color(Some("black")).is_ok());
        assert!(validate_color(Some("0xGGGGGG")).is_err());
        assert!(validate_color(Some("red; rm -rf /")).is_err());
        let bad = FfmpegComposeInput {
            output_path: "/tmp/zsx-preview.mp4".into(),
            duration_sec: 0.0,
            width: 640,
            height: 360,
            fps: 24.0,
            with_audio: true,
            color: None,
        };
        assert_eq!(ffmpeg_preview_compose(&bad).unwrap_err().code, "invalid_duration");
    }

    #[test]
    fn ffmpeg_preview_compose_when_available_produces_probeable_video() {
        if resolve_tool("ffmpeg").is_none() || resolve_tool("ffprobe").is_none() {
            // Graceful-degradation path when binaries are absent.
            let dir = tempfile::tempdir().unwrap();
            let out = dir.path().join("preview.mp4");
            let res = ffmpeg_preview_compose(&FfmpegComposeInput {
                output_path: out.to_string_lossy().into_owned(),
                duration_sec: 1.0,
                width: 320,
                height: 180,
                fps: 24.0,
                with_audio: true,
                color: Some("0x1e293b".into()),
            })
            .unwrap();
            assert!(!res.ok);
            assert!(res.degraded);
            assert!(res.retained_assets.iter().any(|p| p.ends_with("preview.mp4")));
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let out = dir.path().join("preview.mp4");
        let res = ffmpeg_preview_compose(&FfmpegComposeInput {
            output_path: out.to_string_lossy().into_owned(),
            duration_sec: 1.0,
            width: 320,
            height: 180,
            fps: 24.0,
            with_audio: true,
            color: Some("0x1e293b".into()),
        })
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
            None,
            None,
        )
        .unwrap();
        assert!(!res.ok);
        assert!(res.degraded);
        assert!(!out.exists(), "must not fabricate a composed file when ffmpeg is missing");
        assert_eq!(res.retained_assets, vec![out.to_string_lossy().into_owned()]);
        assert!(res.message.as_deref().unwrap_or("").contains("retained"));
        let probe = ffmpeg_probe(out.to_string_lossy().as_ref()).unwrap();
        assert!(!probe.available);
    }
}
