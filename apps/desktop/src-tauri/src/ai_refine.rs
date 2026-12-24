//! Rust-side controlled AI refinement request for the desktop shell (B2).
//!
//! Security invariants:
//! - The `ai_refine` API key is read ONLY from the OS keychain inside Rust; it is never
//!   accepted from the WebView request, never returned in results/errors, and never logged.
//! - Only public https endpoints (or explicit localhost self-hosted endpoints) are allowed;
//!   private/link-local ranges are rejected to prevent SSRF.
//! - Raw model output is returned to the WebView only as a candidate; deterministic
//!   `@zsx/compiler` validation decides adoption.

use crate::keychain::{KeychainBackend, OsKeychainBackend};
use serde::{Deserialize, Serialize};
use std::time::Duration;

pub const AI_REFINE_PROVIDER: &str = "ai_refine";
const MAX_PROMPT_CHARS: usize = 60_000;
const DEFAULT_TIMEOUT_MS: u64 = 45_000;
const MAX_TIMEOUT_MS: u64 = 120_000;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopAiRefineRequest {
    pub base_url: String,
    pub model: String,
    pub system_prompt: String,
    pub user_prompt: String,
    #[serde(default)]
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DesktopAiRefineResult {
    pub content: String,
    pub model: String,
    pub status: u16,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DesktopAiRefineError {
    pub code: String,
    pub message: String,
}

impl std::fmt::Display for DesktopAiRefineError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

fn is_disallowed_upstream_host(hostname: &str) -> bool {
    let lower = hostname.trim().to_ascii_lowercase();
    if lower.is_empty() || lower == "0.0.0.0" || lower == "::" || lower == "::1" {
        return true;
    }
    if lower.ends_with(".localhost") || lower.ends_with(".local") || lower.ends_with(".internal") {
        return true;
    }
    if lower.starts_with("127.") || lower.starts_with("10.") || lower.starts_with("192.168.") {
        return true;
    }
    if lower.starts_with("169.254.") {
        return true;
    }
    if let Some(rest) = lower.strip_prefix("172.") {
        if let Some(second) = rest.split('.').next() {
            if let Ok(n) = second.parse::<u8>() {
                if (16..=31).contains(&n) {
                    return true;
                }
            }
        }
    }
    if lower.starts_with("fc") || lower.starts_with("fd") || lower.starts_with("fe80:") {
        return true;
    }
    false
}

/// Validates the configured upstream base URL. Allows https, plus explicit localhost http
/// only when the host is literally `localhost` (never private/link-local/metadata ranges).
pub fn validate_ai_refine_base_url(raw: &str) -> Result<String, DesktopAiRefineError> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err(DesktopAiRefineError {
            code: "invalid_endpoint".into(),
            message: "AI endpoint base URL is empty.".into(),
        });
    }
    let parsed = reqwest::Url::parse(trimmed).map_err(|_| DesktopAiRefineError {
        code: "invalid_endpoint".into(),
        message: "AI endpoint base URL is not a valid URL.".into(),
    })?;
    let host = parsed.host_str().unwrap_or("");
    match parsed.scheme() {
        "https" => {
            if is_disallowed_upstream_host(host) {
                return Err(DesktopAiRefineError {
                    code: "invalid_endpoint".into(),
                    message: "Private, link-local or loopback upstream hosts are not allowed over https.".into(),
                });
            }
        }
        "http" => {
            if !host.eq_ignore_ascii_case("localhost") {
                return Err(DesktopAiRefineError {
                    code: "invalid_endpoint".into(),
                    message: "Plain http is only allowed for localhost self-hosted endpoints.".into(),
                });
            }
        }
        _ => {
            return Err(DesktopAiRefineError {
                code: "invalid_endpoint".into(),
                message: "Only https endpoints are allowed.".into(),
            });
        }
    }
    if parsed.username() != "" || parsed.password().is_some() {
        return Err(DesktopAiRefineError {
            code: "invalid_endpoint".into(),
            message: "Credentials must not be embedded in the endpoint URL.".into(),
        });
    }
    if parsed.query().is_some() || parsed.fragment().is_some() {
        return Err(DesktopAiRefineError {
            code: "invalid_endpoint".into(),
            message: "Endpoint base URL must not include a query string or fragment.".into(),
        });
    }
    Ok(trimmed.to_string())
}

pub fn validate_ai_refine_request(req: &DesktopAiRefineRequest) -> Result<String, DesktopAiRefineError> {
    let base = validate_ai_refine_base_url(&req.base_url)?;
    if req.model.trim().is_empty() {
        return Err(DesktopAiRefineError {
            code: "invalid_request".into(),
            message: "Model name must not be empty.".into(),
        });
    }
    if req.system_prompt.trim().is_empty() || req.user_prompt.trim().is_empty() {
        return Err(DesktopAiRefineError {
            code: "invalid_request".into(),
            message: "System and user prompts must not be empty.".into(),
        });
    }
    if req.system_prompt.len() > MAX_PROMPT_CHARS || req.user_prompt.len() > MAX_PROMPT_CHARS {
        return Err(DesktopAiRefineError {
            code: "invalid_request".into(),
            message: "Prompt exceeds the controlled request size limit.".into(),
        });
    }
    Ok(base)
}

