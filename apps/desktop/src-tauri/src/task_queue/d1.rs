//! Only the two local, text-only D1 receipts survive process restarts. A receipt
//! contains no prompts, negative text, media links, job credentials or API keys.
use super::*;
use std::collections::HashSet;

fn valid_digest(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

fn invalid() -> DesktopTaskError {
    DesktopTaskError::new("invalid_receipt", "Invalid offline task receipt.")
}

impl TaskSubmitInput {
    pub fn from_ipc(raw: serde_json::Value) -> Result<Self, DesktopTaskError> {
        if raw["idempotencyKey"].as_str().is_some_and(|key| key.trim().starts_with("d1:")) {
            // Reject omitted flags, extra fields and even nullable optional C1 fields.
            if raw["allowPaid"] != false || raw["allowNetwork"] != false
                || raw.as_object().map(|fields| fields.len()) != Some(10) {
                return Err(invalid());
            }
        }
        serde_json::from_value(raw).map_err(|_| invalid())
    }
}

pub(super) fn validate_receipt(input: &TaskSubmitInput) -> Result<(), DesktopTaskError> {
    let digest = input.idempotency_key.strip_prefix("d1:").ok_or_else(invalid)?;
    let model = match input.target_model.as_str() {
        "qwen_image" => "qwen-image-2.0-pro-2026-04-22",
        "wan" => "wan2.7-t2v-2026-06-12",
        _ => return Err(invalid()),
    };
    if !valid_digest(digest) || !valid_digest(&input.project_id) || !valid_digest(&input.shot_id)
        || input.prompt != format!("offline:{digest}")
        || input.negative.is_some() || input.generation_record_id.is_some() || input.batch_id.is_some()
        || input.allow_paid || input.allow_network || input.currency.as_deref() != Some("CNY")
        || !input.budget_amount.is_some_and(|amount| amount.is_finite() && amount > 0.0)
        || input.params != serde_json::json!({"model":model,"copies":1,"scope":"offline_text_only"}) {
        return Err(invalid());
    }
    Ok(())
}

fn storage_error() -> DesktopTaskError {
    DesktopTaskError::new("receipt_storage_unavailable", "Cannot access the offline receipt store.")
}

#[derive(Debug)]
pub(super) struct Storage {
    dir: PathBuf,
    lock: fs::File,
}

impl Drop for Storage {
    fn drop(&mut self) {
        // On Unix an inherited descriptor can outlive this manager. Release the
        // lock at shutdown instead of waiting for the last descriptor to close.
        let _ = self.lock.unlock();
    }
}

// The simulator reconstructs billing and the result URI from the acceptance number.
// Never serialize an arbitrary TaskRecord or an error returned by a provider.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Receipt {
    input: TaskSubmitInput,
    remote_number: Option<u32>,
    status: TaskStatus,
    progress: f64,
    created_at: String,
    updated_at: String,
    cancel_requested_at: Option<String>,
}

impl Receipt {
    fn restore(self) -> Result<TaskRecord, DesktopTaskError> {
        validate_receipt(&self.input)?;
        let accepted = self.remote_number.is_some();
        let valid_state = match self.status {
            TaskStatus::SubmitUnknown => !accepted && self.progress == 0.0,
            TaskStatus::Accepted => accepted && self.progress == 0.0,
            TaskStatus::Running => accepted && self.progress > 0.0 && self.progress < 100.0,
            TaskStatus::ResultReady => accepted && self.progress == 100.0,
            TaskStatus::CancelPending | TaskStatus::Canceled => accepted && self.input.target_model == "wan" && self.progress == 0.0,
            _ => false,
        };
        let valid_time = |s: &str| s.len() <= 32 && s.ends_with('Z') && s.bytes().all(|b| b.is_ascii_digit() || b == b'.' || b == b'Z');
        if !valid_state || matches!(self.remote_number, Some(0 | u32::MAX))
            || !valid_time(&self.created_at) || !valid_time(&self.updated_at)
            || self.cancel_requested_at.is_some() != matches!(self.status, TaskStatus::CancelPending | TaskStatus::Canceled)
            || !self.cancel_requested_at.as_deref().is_none_or(valid_time) {
            return Err(invalid());
        }
        let mut task = new_mock_task(make_binding(&self.input), self.remote_number, self.created_at);
        task.status = self.status;
        task.remote_progress = self.progress;
        task.updated_at = self.updated_at;
        task.cancel_requested_at = self.cancel_requested_at;
        if task.status == TaskStatus::Canceled {
            task.cancel_confirmed_at = Some(task.updated_at.clone());
        } else if task.status == TaskStatus::ResultReady {
            task.result = Some(mock_result(&task)?);
        }
        Ok(task)
    }
}

