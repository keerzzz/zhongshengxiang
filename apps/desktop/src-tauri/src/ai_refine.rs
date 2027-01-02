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
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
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

fn ipv4_is_disallowed(ip: Ipv4Addr) -> bool {
    let octets = ip.octets();
    ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_unspecified()
        || ip.is_broadcast()
        || ip.is_multicast()
        || ip.is_documentation()
        // 100.64.0.0/10 carrier-grade NAT
        || (octets[0] == 100 && (octets[1] & 0xc0) == 64)
        // 198.18.0.0/15 benchmarking
        || (octets[0] == 198 && (octets[1] & 0xfe) == 18)
        || octets[0] == 0
}

fn ipv6_is_disallowed(ip: Ipv6Addr) -> bool {
    let segments = ip.segments();
    if ip.is_loopback() || ip.is_unspecified() || ip.is_multicast() {
        return true;
    }
    // Unique local addresses fc00::/7
    if (segments[0] & 0xfe00) == 0xfc00 {
        return true;
    }
    // Link-local fe80::/10
    if (segments[0] & 0xffc0) == 0xfe80 {
        return true;
    }
    // IPv4-mapped (::ffff:0:0/96) and IPv4-compatible (::/96) addresses.
    if segments[..5] == [0, 0, 0, 0, 0] && (segments[5] == 0xffff || segments[5] == 0) {
        let v4 = Ipv4Addr::new(
            (segments[6] >> 8) as u8,
            segments[6] as u8,
            (segments[7] >> 8) as u8,
            segments[7] as u8,
        );
        return ipv4_is_disallowed(v4);
    }
    // 6to4 (2002::/16) embeds an IPv4 address in the next 32 bits.
    if segments[0] == 0x2002 {
        let v4 = Ipv4Addr::new(
            (segments[1] >> 8) as u8,
            segments[1] as u8,
            (segments[2] >> 8) as u8,
            segments[2] as u8,
        );
        return ipv4_is_disallowed(v4);
    }
    false
}

