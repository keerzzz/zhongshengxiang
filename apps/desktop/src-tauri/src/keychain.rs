//! OS Keychain bridge for ZhongShengXiang desktop shell (v0.2-beta).
//!
//! Security invariants:
//! - WebView can ONLY call set / has / delete; secrets are NEVER returned to WebView.
//! - Secrets are NEVER written to plaintext files, project JSON, env vars, argv, or logs.
//! - When the OS keychain service is unavailable, operations fail explicitly with a
//!   human-readable error and NEVER fall back to plaintext storage.
//!
//! Platform implementation status:
//! - Linux: implemented via `secret-tool` (stdin secret pipe).
//! - macOS: implemented via `security -i` interactive stdin (never puts secret in argv; pending macOS hardware signoff).
//! - Windows: Credential Manager via the Win32 adapter in `windows.rs`.

use std::fmt;
#[cfg(unix)]
use std::io::Write;
#[cfg(unix)]
use std::process::{Command, Stdio};

pub const KEYCHAIN_SERVICE_NAME: &str = "org.zhongshengxiang.desktop.keychain";

pub const ALLOWED_PROVIDERS: &[&str] = &[
    "ai_refine",
    "kling",
    "seedance",
    "hailuo",
    "vidu",
    "wan",
    "pixverse",
    "veo",
    "runway",
    "luma",
    "pika",
    "midjourney",
    "seedream",
    "nano_banana",
    "gpt_image",
    "flux",
    "qwen_image",
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum KeychainError {
    InvalidProvider(String),
    EmptySecret,
    Unavailable(String),
    BackendFailure(String),
}

impl fmt::Display for KeychainError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            KeychainError::InvalidProvider(p) => {
                write!(f, "Unsupported provider for keychain storage: '{p}'")
            }
            KeychainError::EmptySecret => write!(f, "API key secret must not be empty."),
            KeychainError::Unavailable(msg) => write!(
                f,
                "OS keychain is unavailable ({msg}). Plaintext fallback is disabled for security."
            ),
            KeychainError::BackendFailure(msg) => write!(f, "OS keychain operation failed: {msg}"),
        }
    }
}

impl std::error::Error for KeychainError {}

pub fn validate_provider(provider: &str) -> Result<&str, KeychainError> {
    let trimmed = provider.trim();
    if ALLOWED_PROVIDERS.contains(&trimmed) {
        Ok(trimmed)
    } else {
        Err(KeychainError::InvalidProvider(trimmed.to_string()))
    }
}

pub trait KeychainBackend: Send + Sync {
    fn set_api_key(&self, provider: &str, secret: &str) -> Result<(), KeychainError>;
    fn has_api_key(&self, provider: &str) -> Result<bool, KeychainError>;
    fn delete_api_key(&self, provider: &str) -> Result<(), KeychainError>;
    /// Internal-only read used by Rust-side controlled requests. NEVER exposed to the WebView.
    fn get_api_key(&self, provider: &str) -> Result<Option<String>, KeychainError>;
}

pub struct OsKeychainBackend;

impl OsKeychainBackend {
    pub fn new() -> Self {
        Self
    }
}

impl Default for OsKeychainBackend {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(target_os = "linux")]
impl KeychainBackend for OsKeychainBackend {
    fn set_api_key(&self, provider: &str, secret: &str) -> Result<(), KeychainError> {
        let provider = validate_provider(provider)?;
        if secret.trim().is_empty() {
            return Err(KeychainError::EmptySecret);
        }
        let label = format!("ZhongShengXiang API Key ({provider})");
        let mut child = Command::new("secret-tool")
            .args([
                "store",
                "--label",
                &label,
                "service",
                KEYCHAIN_SERVICE_NAME,
                "provider",
                provider,
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| KeychainError::Unavailable(format!("secret-tool not executable: {e}")))?;

        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(secret.as_bytes())
                .map_err(|e| KeychainError::BackendFailure(format!("failed writing secret stdin: {e}")))?;
        }
        let output = child
            .wait_with_output()
            .map_err(|e| KeychainError::BackendFailure(e.to_string()))?;
        if output.status.success() {
            Ok(())
        } else {
            Err(KeychainError::Unavailable("libsecret store failed".into()))
        }
    }