/// Builds the OpenAI-compatible chat completion payload (no key included).
pub fn build_ai_refine_payload(req: &DesktopAiRefineRequest) -> serde_json::Value {
    serde_json::json!({
        "model": req.model.trim(),
        "stream": false,
        "temperature": 0.4,
        "messages": [
            { "role": "system", "content": req.system_prompt },
            { "role": "user", "content": req.user_prompt }
        ]
    })
}

/// Extracts `choices[0].message.content` from an OpenAI-compatible response body.
pub fn extract_ai_refine_content(body: &serde_json::Value) -> Option<String> {
    let content = body
        .get("choices")?
        .as_array()?
        .first()?
        .get("message")?
        .get("content")?
        .as_str()?;
    Some(content.to_string())
}

/// Removes any occurrence of the secret from an error/message string.
pub fn scrub_secret(message: &str, secret: &str) -> String {
    if secret.is_empty() {
        return message.to_string();
    }
    message.replace(secret, "[redacted]")
}

/// Executes one controlled request using an injected transport closure.
/// The closure receives the bearer secret and the full URL; tests inject a fake transport.
pub fn execute_ai_refine_with<F>(
    keychain: &dyn KeychainBackend,
    req: &DesktopAiRefineRequest,
    transport: F,
) -> Result<DesktopAiRefineResult, DesktopAiRefineError>
where
    F: FnOnce(&str, &str, &serde_json::Value, Duration) -> Result<(u16, String), String>,
{
    let base = validate_ai_refine_request(req)?;
    let secret = keychain
        .get_api_key(AI_REFINE_PROVIDER)
        .map_err(|e| DesktopAiRefineError {
            code: "keychain_unavailable".into(),
            message: scrub_secret(&e.to_string(), ""),
        })?
        .ok_or_else(|| DesktopAiRefineError {
            code: "missing_api_key".into(),
            message: "No ai_refine API key is stored in the OS keychain. Open Settings to save one.".into(),
        })?;
    let secret = secret.trim().to_string();
    if secret.is_empty() {
        return Err(DesktopAiRefineError {
            code: "missing_api_key".into(),
            message: "Stored ai_refine API key is empty.".into(),
        });
    }
    let payload = build_ai_refine_payload(req);
    let url = format!("{base}/chat/completions");
    let timeout_ms = req.timeout_ms.unwrap_or(DEFAULT_TIMEOUT_MS).min(MAX_TIMEOUT_MS);
    let (status, raw_body) = transport(&secret, &url, &payload, Duration::from_millis(timeout_ms))
        .map_err(|e| DesktopAiRefineError {
            code: "transport_error".into(),
            message: scrub_secret(&e, &secret),
        })?;
    if !(200..300).contains(&status) {
        return Err(DesktopAiRefineError {
            code: "upstream_error".into(),
            message: scrub_secret(
                &format!("Upstream returned HTTP {status}: {}", raw_body.chars().take(300).collect::<String>()),
                &secret,
            ),
        });
    }
    let parsed: serde_json::Value = serde_json::from_str(&raw_body).map_err(|_| DesktopAiRefineError {
        code: "invalid_response".into(),
        message: "Upstream response is not valid JSON.".into(),
    })?;
    let content = extract_ai_refine_content(&parsed).ok_or_else(|| DesktopAiRefineError {
        code: "invalid_response".into(),
        message: "Upstream response did not include choices[0].message.content.".into(),
    })?;
    let safe_content = scrub_secret(&content, &secret);
    Ok(DesktopAiRefineResult {
        content: safe_content,
        model: req.model.trim().to_string(),
        status,
    })
}

fn reqwest_transport(
    secret: &str,
    url: &str,
    payload: &serde_json::Value,
    timeout: Duration,
) -> Result<(u16, String), String> {
    let client = reqwest::blocking::Client::builder()
        .timeout(timeout)
        .build()
        .map_err(|e| format!("Failed to build HTTP client: {e}"))?;
    let response = client
        .post(url)
        .header("Content-Type", "application/json")
        .header("Accept", "application/json")
        .bearer_auth(secret)
        .json(payload)
        .send()
        .map_err(|e| format!("Request failed: {e}"))?;
    let status = response.status().as_u16();
    let body = response.text().map_err(|e| format!("Failed reading response: {e}"))?;
    Ok((status, body))
}