impl Storage {
    fn open(root: Option<PathBuf>) -> Result<(Self, Vec<TaskRecord>), DesktopTaskError> {
        let dir = root.ok_or_else(storage_error)?.join("offline-d1");
        let mut options = fs::DirBuilder::new();
        options.recursive(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            options.mode(0o700);
        }
        options.create(&dir).map_err(|_| storage_error())?;
        let dir = canonicalize_dir_checked(&dir).map_err(|_| storage_error())?;
        // Separate app instances must not independently accept the same local job.
        reject_symlink_if_exists(&dir.join(".lock")).map_err(|_| storage_error())?;
        let lock = fs::OpenOptions::new().create(true).truncate(false).write(true)
            .open(dir.join(".lock")).map_err(|_| storage_error())?;
        lock.try_lock().map_err(|_| storage_error())?;
        let storage = Self { dir, lock };
        let dir = &storage.dir;
        let mut tasks = Vec::new();
        let mut numbers = HashSet::new();
        for entry in fs::read_dir(dir).map_err(|_| storage_error())? {
            let path = entry.map_err(|_| storage_error())?.path();
            if path.extension().is_none_or(|ext| ext != "json") { continue; }
            reject_symlink_if_exists(&path).map_err(|_| storage_error())?;
            let file = fs::File::open(&path).map_err(|_| storage_error())?;
            let receipt: Receipt = serde_json::from_reader(file).map_err(|_| storage_error())?;
            if receipt.remote_number.is_some_and(|n| !numbers.insert(n)) { return Err(invalid()); }
            let task = receipt.restore()?;
            if path != dir.join(format!("{}.json", task.id)) { return Err(invalid()); }
            tasks.push(task);
        }
        Ok((storage, tasks))
    }
}

impl TaskQueueManager {
    pub fn with_local_storage(root: Option<PathBuf>) -> Self {
        let mut manager = Self::new();
        // A corrupt or locked archive must not silently become an empty queue.
        // Keep unrelated C1 work and the rest of the desktop application available.
        manager.storage = Some(Storage::open(root).and_then(|(storage, tasks)| {
            manager.restore_persisted_tasks(tasks)?;
            Ok(storage)
        }));
        manager
    }

    pub(super) fn check_storage(&self) -> Result<Option<&Storage>, DesktopTaskError> {
        self.storage.as_ref().map(|value| value.as_ref().map_err(Clone::clone)).transpose()
    }

    pub fn lookup(&self, key: &str) -> Result<Option<TaskQueryResult>, DesktopTaskError> {
        if !key.strip_prefix("d1:").is_some_and(valid_digest) { return Err(invalid()); }
        self.check_storage()?;
        let inner = self.lock()?;
        Ok(inner.persisted_tasks.iter().find(|t| t.binding.idempotency_key == key)
            .map(|task| TaskQueryResult { task: task.clone(), accepted_submissions: inner.service.accepted_submissions }))
    }

