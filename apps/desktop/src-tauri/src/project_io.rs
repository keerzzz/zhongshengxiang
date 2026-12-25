//! Native-picker-authorized atomic `.zsx.json` project archive I/O and fail-closed dispatch gate.
//!
//! Security invariants (F2 fix):
//! - Production IPC NEVER accepts an arbitrary frontend-chosen file path.
//! - Paths are authorized EXCLUSIVELY by Rust-side native OS file picker results and stored in
//!   `AuthorizedPathsState` in canonicalized (symlink-resolved) form.
//! - Reads and writes reject any path not present in `AuthorizedPathsState`, reject non-`.zsx.json`
//!   files, cap size at 25 MiB, and perform atomic temp-file + fsync + rename writes so write
//!   failures always preserve the previous archive file untouched.
//! - Rust NEVER implements prompt string concatenation.

use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
#[cfg(unix)]
use std::process::Command;
use std::sync::Mutex;
use tempfile::NamedTempFile;

pub const MAX_PROJECT_ARCHIVE_BYTES: usize = 25 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DispatchGateCheck {
    pub allowed: bool,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CompiledJobGateInput {
    pub prompt: String,
    pub blocked: Vec<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OpenedProjectArchive {
    pub path: String,
    pub content: String,
}

/// Rust-side mirror of TypeScript `canDispatchCompiledJob` plus v0.2 paid API lock.
pub fn evaluate_dispatch_gate(
    input: &CompiledJobGateInput,
    paid_api_enabled: bool,
) -> DispatchGateCheck {
    if !paid_api_enabled {
        return DispatchGateCheck {
            allowed: false,
            reason: Some(
                "Paid BYOK API dispatch is disabled in v0.2-beta (planned for v0.3 under G3)."
                    .into(),
            ),
        };
    }
    if !input.blocked.is_empty() {
        return DispatchGateCheck {
            allowed: false,
            reason: Some(format!(
                "Blocked by compiler guardrails ({} issue(s)).",
                input.blocked.len()
            )),
        };
    }
    if input.prompt.trim().is_empty() {
        return DispatchGateCheck {
            allowed: false,
            reason: Some("Compiled prompt is empty.".into()),
        };
    }
    DispatchGateCheck {
        allowed: true,
        reason: None,
    }
}

/// Canonicalizes a `.zsx.json` path by resolving its parent directory (eliminating symlinks and
/// relative segments) and rejecting symlinks on the target file itself.
pub fn canonicalize_project_archive_path(raw_path: &str) -> Result<PathBuf, String> {
    if raw_path.is_empty() || raw_path.contains('\0') {
        return Err("Project archive path is empty or contains invalid characters.".into());
    }
    if !raw_path.ends_with(".zsx.json") {
        return Err("Only '.zsx.json' project archive files are permitted.".into());
    }
    let path = PathBuf::from(raw_path);
    if !path.is_absolute() {
        return Err("Select an absolute project archive path.".into());
    }
    for comp in path.components() {
        if matches!(comp, Component::ParentDir) {
            return Err("Path traversal ('..') is forbidden for project archive paths.".into());
        }
    }
    let file_name = path
        .file_name()
        .ok_or_else(|| "Project archive path must include a file name.".to_string())?;
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| "Project archive path must have a valid parent directory.".to_string())?;
    let canonical_parent = parent
        .canonicalize()
        .map_err(|e| format!("Project archive parent directory does not exist: {e}"))?;
    let candidate = canonical_parent.join(file_name);

    match fs::symlink_metadata(&candidate) {
        Ok(meta) if meta.is_symlink() => return Err("Symlink targets are disallowed for project archive I/O.".into()),
        Ok(meta) if !meta.is_file() => return Err("Select a regular project archive file.".into()),
        Ok(_) => (),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => (),
        Err(err) => return Err(format!("Cannot inspect project archive: {err}")),
    }
    Ok(candidate)
}

/// Rust-managed set of file paths explicitly authorized by native OS file pickers.
#[derive(Default)]
pub struct AuthorizedPathsState {
    paths: Mutex<HashSet<PathBuf>>,
}

impl AuthorizedPathsState {
    fn record_selection(&self, canonical: &Path) -> Result<(), String> {
        let mut guard = self
            .paths
            .lock()
            .map_err(|_| "Authorized path registry lock poisoned.".to_string())?;
        guard.insert(canonical.to_owned());
        Ok(())
    }

    pub fn verify_authorized(&self, raw_path: &str) -> Result<PathBuf, String> {
        let canonical = canonicalize_project_archive_path(raw_path)?;
        let guard = self
            .paths
            .lock()
            .map_err(|_| "Authorized path registry lock poisoned.".to_string())?;
        if guard.contains(&canonical) {
            Ok(canonical)
        } else {
            Err(
                "Unauthorized project path: select a '.zsx.json' file via the native file dialog first."
                    .into(),
            )
        }
    }

    /// True when an exact canonical file path was previously authorized via the native picker.
    pub fn is_file_authorized(&self, canonical: &Path) -> bool {
        self.paths
            .lock()
            .map(|guard| guard.contains(canonical))
            .unwrap_or(false)
    }

    /// True when an already-canonical directory contains an authorized file's parent directory
    /// (used by media tools to constrain probe outputs to picker-approved locations).
    pub fn is_directory_authorized_for_media(&self, canonical_dir: &Path) -> bool {
        let Ok(guard) = self.paths.lock() else {
            return false;
        };
        guard.iter().any(|p| p.parent() == Some(canonical_dir))
    }

    /// Records an explicit path as authorized. Production callers must only pass a path
    /// returned by the native file picker or a file produced inside the sandbox preview dir.
    pub fn authorize_media_path_for_record(&self, canonical_file: &Path) -> Result<(), String> {
        self.record_selection(canonical_file)
    }
}

pub trait NativeFileDialog: Send + Sync {
    fn pick_open_archive(&self) -> Result<Option<PathBuf>, String>;
    fn pick_save_archive(&self, suggested_name: &str) -> Result<Option<PathBuf>, String>;
}

pub struct OsFileDialog;

impl OsFileDialog {
    pub fn new() -> Self {
        Self
    }
}

impl Default for OsFileDialog {
    fn default() -> Self {
        Self::new()
    }
}

// A native picker confirms exactly one path. Only remove its output terminator,
// never trim a filename or append a suffix after the overwrite confirmation.
#[cfg(any(target_os = "linux", target_os = "macos"))]
fn selected_path(stdout: &[u8]) -> Result<Option<PathBuf>, String> {
    let output = std::str::from_utf8(stdout).map_err(|_| "Selected path is not valid UTF-8.")?;
    let selected = output.strip_suffix('\n').unwrap_or(output);
    Ok((!selected.is_empty()).then(|| PathBuf::from(selected)))
}

#[cfg(target_os = "linux")]
impl NativeFileDialog for OsFileDialog {
    fn pick_open_archive(&self) -> Result<Option<PathBuf>, String> {
        let output = Command::new("zenity")
            .args([
                "--file-selection",
                "--title=打开众生相工程 (.zsx.json)",
                "--file-filter=ZhongShengXiang Project (*.zsx.json) | *.zsx.json",
            ])
            .output()
            .map_err(|e| format!("Native file dialog (zenity) unavailable: {e}"))?;

        if output.status.success() {
            selected_path(&output.stdout)
        } else if output.status.code() == Some(1) {
            // User cancelled dialog
            Ok(None)
        } else {
            Err(format!(
                "Native file dialog failed: {}",
                String::from_utf8_lossy(&output.stderr).trim()
            ))
        }
    }

    fn pick_save_archive(&self, suggested_name: &str) -> Result<Option<PathBuf>, String> {
        let safe_name = sanitize_suggested_filename(suggested_name);
        let output = Command::new("zenity")
            .args([
                "--file-selection",
                "--save",
                "--confirm-overwrite",
                "--title=保存众生相工程 (.zsx.json)",
                &format!("--filename={safe_name}"),
                "--file-filter=ZhongShengXiang Project (*.zsx.json) | *.zsx.json",
            ])
            .output()
            .map_err(|e| format!("Native file dialog (zenity) unavailable: {e}"))?;

        if output.status.success() {
            selected_path(&output.stdout)
        } else if output.status.code() == Some(1) {
            Ok(None)
        } else {
            Err(format!(
                "Native save dialog failed: {}",
                String::from_utf8_lossy(&output.stderr).trim()
            ))
        }
    }
}

#[cfg(target_os = "macos")]
impl NativeFileDialog for OsFileDialog {
    fn pick_open_archive(&self) -> Result<Option<PathBuf>, String> {
        let output = Command::new("osascript")
            .args([
                "-e",
                "POSIX path of (choose file of type {\"json\"} with prompt \"Open ZhongShengXiang Project (.zsx.json)\")",
            ])
            .output()
            .map_err(|e| format!("Native macOS file dialog unavailable: {e}"))?;
        if output.status.success() {
            selected_path(&output.stdout)
        } else if String::from_utf8_lossy(&output.stderr).contains("(-128)") {
            Ok(None)
        } else {
            Err("Native macOS file dialog failed.".into())
        }
    }

    fn pick_save_archive(&self, suggested_name: &str) -> Result<Option<PathBuf>, String> {
        let safe_name = sanitize_suggested_filename(suggested_name);
        let script = format!(
            "POSIX path of (choose file name default name \"{safe_name}\" with prompt \"Save ZhongShengXiang Project (.zsx.json)\")"
        );
        let output = Command::new("osascript")
            .args(["-e", &script])
            .output()
            .map_err(|e| format!("Native macOS save dialog unavailable: {e}"))?;
        if output.status.success() {
            selected_path(&output.stdout)
        } else if String::from_utf8_lossy(&output.stderr).contains("(-128)") {
            Ok(None)
        } else {
            Err("Native macOS file dialog failed.".into())
        }
    }
}


pub(crate) fn sanitize_suggested_filename(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_' || *c == '.')
        .collect();
    let base = cleaned.trim_matches('.');
    if base.is_empty() {
        "project.zsx.json".to_string()
    } else if base.ends_with(".zsx.json") {
        base.to_string()
    } else {
        format!("{base}.zsx.json")
    }
}

fn read_canonical_archive(path: &Path) -> Result<String, String> {
    use std::io::Read;
    let file = fs::File::open(path).map_err(|e| format!("Cannot read project archive: {e}"))?;
    let meta = file.metadata().map_err(|e| format!("Cannot inspect project archive: {e}"))?;
    if !meta.is_file() {
        return Err("Project archive path must refer to a regular file.".into());
    }
    // File size is a byte count; reject oversized files before allocating a UTF-8 buffer.
    if meta.len() > MAX_PROJECT_ARCHIVE_BYTES as u64 {
        return Err("Project archive exceeds 25 MiB limit.".into());
    }
    let mut bytes = Vec::new();
    file.take(MAX_PROJECT_ARCHIVE_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("Failed to read project archive: {e}"))?;
    if bytes.len() > MAX_PROJECT_ARCHIVE_BYTES {
        return Err("Project archive exceeds 25 MiB limit.".into());
    }
    let content = String::from_utf8(bytes)
        .map_err(|_| "Failed to read UTF-8 project archive: file is not valid UTF-8.".to_string())?;
    validate_project_json_envelope(&content)?;
    Ok(content)
}

fn write_canonical_archive_atomic(path: &Path, json_content: &str) -> Result<(), String> {
    // `str::len()` counts UTF-8 bytes, matching the shared 25 MiB archive boundary.
    if json_content.len() > MAX_PROJECT_ARCHIVE_BYTES {
        return Err("Project archive exceeds 25 MiB limit.".into());
    }
    validate_project_json_envelope(json_content)?;

    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| "Target project archive path has no valid parent directory.".to_string())?;
    if !parent.is_dir() {
        return Err("Target project archive parent directory does not exist.".into());
    }

    let mut tmp = NamedTempFile::new_in(parent)
        .map_err(|e| format!("Failed creating staging temp file: {e}"))?;
    tmp.write_all(json_content.as_bytes())
        .map_err(|e| format!("Failed writing staging temp file: {e}"))?;
    tmp.as_file()
        .sync_all()
        .map_err(|e| format!("Failed syncing staging temp file: {e}"))?;
    tmp.persist(path)
        .map_err(|e| format!("Failed atomic rename into target archive: {}", e.error))?;
    Ok(())
}