/// Runs the controlled request off the async runtime using the OS keychain internally.
pub fn run_ai_refine_request(req: DesktopAiRefineRequest) -> Result<DesktopAiRefineResult, DesktopAiRefineError> {
    let keychain = OsKeychainBackend::new();
    execute_ai_refine_with(&keychain, &req, reqwest_transport)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::keychain::{validate_provider, KeychainError};
    use std::collections::HashMap;
    use std::sync::Mutex;

    struct MemoryKeychain(Mutex<HashMap<String, String>>);
    impl KeychainBackend for MemoryKeychain {
        fn set_api_key(&self, provider: &str, secret: &str) -> Result<(), KeychainError> {
            let p = validate_provider(provider)?;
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

    fn sample_request() -> DesktopAiRefineRequest {
        DesktopAiRefineRequest {
            base_url: "https://api.openai.com/v1".into(),
            model: "gpt-4o-mini".into(),
            system_prompt: "system".into(),
            user_prompt: "user".into(),
            timeout_ms: None,
        }
    }

    #[test]
    fn validates_endpoint_ssrf_and_request_bounds() {
        assert!(validate_ai_refine_base_url("https://api.openai.com/v1").is_ok());
        assert!(validate_ai_refine_base_url("http://localhost:11434/v1").is_ok());
        for bad in [
            "",
            "http://api.openai.com/v1",
            "https://127.0.0.1/v1",
            "https://10.0.0.5/v1",
            "https://192.168.1.10/v1",
            "https://169.254.169.254/latest",
            "https://172.16.0.1/v1",
            "https://api.openai.com/v1?x=1",
            "https://user:pass@api.openai.com/v1",
            "ftp://api.openai.com/v1",
        ] {
            assert!(validate_ai_refine_base_url(bad).is_err(), "expected rejection for {bad}");
        }
        let mut req = sample_request();
        req.model = "  ".into();
        assert_eq!(validate_ai_refine_request(&req).unwrap_err().code, "invalid_request");
    }

    #[test]
    fn key_never_returned_or_leaked_in_success_and_errors() {
        let kc = MemoryKeychain(Mutex::new(HashMap::new()));
        let secret = "sk-rust-secret-12345";
        kc.set_api_key(AI_REFINE_PROVIDER, secret).unwrap();
        let req = sample_request();

        // Success path: transport receives the secret but result only returns model content.
        let seen = Mutex::new(String::new());
        let result = execute_ai_refine_with(&kc, &req, |key, url, payload, _t| {
            assert_eq!(key, secret);
            assert_eq!(url, "https://api.openai.com/v1/chat/completions");
            assert_eq!(payload["model"], "gpt-4o-mini");
            *seen.lock().unwrap() = key.to_string();
            Ok((200, r#"{"choices":[{"message":{"content":"refined prompt"}}]}"#.to_string()))
        })
        .unwrap();
        assert_eq!(result.content, "refined prompt");
        assert_eq!(result.status, 200);
        let serialized = serde_json::to_string(&result).unwrap();
        assert!(!serialized.contains(secret));
        assert_eq!(seen.lock().unwrap().as_str(), secret);

        // Error path: upstream echoes the key; the returned error must scrub it.
        let err = execute_ai_refine_with(&kc, &req, |_key, _url, _payload, _t| {
            Err(format!("connection reset while using {secret}"))
        })
        .unwrap_err();
        assert_eq!(err.code, "transport_error");
        assert!(!err.to_string().contains(secret));
        assert!(err.to_string().contains("[redacted]"));

        // Content echoing the key is scrubbed before returning.
        let scrubbed = execute_ai_refine_with(&kc, &req, |_key, _url, _payload, _t| {
            Ok((
                200,
                serde_json::json!({"choices":[{"message":{"content": format!("oops {secret}")}}]})
                    .to_string(),
            ))
        })
        .unwrap();
        assert!(!scrubbed.content.contains(secret));
    }

    #[test]
    fn missing_key_fails_closed_without_plaintext_fallback() {
        let kc = MemoryKeychain(Mutex::new(HashMap::new()));
        let req = sample_request();
        let err = execute_ai_refine_with(&kc, &req, |_k, _u, _p, _t| {
            panic!("transport must not be called without a stored key");
        })
        .unwrap_err();
        assert_eq!(err.code, "missing_api_key");
    }

    #[test]
    fn non_2xx_upstream_is_reported_as_upstream_error() {
        let kc = MemoryKeychain(Mutex::new(HashMap::new()));
        kc.set_api_key(AI_REFINE_PROVIDER, "sk-x").unwrap();
        let req = sample_request();
        let err = execute_ai_refine_with(&kc, &req, |_k, _u, _p, _t| Ok((429, "rate limited".into())))
            .unwrap_err();
        assert_eq!(err.code, "upstream_error");
        assert!(err.message.contains("429"));
    }
}