/// Returns true when the host must not be contacted (loopback/private/link-local/ULA/metadata).
/// Handles both bracketed IPv6 literals (from `Url::host_str`) and plain hostnames.
fn is_disallowed_upstream_host(hostname: &str) -> bool {
    let trimmed = hostname.trim();
    // Any zone identifier (fe80::1%eth0) is rejected outright.
    if trimmed.contains('%') {
        return true;
    }
    let lower = trimmed
        .trim_start_matches('[')
        .trim_end_matches(']')
        .trim_end_matches('.')
        .to_ascii_lowercase();
    if lower.is_empty() || lower == "localhost" {
        return true;
    }
    if let Ok(ip) = lower.parse::<IpAddr>() {
        return match ip {
            IpAddr::V4(v4) => ipv4_is_disallowed(v4),
            IpAddr::V6(v6) => ipv6_is_disallowed(v6),
        };
    }
    if lower.ends_with(".localhost") || lower.ends_with(".local") || lower.ends_with(".internal") {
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
            if !host.eq_ignore_ascii_case("localhost") || host.contains('%') {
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

/// Check the raw service envelope here. Older desktop bridges only expose text and HTTP status.
pub fn extract_ai_refine_content(body: &serde_json::Value) -> Option<String> {
    let [choice] = body.get("choices")?.as_array()?.as_slice() else {
        return None;
    };
    let message = choice.get("message")?;
    for part in [body, choice, message] {
        let event = part["type"].as_str().unwrap_or_default().trim().to_ascii_lowercase();
        let event = event.strip_prefix("response.").unwrap_or(&event);
        if !part["error"].is_null()
            || !part["incomplete_details"].is_null()
            || !part["function_call"].is_null()
            || !(part["tool_calls"].is_null() || part["tool_calls"].as_array().is_some_and(Vec::is_empty))
            || !(part["refusal"].is_null() || part["refusal"] == false || part["refusal"] == "")
            || !(part["status"].is_null() || part["status"] == "completed")
            || !(part["finish_reason"].is_null() || part["finish_reason"] == "stop")
            || matches!(event, "error" | "failed" | "incomplete" | "cancelled" | "canceled"
                | "refusal" | "refusal.delta" | "refusal.done")
        {
            return None;
        }
    }
    let content = message.get("content")?.as_str()?;
    (!content.trim().is_empty()).then(|| content.to_string())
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
        .map_err(|_| DesktopAiRefineError {
            code: "keychain_unavailable".into(),
            message: "Could not read desktop refinement settings.".into(),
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
        .map_err(|_| DesktopAiRefineError {
            code: "transport_error".into(),
            message: "Refinement connection failed. Details [redacted].".into(),
        })?;
    if !(200..300).contains(&status) || status == 204 {
        return Err(DesktopAiRefineError {
            code: "upstream_error".into(),
            message: format!("Upstream returned HTTP {status}."),
        });
    }
    let parsed: serde_json::Value = serde_json::from_str(&raw_body).map_err(|_| DesktopAiRefineError {
        code: "invalid_response".into(),
        message: "Upstream response is not valid JSON.".into(),
    })?;
    let content = extract_ai_refine_content(&parsed).ok_or_else(|| DesktopAiRefineError {
        code: "invalid_response".into(),
        message: "The refinement response failed, was incomplete or did not contain valid text.".into(),
    })?;
    let safe_content = scrub_secret(&content, &secret);
    Ok(DesktopAiRefineResult {
        content: safe_content,
        model: req.model.trim().to_string(),
        status,
    })
}

fn build_ai_refine_http_client(timeout: Duration) -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .timeout(timeout)
        // Never follow redirects: a public endpoint must not bounce the request to an
        // internal/metadata address (SSRF) or downgrade https to http.
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| format!("Failed to build HTTP client: {e}"))
}

fn reqwest_transport(
    secret: &str,
    url: &str,
    payload: &serde_json::Value,
    timeout: Duration,
) -> Result<(u16, String), String> {
    let client = build_ai_refine_http_client(timeout)?;
    let response = client
        .post(url)
        .header("Content-Type", "application/json")
        .header("Accept", "application/json")
        .bearer_auth(secret)
        .json(payload)
        .send()
        .map_err(|e| format!("Request failed: {e}"))?;
    let status = response.status().as_u16();
    if !(200..300).contains(&status) || status == 204 {
        return Ok((status, String::new()));
    }
    let bytes = response.bytes().map_err(|_| "Failed reading response.")?;
    let body = std::str::from_utf8(&bytes).map_err(|_| "Invalid UTF-8 response.")?;
    Ok((status, body.to_owned()))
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
            "https://[::1]/v1",
            "https://[fc00::1]/v1",
            "https://[fd12:3456::1]/v1",
            "https://[fe80::1]/v1",
            "https://[fe80::1%25eth0]/v1",
            "https://[::ffff:127.0.0.1]/v1",
            "https://[::ffff:10.0.0.1]/v1",
            "https://[::ffff:169.254.169.254]/v1",
            "https://[2002:7f00:0001::1]/v1",
            "https://localhost/v1",
            "https://foo.localhost/v1",
            "https://metadata.google.internal/v1",
            "https://100.64.0.1/v1",
            "https://api.openai.com/v1?x=1",
            "https://user:pass@api.openai.com/v1",
            "ftp://api.openai.com/v1",
        ] {
            assert!(validate_ai_refine_base_url(bad).is_err(), "expected rejection for {bad}");
        }
        // Public IPv6 and IPv4 endpoints remain allowed.
        assert!(validate_ai_refine_base_url("https://[2606:4700:4700::1111]/v1").is_ok());
        assert!(validate_ai_refine_base_url("https://8.8.8.8/v1").is_ok());
        assert!(validate_ai_refine_base_url("http://localhost:11434/v1").is_ok());
        assert!(validate_ai_refine_base_url("http://127.0.0.1:11434/v1").is_err());
        assert!(validate_ai_refine_base_url("http://[::1]:11434/v1").is_err());
        assert!(is_disallowed_upstream_host("[::1]"));
        assert!(is_disallowed_upstream_host("[fe80::1]"));
        assert!(is_disallowed_upstream_host("[::ffff:127.0.0.1]"));
        assert!(!is_disallowed_upstream_host("[2606:4700:4700::1111]"));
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
    fn a_failed_or_partial_completion_cannot_become_a_desktop_candidate() {
        let kc = MemoryKeychain(Mutex::new(HashMap::new()));
        kc.set_api_key(AI_REFINE_PROVIDER, "fixture-only").unwrap();
        let req = sample_request();
        let complete = serde_json::json!({
            "choices": [{"message": {"content": "private draft"}, "finish_reason": "stop"}]
        });
        for (pointer, value) in [
            ("/status", "failed"),
            ("/status", "cancelled"),
            ("/status", "incomplete"),
            ("/status", "unknown_state"),
            ("/type", "response.failed"),
            ("/error", "failure"),
            ("/finish_reason", "length"),
            ("/choices/0/error", "failure"),
            ("/choices/0/finish_reason", "length"),
            ("/choices/0/finish_reason", "content_filter"),
            ("/choices/0/finish_reason", "tool_calls"),
            ("/choices/0/message/refusal", "declined"),
            ("/choices/0/message/content", "  "),
        ] {
            let mut body = complete.clone();
            let (parent, field) = pointer.rsplit_once('/').unwrap();
            body.pointer_mut(parent).unwrap()[field] = value.into();
            let result = execute_ai_refine_with(&kc, &req, |_, _, _, _| Ok((200, body.to_string())));
            assert!(result.is_err(), "accepted {pointer} = {value}");
            let err = result.unwrap_err();
            assert_eq!(err.code, "invalid_response");
            assert!(!err.message.contains("private draft"));
        }
    }

    #[test]
    fn response_must_be_a_single_text_completion_without_tool_actions() {
        use serde_json::json;
        let message = json!({"content": "a visible draft"});
        let choice = json!({"message": message});
        for body in [
            json!({"choices": [choice, choice]}),
            json!({"choices": [{"message": {"content": ["not", "text"]}}]}),
            json!({"choices": [{"message": {"content": "partial", "tool_calls": [{}]}}]}),
            json!({"choices": [{"message": {"content": "partial", "function_call": {}}}]}),
            json!({"choices": [choice], "incomplete_details": {"reason": "length"}}),
            json!({"choices": [choice], "type": "response.refusal.done"}),
            json!({"choices": [{"message": message, "status": "in_progress"}]}),
        ] {
            assert_eq!(extract_ai_refine_content(&body), None);
        }
        assert_eq!(
            extract_ai_refine_content(&json!({"choices": [choice], "tool_calls": []})),
            Some("a visible draft".to_string())
        );
    }

    #[test]
    fn complete_and_legacy_responses_preserve_creative_text_and_the_bridge_shape() {
        let kc = MemoryKeychain(Mutex::new(HashMap::new()));
        kc.set_api_key(AI_REFINE_PROVIDER, "fixture-only").unwrap();
        let req = sample_request();
        for complete in [true, false] {
            let mut body = serde_json::json!({
                "choices": [{"message": {"content": "failed, incomplete, 纸灯", "refusal": null}}]
            });
            if complete {
                body["status"] = "completed".into();
                body["choices"][0]["finish_reason"] = "stop".into();
            }
            let result = execute_ai_refine_with(&kc, &req, |_, _, payload, _| {
                assert_eq!(payload["stream"], false);
                Ok((200, body.to_string()))
            }).unwrap();
            assert_eq!(serde_json::to_value(result).unwrap(), serde_json::json!({
                "model": req.model, "content": "failed, incomplete, 纸灯", "status": 200
            }));
        }
    }

    #[test]
    fn http_errors_do_not_forward_the_upstream_body_to_the_webview() {
        let kc = MemoryKeychain(Mutex::new(HashMap::new()));
        kc.set_api_key(AI_REFINE_PROVIDER, "fixture-only").unwrap();
        let err = execute_ai_refine_with(&kc, &sample_request(), |_, _, _, _| {
            Ok((503, "private project text".into()))
        }).unwrap_err();
        assert_eq!(err.code, "upstream_error");
        assert!(err.message.contains("503"));
        assert!(!err.message.contains("private project text"));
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

    #[test]
    fn http_client_never_follows_redirects() {
        use std::io::{Read, Write};
        use std::net::TcpListener;
        use std::thread;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = thread::spawn(move || {
            // First connection: return a 302 to an internal address; the client must not follow.
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0u8; 1024];
            let _ = stream.read(&mut buf);
            stream
                .write_all(b"HTTP/1.1 302 Found\r\nLocation: http://169.254.169.254/latest/meta-data\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                .unwrap();
            stream.flush().unwrap();
        });
        let client = build_ai_refine_http_client(Duration::from_secs(5)).unwrap();
        let response = client
            .post(format!("http://{addr}/chat/completions"))
            .bearer_auth("sk-test")
            .json(&serde_json::json!({"model": "m"}))
            .send()
            .unwrap();
        assert_eq!(response.status().as_u16(), 302);
        handle.join().unwrap();
    }
}