    pub(super) fn save_receipt(&self, task: &TaskRecord) -> Result<(), DesktopTaskError> {
        let b = &task.binding;
        if !b.idempotency_key.starts_with("d1:") { return Ok(()); }
        let Some(storage) = self.check_storage()? else { return Ok(()); };
        let input = TaskSubmitInput {
            project_id: b.project_id.clone(), shot_id: b.shot_id.clone(), idempotency_key: b.idempotency_key.clone(),
            target_model: b.target_model.clone(), prompt: b.prompt.clone(), params: b.params.clone(),
            negative: None, generation_record_id: None, batch_id: None,
            budget_amount: b.budget_limit.as_ref().and_then(|budget| budget.max_amount),
            currency: Some("CNY".into()), allow_paid: false, allow_network: false,
        };
        validate_receipt(&input)?;
        let path = storage.dir.join(format!("task-{}.json", &input.idempotency_key[3..]));
        let receipt = Receipt {
            input,
            remote_number: task.remote_task_id.as_deref().and_then(|rid| rid.strip_prefix("mock-remote-")?.parse().ok()),
            status: task.status.clone(), progress: task.remote_progress,
            created_at: task.created_at.clone(), updated_at: task.updated_at.clone(),
            cancel_requested_at: task.cancel_requested_at.clone(),
        };
        let mut file = tempfile::NamedTempFile::new_in(&storage.dir).map_err(|_| storage_error())?;
        serde_json::to_writer(&mut file, &receipt).map_err(|_| storage_error())?;
        file.as_file().sync_all().map_err(|_| storage_error())?;
        file.persist(path).map_err(|_| storage_error())?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn input(digit: &str, video: bool) -> TaskSubmitInput {
        let (model, version) = if video { ("wan", "wan2.7-t2v-2026-06-12") }
            else { ("qwen_image", "qwen-image-2.0-pro-2026-04-22") };
        TaskSubmitInput::from_ipc(json!({
            "projectId": "a".repeat(64), "shotId": "b".repeat(64),
            "idempotencyKey": format!("d1:{}", digit.repeat(64)), "targetModel": model,
            "prompt": format!("offline:{}", digit.repeat(64)),
            "params": {"model":version,"copies":1,"scope":"offline_text_only"},
            "budgetAmount": 6.5, "currency": "CNY", "allowPaid": false, "allowNetwork": false
        })).unwrap()
    }

    #[test]
    fn invalid_receipts_are_never_accepted_or_saved() {
        let dir = tempfile::tempdir().unwrap();
        let queue = TaskQueueManager::with_local_storage(Some(dir.path().into()));
        let raw = serde_json::to_value(input("c", false)).unwrap();
        for (field, value) in [
            ("negative", json!(null)), ("secret", json!("secret")), ("batchId", json!("private")),
            ("projectId", json!("A".repeat(64))), ("shotId", json!("bad")), ("targetModel", json!("wan")),
            ("allowPaid", json!(true)), ("allowNetwork", json!(true)), ("currency", json!("USD")),
            ("budgetAmount", json!(0)), ("idempotencyKey", json!("d1:bad")), ("prompt", json!("private")),
        ] {
            let mut bad = raw.clone();
            bad[field] = value;
            assert!(TaskSubmitInput::from_ipc(bad).and_then(|req| queue.submit(&req)).is_err(), "{field}");
        }
        for field in ["allowNetwork", "allowPaid"] {
            let mut bad = raw.clone();
            bad.as_object_mut().unwrap().remove(field);
            assert!(TaskSubmitInput::from_ipc(bad).is_err());
        }
        for (key, value) in [("model", json!("unknown")), ("copies", json!(2)), ("scope", json!("paid")), ("url", json!("private"))] {
            let mut bad = input("d", true);
            bad.params[key] = value;
            assert!(queue.submit(&bad).is_err());
        }
        assert!(queue.snapshot_tasks().is_empty());
        assert_eq!(queue.lock().unwrap().service.submit_attempts, 0);
        assert_eq!(fs::read_dir(dir.path().join("offline-d1")).unwrap().count(), 1); // lock file
    }

    #[test]
    fn lookup_after_lost_response_and_restart_deduplicates_billing_and_out_of_order_callbacks() {
        let dir = tempfile::tempdir().unwrap();
        let open = || TaskQueueManager::with_local_storage(Some(dir.path().into()));
        let queue = open();
        let image = input("c", false);
        let video = input("d", true);
        let key = &image.idempotency_key;
        assert!(queue.lookup(key).unwrap().is_none());
        let first = queue.submit(&image).unwrap().task;
        assert!(first.result.is_none());
        assert_eq!(first.binding.request_fingerprint, "c".repeat(64));
        assert!(open().submit(&image).is_err(), "another process may not accept the same job");
        let id = &first.id;
        assert_eq!(queue.cancel(id).unwrap_err().code, "invalid_transition");
        assert_eq!(queue.advance(id, 0.0).unwrap_err().code, "invalid_transition");
        for value in [f64::NAN, -1.0, 100.1] { assert!(queue.advance(id, value).is_err()); }
        assert_eq!(queue.advance(id, 62.5).unwrap().task.status, TaskStatus::Running);
        assert_eq!(queue.advance(id, 51.0).unwrap().task.remote_progress, 62.5);
        assert_eq!(queue.cancel(id).unwrap_err().code, "invalid_transition");
        drop(queue);
        let restarted = open();
        let recovered = restarted.lookup(key).unwrap().unwrap();
        assert_eq!(recovered.task.id, first.id);
        assert_eq!(recovered.task.remote_task_id, first.remote_task_id);
        assert_eq!(recovered.task.remote_progress, 62.5);
        assert_eq!(recovered.task.billing.accepted_submissions, 1);
        assert_eq!(recovered.task.billing.charged_count, 0);
        assert_eq!(restarted.submit(&image).unwrap().accepted_submissions, 1);
        let mut conflict = image.clone();
        conflict.budget_amount = Some(7.0);
        assert_eq!(restarted.submit(&conflict).unwrap_err().code, "idempotency_conflict");
        assert_eq!(restarted.resume().unwrap().charged_during_resume, 0);
        let second = restarted.submit(&video).unwrap().task;
        assert_ne!(second.remote_task_id, first.remote_task_id);
        for (task_id, kind) in [(id, "image"), (&second.id, "video")] {
            let ready = restarted.advance(task_id, 100.0).unwrap();
            let result = ready.task.result.as_ref().unwrap();
            assert_eq!(result["mediaKind"], kind);
            assert_eq!(result["source"], "mock_service");
            assert!(result["mediaUri"].as_str().unwrap().starts_with("mock://result/"));
            for progress in [100.0, 1.0] {
                let duplicate = restarted.advance(task_id, progress).unwrap();
                assert_eq!(duplicate.task.status, TaskStatus::ResultReady);
                assert_eq!(duplicate.task.updated_at, ready.task.updated_at);
                assert_eq!(duplicate.task.billing.charged_count, 0);
                assert_eq!(duplicate.accepted_submissions, 2);
            }
        }
        drop(restarted);
        let restored = open();
        assert_eq!(restored.query(id).unwrap().task.result.unwrap()["mediaKind"], "image");
        assert_eq!(restored.submit(&video).unwrap().accepted_submissions, 2);
    }

    #[cfg(unix)]
    #[test]
    fn restart_releases_receipt_lock_even_if_a_descriptor_is_still_open() {
        let dir = tempfile::tempdir().unwrap();
        let open = || TaskQueueManager::with_local_storage(Some(dir.path().into()));
        let queue = open();
        let request = input("5", true);
        let first = queue.submit(&request).unwrap().task;
        // Model a child retaining the same open file description between fork and exec.
        let inherited = queue.check_storage().unwrap().unwrap().lock.try_clone().unwrap();
        assert!(open().check_storage().is_err());
        drop(queue);
        let restarted = open();
        let recovered = restarted.lookup(&request.idempotency_key).unwrap().unwrap();
        assert_eq!(recovered.task.remote_task_id, first.remote_task_id);
        assert_eq!(recovered.accepted_submissions, 1);
        drop(inherited);
        assert!(open().check_storage().is_err());
    }

    #[test]
    fn cancellation_and_unaccepted_receipts_survive_restart_without_c1_media() {
        let dir = tempfile::tempdir().unwrap();
        let open = || TaskQueueManager::with_local_storage(Some(dir.path().into()));
        let queue = open();
        let mut legacy = input("1", false);
        legacy.idempotency_key = "c1".into();
        legacy.prompt = "private prompt".into();
        legacy.params = json!({"imageUri":"https://example.invalid/?signature=private"});
        queue.submit(&legacy).unwrap();
        let id = queue.submit(&input("2", true)).unwrap().task.id;
        let full = input("3", false);
        let pending = queue.submit(&full).unwrap().task;
        assert_eq!(pending.status, TaskStatus::SubmitUnknown);
        assert_eq!(pending.billing.accepted_submissions, 0);
        assert_eq!(queue.cancel(&id).unwrap().status, "cancel_pending");
        assert!(queue.advance(&id, 100.0).is_err());
        drop(queue);
        for file in fs::read_dir(dir.path().join("offline-d1")).unwrap() {
            let bytes = fs::read_to_string(file.unwrap().path()).unwrap();
            assert!(!bytes.contains("private") && !bytes.contains("https:") && !bytes.contains("signature"));
        }
        let restarted = open();
        assert_eq!(restarted.snapshot_tasks().len(), 2);
        assert_eq!(restarted.query(&id).unwrap().task.status, TaskStatus::CancelPending);
        assert_eq!(restarted.advance(&id, 0.0).unwrap().task.status, TaskStatus::Canceled);
        assert_eq!(restarted.advance(&id, 100.0).unwrap().task.status, TaskStatus::Canceled);
        assert_eq!(restarted.submit(&full).unwrap().task.billing.charged_count, 0);
        assert_eq!(restarted.lookup(&full.idempotency_key).unwrap().unwrap().task.id, pending.id);
        drop(restarted);
        let restored = open();
        assert_eq!(restored.query(&id).unwrap().task.status, TaskStatus::Canceled);
        assert_eq!(restored.resume().unwrap().charged_during_resume, 0);
    }

    #[test]
    fn full_receipt_only_retries_on_explicit_matching_submit_after_capacity_returns() {
        let dir = tempfile::tempdir().unwrap();
        let open = || TaskQueueManager::with_local_storage(Some(dir.path().into()));
        let queue = open();
        let first = queue.submit(&input("1", true)).unwrap().task;
        queue.submit(&input("2", false)).unwrap();
        let request = input("3", false);
        let waiting = queue.submit(&request).unwrap().task;
        queue.cancel(&first.id).unwrap();
        assert_eq!(queue.submit(&request).unwrap().accepted_submissions, 2);
        drop(queue);
        let restarted = open();
        restarted.advance(&first.id, 0.0).unwrap();
        assert_eq!(restarted.lookup(&request.idempotency_key).unwrap().unwrap().task.billing.accepted_submissions, 0);
        assert_eq!(restarted.query(&waiting.id).unwrap().accepted_submissions, 2);
        let mut conflict = request.clone();
        conflict.budget_amount = Some(7.0);
        assert_eq!(restarted.submit(&conflict).unwrap_err().code, "idempotency_conflict");
        let accepted = restarted.submit(&request).unwrap();
        assert_eq!(accepted.task.status, TaskStatus::Accepted);
        assert_eq!(accepted.task.id, waiting.id);
        assert_eq!(accepted.task.created_at, waiting.created_at);
        assert_eq!(accepted.task.billing.accepted_submissions, 1);
        assert_eq!(accepted.task.billing.charged_count, 0);
        assert_eq!(accepted.accepted_submissions, 3);
        assert_eq!(restarted.snapshot_tasks().len(), 3);
        assert_eq!(restarted.peak_concurrency(), 2);
        drop(restarted);
        let restored = open();
        let repeated = restored.submit(&request).unwrap();
        assert_eq!(repeated.task.remote_task_id, accepted.task.remote_task_id);
        assert_eq!(repeated.accepted_submissions, 3);
    }

    #[test]
    fn failed_write_or_invalid_store_cannot_issue_a_new_receipt() {
        let dir = tempfile::tempdir().unwrap();
        let queue = TaskQueueManager::with_local_storage(Some(dir.path().into()));
        let req = input("f", true);
        let target = dir.path().join("offline-d1").join(format!("task-{}.json", "f".repeat(64)));
        fs::create_dir(&target).unwrap();
        assert_eq!(queue.submit(&req).unwrap_err().code, "receipt_storage_unavailable");
        assert!(queue.snapshot_tasks().is_empty());
        assert_eq!(queue.lock().unwrap().service.accepted_submissions, 0);
        drop(queue);
        let corrupt = TaskQueueManager::with_local_storage(Some(dir.path().into()));
        assert!(corrupt.submit(&req).is_err());
        assert!(corrupt.lookup(&req.idempotency_key).is_err());
    }
}