pub fn pick_and_read_project_archive(
    dialog: &dyn NativeFileDialog,
    auth: &AuthorizedPathsState,
) -> Result<Option<OpenedProjectArchive>, String> {
    let Some(picked) = dialog.pick_open_archive()? else {
        return Ok(None);
    };
    let picked_str = picked
        .to_str()
        .ok_or_else(|| "Selected path contains invalid UTF-8.".to_string())?;
    let canonical = canonicalize_project_archive_path(picked_str)?;
    let content = read_canonical_archive(&canonical)?;
    auth.record_selection(&canonical)?;
    Ok(Some(OpenedProjectArchive {
        path: canonical.to_string_lossy().to_string(),
        content,
    }))
}

pub fn pick_and_write_project_archive(
    dialog: &dyn NativeFileDialog,
    auth: &AuthorizedPathsState,
    suggested_name: &str,
    json_content: &str,
) -> Result<Option<String>, String> {
    // Validate size and JSON envelope BEFORE invoking dialog or authorizing path
    if json_content.len() > MAX_PROJECT_ARCHIVE_BYTES {
        return Err("Project archive exceeds 25 MiB limit.".into());
    }
    validate_project_json_envelope(json_content)?;

    let Some(picked) = dialog.pick_save_archive(suggested_name)? else {
        return Ok(None);
    };
    let picked_str = picked
        .to_str()
        .ok_or_else(|| "Selected save path contains invalid UTF-8.".to_string())?;
    let canonical = canonicalize_project_archive_path(picked_str)?;
    write_canonical_archive_atomic(&canonical, json_content)?;
    auth.record_selection(&canonical)?;
    Ok(Some(canonical.to_string_lossy().to_string()))
}