    fn has_api_key(&self, provider: &str) -> Result<bool, KeychainError> {
        let provider = validate_provider(provider)?;
        let output = Command::new("secret-tool")
            .args([
                "lookup",
                "service",
                KEYCHAIN_SERVICE_NAME,
                "provider",
                provider,
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .output()
            .map_err(|e| KeychainError::Unavailable(format!("secret-tool not executable: {e}")))?;

        if output.status.success() {
            // `secret-tool lookup` returns success only for a matching item.
            Ok(true)
        } else {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            if output.status.code() == Some(1) && stderr.is_empty() {
                Ok(false)
            } else {
                Err(KeychainError::Unavailable(if stderr.is_empty() {
                    "libsecret lookup failed".to_string()
                } else {
                    stderr
                }))
            }
        }
    }

    fn delete_api_key(&self, provider: &str) -> Result<(), KeychainError> {
        let provider = validate_provider(provider)?;
        let output = Command::new("secret-tool")
            .args([
                "clear",
                "service",
                KEYCHAIN_SERVICE_NAME,
                "provider",
                provider,
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .output()
            .map_err(|e| KeychainError::Unavailable(format!("secret-tool not executable: {e}")))?;

        if output.status.success() {
            Ok(())
        } else {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            Err(KeychainError::Unavailable(if stderr.is_empty() {
                "libsecret clear failed".to_string()
            } else {
                stderr
            }))
        }
    }

    fn get_api_key(&self, provider: &str) -> Result<Option<String>, KeychainError> {
        let provider = validate_provider(provider)?;
        let output = Command::new("secret-tool")
            .args([
                "lookup",
                "service",
                KEYCHAIN_SERVICE_NAME,
                "provider",
                provider,
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .output()
            .map_err(|e| KeychainError::Unavailable(format!("secret-tool not executable: {e}")))?;

        if output.status.success() {
            let mut secret = String::from_utf8_lossy(&output.stdout).into_owned();
            while secret.ends_with('\n') || secret.ends_with('\r') {
                secret.pop();
            }
            if secret.trim().is_empty() {
                Ok(None)
            } else {
                Ok(Some(secret))
            }
        } else {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            if output.status.code() == Some(1) && stderr.is_empty() {
                Ok(None)
            } else {
                Err(KeychainError::Unavailable(if stderr.is_empty() {
                    "libsecret lookup failed".to_string()
                } else {
                    stderr
                }))
            }
        }
    }
}

#[cfg(target_os = "macos")]
fn hex_encode_bytes(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

#[cfg(target_os = "macos")]
impl KeychainBackend for OsKeychainBackend {
    fn set_api_key(&self, provider: &str, secret: &str) -> Result<(), KeychainError> {
        let provider = validate_provider(provider)?;
        if secret.trim().is_empty() {
            return Err(KeychainError::EmptySecret);
        }
        // Pass secret via `security -i` interactive stdin (`-X <hex>`) so the secret NEVER appears in process argv.
        let hex_secret = hex_encode_bytes(secret.as_bytes());
        let stdin_cmd = format!(
            "add-generic-password -U -s {KEYCHAIN_SERVICE_NAME} -a {provider} -X {hex_secret}\n"
        );
        let mut child = Command::new("security")
            .arg("-i")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| KeychainError::Unavailable(format!("macOS security CLI unavailable: {e}")))?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(stdin_cmd.as_bytes())
                .map_err(|e| KeychainError::BackendFailure(format!("failed writing security stdin: {e}")))?;
        }
        let output = child
            .wait_with_output()
            .map_err(|e| KeychainError::BackendFailure(e.to_string()))?;
        if output.status.success() {
            Ok(())
        } else {
            Err(KeychainError::Unavailable("macOS keychain write failed".into()))
        }
    }

    fn has_api_key(&self, provider: &str) -> Result<bool, KeychainError> {
        let provider = validate_provider(provider)?;
        let output = Command::new("security")
            .args(["find-generic-password", "-s", KEYCHAIN_SERVICE_NAME, "-a", provider])
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .output()
            .map_err(|e| KeychainError::Unavailable(format!("macOS security CLI unavailable: {e}")))?;
        if output.status.success() {
            Ok(true)
        } else if output.status.code() == Some(44) {
            Ok(false)
        } else {
            Err(KeychainError::Unavailable(
                String::from_utf8_lossy(&output.stderr).trim().to_string(),
            ))
        }
    }

    fn delete_api_key(&self, provider: &str) -> Result<(), KeychainError> {
        let provider = validate_provider(provider)?;
        let output = Command::new("security")
            .args(["delete-generic-password", "-s", KEYCHAIN_SERVICE_NAME, "-a", provider])
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .output()
            .map_err(|e| KeychainError::Unavailable(format!("macOS security CLI unavailable: {e}")))?;
        if output.status.success() || output.status.code() == Some(44) {
            Ok(())
        } else {
            Err(KeychainError::Unavailable(
                String::from_utf8_lossy(&output.stderr).trim().to_string(),
            ))
        }
    }

    fn get_api_key(&self, provider: &str) -> Result<Option<String>, KeychainError> {
        let provider = validate_provider(provider)?;
        let output = Command::new("security")
            .args(["find-generic-password", "-s", KEYCHAIN_SERVICE_NAME, "-a", provider, "-w"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .output()
            .map_err(|e| KeychainError::Unavailable(format!("macOS security CLI unavailable: {e}")))?;
        if output.status.success() {
            let mut secret = String::from_utf8_lossy(&output.stdout).into_owned();
            while secret.ends_with('\n') || secret.ends_with('\r') {
                secret.pop();
            }
            if secret.trim().is_empty() {
                Ok(None)
            } else {
                Ok(Some(secret))
            }
        } else if output.status.code() == Some(44) {
            Ok(None)
        } else {
            Err(KeychainError::Unavailable(
                String::from_utf8_lossy(&output.stderr).trim().to_string(),
            ))
        }
    }
}


#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::Mutex;

    struct MemoryKeychain(Mutex<HashMap<String, String>>);

    impl KeychainBackend for MemoryKeychain {
        fn set_api_key(&self, provider: &str, secret: &str) -> Result<(), KeychainError> {
            let p = validate_provider(provider)?;
            if secret.trim().is_empty() {
                return Err(KeychainError::EmptySecret);
            }
            self.0.lock().unwrap().insert(p.to_string(), secret.to_string());
            Ok(())
        }
        fn has_api_key(&self, provider: &str) -> Result<bool, KeychainError> {
            let p = validate_provider(provider)?;
            Ok(self.0.lock().unwrap().contains_key(p))
        }
        fn delete_api_key(&self, provider: &str) -> Result<(), KeychainError> {
            let p = validate_provider(provider)?;
            self.0.lock().unwrap().remove(p);
            Ok(())
        }
        fn get_api_key(&self, provider: &str) -> Result<Option<String>, KeychainError> {
            let p = validate_provider(provider)?;
            Ok(self.0.lock().unwrap().get(p).cloned())
        }
    }

    struct UnavailableKeychain;

    impl KeychainBackend for UnavailableKeychain {
        fn set_api_key(&self, provider: &str, secret: &str) -> Result<(), KeychainError> {
            let _ = validate_provider(provider)?;
            if secret.trim().is_empty() {
                return Err(KeychainError::EmptySecret);
            }
            Err(KeychainError::Unavailable("dbus session absent".into()))
        }
        fn has_api_key(&self, provider: &str) -> Result<bool, KeychainError> {
            let _ = validate_provider(provider)?;
            Err(KeychainError::Unavailable("dbus session absent".into()))
        }
        fn delete_api_key(&self, provider: &str) -> Result<(), KeychainError> {
            let _ = validate_provider(provider)?;
            Err(KeychainError::Unavailable("dbus session absent".into()))
        }
        fn get_api_key(&self, provider: &str) -> Result<Option<String>, KeychainError> {
            let _ = validate_provider(provider)?;
            Err(KeychainError::Unavailable("dbus session absent".into()))
        }
    }

    #[test]
    fn keychain_set_has_delete_lifecycle_and_validation() {
        let kc = MemoryKeychain(Mutex::new(HashMap::new()));
        assert_eq!(kc.has_api_key("ai_refine").unwrap(), false);
        kc.set_api_key("ai_refine", "sk-test-secret-999").unwrap();
        assert_eq!(kc.has_api_key("ai_refine").unwrap(), true);
        kc.delete_api_key("ai_refine").unwrap();
        assert_eq!(kc.has_api_key("ai_refine").unwrap(), false);

        assert!(matches!(
            kc.set_api_key("kling", "   "),
            Err(KeychainError::EmptySecret)
        ));
        assert!(matches!(
            kc.set_api_key("unknown_provider", "sk-123"),
            Err(KeychainError::InvalidProvider(_))
        ));
    }

    #[test]
    fn unavailable_keychain_never_falls_back_to_plaintext_and_never_leaks_secret() {
        let kc = UnavailableKeychain;
        let secret = "sk-top-secret-never-log-me";
        let err = kc.set_api_key("veo", secret).unwrap_err();
        let display = err.to_string();
        assert!(display.contains("Plaintext fallback is disabled"));
        assert!(!display.contains(secret));
    }

    #[test]
    fn keychain_read_is_internal_and_returns_none_when_absent() {
        let kc = MemoryKeychain(Mutex::new(HashMap::new()));
        assert_eq!(kc.get_api_key("ai_refine").unwrap(), None);
        kc.set_api_key("ai_refine", "sk-internal-read").unwrap();
        assert_eq!(kc.get_api_key("ai_refine").unwrap().as_deref(), Some("sk-internal-read"));
        assert!(matches!(kc.get_api_key("bad"), Err(KeychainError::InvalidProvider(_))));
    }
}
