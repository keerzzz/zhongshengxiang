//! Windows-only adapters. The shared Rust command layer owns file authorization and I/O.
use crate::keychain::{validate_provider, KeychainBackend, KeychainError, OsKeychainBackend, KEYCHAIN_SERVICE_NAME};
use crate::project_io::{sanitize_suggested_filename, NativeFileDialog, OsFileDialog};
use std::path::PathBuf;
use windows_sys::Win32::{
    Foundation::{GetLastError, ERROR_NOT_FOUND},
    Security::Credentials::*,
    UI::Controls::Dialogs::*,
};

impl NativeFileDialog for OsFileDialog {
    fn pick_open_archive(&self) -> Result<Option<PathBuf>, String> {
        pick(None)
    }
    fn pick_save_archive(&self, suggested_name: &str) -> Result<Option<PathBuf>, String> {
        pick(Some(sanitize_suggested_filename(suggested_name)))
    }
}

fn pick(suggested: Option<String>) -> Result<Option<PathBuf>, String> {
    let mut path = vec![0u16; 32_768];
    if let Some(name) = &suggested {
        let wide: Vec<_> = name.encode_utf16().collect();
        if wide.len() >= path.len() {
            return Err("Suggested project name is too long.".into());
        }
        path[..wide.len()].copy_from_slice(&wide);
    }
    let filter: Vec<_> = "ZhongShengXiang (*.zsx.json)\0*.zsx.json\0\0".encode_utf16().collect();
    let mut dialog = OPENFILENAMEW {
        lStructSize: std::mem::size_of::<OPENFILENAMEW>() as u32,
        lpstrFilter: filter.as_ptr(),
        lpstrFile: path.as_mut_ptr(),
        nMaxFile: path.len() as u32,
        Flags: OFN_EXPLORER | OFN_NOCHANGEDIR | OFN_PATHMUSTEXIST | OFN_HIDEREADONLY
            | if suggested.is_some() { OFN_OVERWRITEPROMPT } else { OFN_FILEMUSTEXIST },
        ..Default::default()
    };
    // SAFETY: the filter is double-NUL terminated. Both buffers live through this synchronous call.
    let selected = unsafe {
        if suggested.is_some() { GetSaveFileNameW(&mut dialog) } else { GetOpenFileNameW(&mut dialog) }
    };
    if selected == 0 {
        // SAFETY: this thread just returned from the common dialog API.
        let error = unsafe { CommDlgExtendedError() };
        return if error == 0 { Ok(None) } else { Err(format!("File dialog failed ({error}).")) };
    }
    let len = path.iter().position(|&c| c == 0).ok_or("Invalid project path.")?;
    let path = String::from_utf16(&path[..len]).map_err(|_| "Invalid Unicode project path.")?;
    Ok(Some(PathBuf::from(path)))
}

fn target(provider: &str) -> Result<Vec<u16>, KeychainError> {
    let provider = validate_provider(provider)?;
    Ok(format!("{KEYCHAIN_SERVICE_NAME}/{provider}\0").encode_utf16().collect())
}

fn credential_result(result: i32) -> Result<bool, KeychainError> {
    if result != 0 { return Ok(true); }
    // SAFETY: called immediately after the failing Win32 operation on the same thread.
    match unsafe { GetLastError() } {
        ERROR_NOT_FOUND => Ok(false),
        code => Err(KeychainError::Unavailable(format!("Credential Manager ({code})"))),
    }
}

impl KeychainBackend for OsKeychainBackend {
    fn set_api_key(&self, provider: &str, secret: &str) -> Result<(), KeychainError> {
        let mut name = target(provider)?;
        if secret.trim().is_empty() { return Err(KeychainError::EmptySecret); }
        if secret.len() > CRED_MAX_CREDENTIAL_BLOB_SIZE as usize {
            return Err(KeychainError::BackendFailure("API key is too long.".into()));
        }
        let credential = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: name.as_mut_ptr(),
            CredentialBlobSize: secret.len() as u32,
            CredentialBlob: secret.as_ptr().cast_mut(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..Default::default()
        };
        // SAFETY: CredWriteW only reads the supplied buffers, both live until it returns.
        if credential_result(unsafe { CredWriteW(&credential, 0) })? {
            Ok(())
        } else {
            Err(KeychainError::BackendFailure("Credential write failed.".into()))
        }
    }

    fn has_api_key(&self, provider: &str) -> Result<bool, KeychainError> {
        let name = target(provider)?;
        let mut credential = std::ptr::null_mut();
        // SAFETY: name is NUL terminated. Free the returned allocation without exposing its contents.
        unsafe {
            if !credential_result(CredReadW(name.as_ptr(), CRED_TYPE_GENERIC, 0, &mut credential))? {
                return Ok(false);
            }
            CredFree(credential.cast());
        }
        Ok(true)
    }

    fn delete_api_key(&self, provider: &str) -> Result<(), KeychainError> {
        let name = target(provider)?;
        // SAFETY: name is NUL terminated and remains valid until CredDeleteW returns.
        credential_result(unsafe { CredDeleteW(name.as_ptr(), CRED_TYPE_GENERIC, 0) })?;
        Ok(())
    }

    fn get_api_key(&self, provider: &str) -> Result<Option<String>, KeychainError> {
        let name = target(provider)?;
        let mut credential: *mut CREDENTIALW = std::ptr::null_mut();
        // SAFETY: name is NUL terminated. Windows allocates credential on success; we copy the
        // blob, wipe the temporary buffer and free the allocation before returning.
        unsafe {
            if !credential_result(CredReadW(name.as_ptr(), CRED_TYPE_GENERIC, 0, &mut credential))? {
                return Ok(None);
            }
            let cred = &*credential;
            let size = cred.CredentialBlobSize as usize;
            let secret = if size == 0 || cred.CredentialBlob.is_null() {
                None
            } else {
                let mut buf = std::slice::from_raw_parts(cred.CredentialBlob, size).to_vec();
                let mut text = String::from_utf8_lossy(&buf).into_owned();
                for byte in buf.iter_mut() {
                    *byte = 0;
                }
                while text.ends_with('\0') {
                    text.pop();
                }
                if text.trim().is_empty() { None } else { Some(text) }
            };
            CredFree(credential.cast());
            Ok(secret)
        }
    }
}