pub fn read_authorized_project_archive(
    raw_path: &str,
    auth: &AuthorizedPathsState,
) -> Result<String, String> {
    let canonical = auth.verify_authorized(raw_path)?;
    read_canonical_archive(&canonical)
}

pub fn write_authorized_project_archive(
    raw_path: &str,
    json_content: &str,
    auth: &AuthorizedPathsState,
) -> Result<(), String> {
    let canonical = auth.verify_authorized(raw_path)?;
    write_canonical_archive_atomic(&canonical, json_content)
}

/// Validates the minimal JSON envelope at the Rust file boundary. Schema compatibility,
/// future-version detection and unknown-field preservation are handled verbatim by the
/// shared `@zsx/spec` compatibility pipeline in the Web/Desktop TypeScript bridge; Rust
/// never rewrites project JSON so unknown fields and newer versions round-trip losslessly.
fn validate_project_json_envelope(raw: &str) -> Result<(), String> {
    let parsed: serde_json::Value =
        serde_json::from_str(raw).map_err(|e| format!("Invalid JSON in project archive: {e}"))?;
    let obj = parsed
        .as_object()
        .ok_or_else(|| "Project archive root must be a JSON object.".to_string())?;
    if !obj
        .get("id")
        .and_then(|v| v.as_str())
        .is_some_and(|s| !s.trim().is_empty())
    {
        return Err("Project archive missing non-empty string 'id'.".into());
    }
    if !obj.get("shots").is_some_and(|v| v.is_array()) {
        return Err("Project archive missing array 'shots'.".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    struct StubDialog {
        open_result: Option<PathBuf>,
        save_result: Option<PathBuf>,
    }

    impl NativeFileDialog for StubDialog {
        fn pick_open_archive(&self) -> Result<Option<PathBuf>, String> {
            Ok(self.open_result.clone())
        }
        fn pick_save_archive(&self, _suggested_name: &str) -> Result<Option<PathBuf>, String> {
            Ok(self.save_result.clone())
        }
    }

    #[test]
    fn unauthorized_paths_are_rejected_even_with_valid_zsx_extension() {
        let dir = tempdir().unwrap();
        let unselected = dir.path().join("review-unselected.zsx.json");
        let valid_json = r#"{"id":"proj-1","name":"Test","version":"0.1.0","shots":[]}"#;
        fs::write(&unselected, valid_json).unwrap();

        let auth = AuthorizedPathsState::default();
        let read_err = read_authorized_project_archive(unselected.to_str().unwrap(), &auth).unwrap_err();
        assert!(read_err.contains("Unauthorized project path"));

        let write_err =
            write_authorized_project_archive(unselected.to_str().unwrap(), valid_json, &auth)
                .unwrap_err();
        assert!(write_err.contains("Unauthorized project path"));
    }

    #[test]
    fn picker_authorization_cancel_preserves_disk_and_atomic_write_preserves_previous_on_failure() {
        let dir = tempdir().unwrap();
        let target = dir.path().join("demo.zsx.json");
        let original = r#"{"id":"proj-1","name":"Original","version":"0.1.0","shots":[]}"#;
        let auth = AuthorizedPathsState::default();

        // 1. Cancel dialog writes nothing and grants no authorization
        let cancel_dialog = StubDialog {
            open_result: None,
            save_result: None,
        };
        assert_eq!(
            pick_and_write_project_archive(&cancel_dialog, &auth, "demo", original).unwrap(),
            None
        );
        assert!(!target.exists());
        assert!(read_authorized_project_archive(target.to_str().unwrap(), &auth).is_err());

        // 2. Approved save via native picker authorizes path and writes atomically
        let save_dialog = StubDialog {
            open_result: Some(target.clone()),
            save_result: Some(target.clone()),
        };
        let saved_path =
            pick_and_write_project_archive(&save_dialog, &auth, "demo", original)
                .unwrap()
                .expect("should return authorized path");
        assert_eq!(
            read_authorized_project_archive(&saved_path, &auth).unwrap(),
            original
        );

        // 3. Corrupt JSON write attempt fails AND preserves original file verbatim
        let err = write_authorized_project_archive(&saved_path, "{not-json", &auth).unwrap_err();
        assert!(err.contains("Invalid JSON"));
        assert_eq!(fs::read_to_string(&target).unwrap(), original);

        // 4. Open via picker returns path + content
        let opened = pick_and_read_project_archive(&save_dialog, &auth)
            .unwrap()
            .expect("should open");
        assert_eq!(opened.content, original);
    }

    #[test]
    fn only_successful_picker_operations_authorize_the_exact_selected_name() {
        let dir = tempdir().unwrap();
        let file = dir.path().join("bad.zsx.json");
        fs::write(&file, "invalid").unwrap();
        let auth = AuthorizedPathsState::default();
        let dialog = StubDialog { open_result: Some(file.clone()), save_result: None };
        assert!(pick_and_read_project_archive(&dialog, &auth).is_err());
        assert!(auth.verify_authorized(file.to_str().unwrap()).is_err());
        assert!(canonicalize_project_archive_path(&format!("{} ", file.display())).is_err());
        let target_dir = dir.path().join("folder.zsx.json");
        fs::create_dir(&target_dir).unwrap();
        let dialog = StubDialog { open_result: None, save_result: Some(target_dir.clone()) };
        let valid = r#"{"id":"a","shots":[]}"#;
        assert!(pick_and_write_project_archive(&dialog, &auth, "a", valid).is_err());
        assert!(auth.verify_authorized(target_dir.to_str().unwrap()).is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "invalid");
    }

    #[cfg(any(target_os = "linux", target_os = "macos"))]
    #[test]
    fn picker_never_changes_the_name_after_confirmation() {
        assert_eq!(selected_path(b"/tmp/name \n").unwrap(), Some(PathBuf::from("/tmp/name ")));
        assert_eq!(selected_path(b"/tmp/test.zsx.json\n").unwrap(), Some(PathBuf::from("/tmp/test.zsx.json")));
        assert!(selected_path(b"/tmp/\xff.zsx.json").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlink_targets_and_parent_traversal() {
        use std::os::unix::fs::symlink;
        let dir = tempdir().unwrap();
        let outside_dir = tempdir().unwrap();
        let real_file = outside_dir.path().join("secret.zsx.json");
        fs::write(&real_file, r#"{"id":"p","shots":[]}"#).unwrap();

        let link_path = dir.path().join("sneaky.zsx.json");
        symlink(&real_file, &link_path).unwrap();

        let err = canonicalize_project_archive_path(link_path.to_str().unwrap()).unwrap_err();
        assert!(err.contains("Symlink targets are disallowed"));

        assert!(canonicalize_project_archive_path("../evil.zsx.json").is_err());
        assert!(canonicalize_project_archive_path(dir.path().join("a.txt").to_str().unwrap()).is_err());
    }

    #[test]
    fn dispatch_gate_blocks_v02_paid_calls_blocked_guardrails_and_empty_prompts() {
        let valid_job = CompiledJobGateInput {
            prompt: "a young adult smiling".into(),
            blocked: vec![],
        };
        assert!(!evaluate_dispatch_gate(&valid_job, false).allowed);
        assert!(evaluate_dispatch_gate(&valid_job, true).allowed);

        let blocked_job = CompiledJobGateInput {
            prompt: "".into(),
            blocked: vec![serde_json::json!({"ruleId": "COMPLIANCE_BLOCKED"})],
        };
        assert!(!evaluate_dispatch_gate(&blocked_job, true).allowed);

        let empty_job = CompiledJobGateInput {
            prompt: "   ".into(),
            blocked: vec![],
        };
        assert!(!evaluate_dispatch_gate(&empty_job, true).allowed);
    }

    #[test]
    fn unknown_fields_and_legacy_versions_round_trip_verbatim_through_rust_io() {
        let dir = tempdir().unwrap();
        let target = dir.path().join("compat.zsx.json");
        let auth = AuthorizedPathsState::default();
        let legacy_with_unknown = r#"{
  "id": "proj-compat",
  "name": { "zh": "兼容", "en": "Compat" },
  "version": "0.0.1",
  "shots": [],
  "futureRootField": { "keep": [1, 2, 3] },
  "format": "zsx-project",
  "formatVersion": 2
}"#;
        fs::write(&target, legacy_with_unknown).unwrap();
        let dialog = StubDialog {
            open_result: Some(target.clone()),
            save_result: Some(target.clone()),
        };

        // Legacy 0.0.x archive with unknown fields opens verbatim.
        let opened = pick_and_read_project_archive(&dialog, &auth)
            .unwrap()
            .expect("legacy archive should open");
        assert_eq!(opened.content, legacy_with_unknown);
        assert!(opened.content.contains("futureRootField"));

        // Authorized write keeps unknown fields and multi-byte UTF-8 verbatim.
        let edited = legacy_with_unknown.replace("兼容", "已编辑");
        write_authorized_project_archive(&opened.path, &edited, &auth).unwrap();
        let reread = read_authorized_project_archive(&opened.path, &auth).unwrap();
        assert_eq!(reread, edited);
        assert!(reread.contains("futureRootField"));
        assert!(reread.contains("已编辑"));
    }

    #[test]
    fn future_versions_and_unknown_fields_round_trip_verbatim_through_rust_io() {
        let dir = tempdir().unwrap();
        let target = dir.path().join("future.zsx.json");
        let future_archive = r#"{
  "id": "proj-1",
  "version": "1.0.0",
  "format": "zsx-project",
  "formatVersion": 3,
  "shots": [],
  "futureRootField": { "keep": [1, 2, 3] }
}"#;
        fs::write(&target, future_archive).unwrap();
        let auth = AuthorizedPathsState::default();
        let dialog = StubDialog {
            open_result: Some(target.clone()),
            save_result: Some(target.clone()),
        };

        // Rust is a lossless file boundary: future-version archives and unknown fields are
        // returned verbatim so the TypeScript bridge can open them read-only or save a copy.
        let opened = pick_and_read_project_archive(&dialog, &auth)
            .unwrap()
            .expect("future archive should be readable for read-only handling");
        assert_eq!(opened.content, future_archive);
        assert!(opened.content.contains("futureRootField"));
        assert!(opened.content.contains("\"version\": \"1.0.0\""));

        // Re-writing the exact opened content (explicit user action) remains lossless.
        write_authorized_project_archive(&opened.path, &opened.content, &auth).unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), future_archive);

        // Corrupt or schema-envelope-invalid writes are rejected without touching the file.
        let err = write_authorized_project_archive(&opened.path, "{not-json", &auth).unwrap_err();
        assert!(err.contains("Invalid JSON"));
        let missing_shots = r#"{"id":"proj-1","version":"1.0.0"}"#;
        let err = write_authorized_project_archive(&opened.path, missing_shots, &auth).unwrap_err();
        assert!(err.contains("shots"));
        assert_eq!(fs::read_to_string(&target).unwrap(), future_archive);
    }

    #[test]
    fn enforces_25_mib_utf8_byte_limit_for_reads_writes_and_picker_saves() {
        let dir = tempdir().unwrap();
        let target = dir.path().join("limit.zsx.json");
        let auth = AuthorizedPathsState::default();
        let dialog = StubDialog {
            open_result: Some(target.clone()),
            save_result: Some(target.clone()),
        };

        // Multi-byte UTF-8: fewer than 25 MiB of characters but exactly 25 MiB of bytes.
        let prefix = r#"{"id":"proj-limit","version":"0.1.0","shots":[],"note":""#;
        let suffix = r#""}"#;
        let budget = MAX_PROJECT_ARCHIVE_BYTES - prefix.len() - suffix.len();
        let three_byte_chars = budget / 3;
        let mut exact = String::from(prefix);
        exact.push_str(&"字".repeat(three_byte_chars));
        let remaining = budget - three_byte_chars * 3;
        exact.push_str(&"a".repeat(remaining));
        exact.push_str(suffix);
        assert_eq!(exact.len(), MAX_PROJECT_ARCHIVE_BYTES);
        assert!(exact.chars().count() < MAX_PROJECT_ARCHIVE_BYTES);

        let saved = pick_and_write_project_archive(&dialog, &auth, "limit", &exact)
            .unwrap()
            .expect("exact 25 MiB archive should be accepted");
        assert_eq!(fs::read_to_string(&target).unwrap().len(), MAX_PROJECT_ARCHIVE_BYTES);
        assert_eq!(
            read_authorized_project_archive(&saved, &auth).unwrap().len(),
            MAX_PROJECT_ARCHIVE_BYTES
        );

        // One extra UTF-8 byte exceeds the boundary and must leave the existing file untouched.
        let mut oversized = exact.clone();
        oversized.push('a');
        assert_eq!(oversized.len(), MAX_PROJECT_ARCHIVE_BYTES + 1);
        let write_err = write_authorized_project_archive(&saved, &oversized, &auth).unwrap_err();
        assert!(write_err.contains("25 MiB"));
        let pick_err =
            pick_and_write_project_archive(&dialog, &auth, "limit", &oversized).unwrap_err();
        assert!(pick_err.contains("25 MiB"));
        assert_eq!(fs::read_to_string(&target).unwrap().len(), MAX_PROJECT_ARCHIVE_BYTES);

        // Reading an oversized file on disk is rejected before UTF-8 decoding.
        fs::write(&target, &oversized).unwrap();
        let read_err = read_authorized_project_archive(&saved, &auth).unwrap_err();
        assert!(read_err.contains("25 MiB"));
    }

    #[test]
    fn rejects_non_utf8_files_and_preserves_existing_archive_on_failed_write() {
        let dir = tempdir().unwrap();
        let target = dir.path().join("utf8.zsx.json");
        let auth = AuthorizedPathsState::default();
        let dialog = StubDialog {
            open_result: Some(target.clone()),
            save_result: Some(target.clone()),
        };

        fs::write(&target, [0xff, 0xfe, 0xfd]).unwrap();
        let open_err = pick_and_read_project_archive(&dialog, &auth).unwrap_err();
        assert!(open_err.contains("UTF-8"));

        let valid = r#"{"id":"proj-1","version":"0.1.0","shots":[]}"#;
        let saved = pick_and_write_project_archive(&dialog, &auth, "utf8", valid)
            .unwrap()
            .expect("valid archive should save");
        let corrupt_err = write_authorized_project_archive(&saved, "{broken", &auth).unwrap_err();
        assert!(corrupt_err.contains("Invalid JSON"));
        assert_eq!(fs::read_to_string(&target).unwrap(), valid);
    }
}
