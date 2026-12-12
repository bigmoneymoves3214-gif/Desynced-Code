use crate::types::Result;
use serde_json::{json, Value};
use tauri::{Emitter, WebviewWindow};

fn emit(window: &WebviewWindow, id: &str, kind: &str, text: &str) {
    let _ = window.emit("dictation-event", json!({"id":id,"kind":kind,"text":text}));
}

pub fn action(window: WebviewWindow, action: &str, id: &str) -> Result<Value> {
    let id = uuid::Uuid::parse_str(id)
        .map_err(|_| "Invalid dictation request")?
        .to_string();
    match action {
        "dictation.start" => platform::start(window, id)?,
        "dictation.stop" | "dictation.cancel" => platform::stop(&id, action == "dictation.cancel")?,
        _ => return Err("Unknown dictation action".into()),
    };
    Ok(json!(true))
}

#[cfg(target_os = "macos")]
mod platform {
    use super::*;
    use std::{
        ffi::{c_char, CStr, CString},
        sync::Mutex,
    };
    static ACTIVE: Mutex<Option<(String, WebviewWindow)>> = Mutex::new(None);
    unsafe extern "C" {
        fn desynced_dictation_start(
            id: *const c_char,
            callback: extern "C" fn(*const c_char, *const c_char, *const c_char),
        );
        fn desynced_dictation_stop(id: *const c_char, cancel: bool);
    }
    extern "C" fn event(id: *const c_char, kind: *const c_char, text: *const c_char) {
        // The Objective-C caller supplies live, non-null UTF-8 strings for the duration of this call.
        let (id, kind, text) = unsafe {
            (
                CStr::from_ptr(id),
                CStr::from_ptr(kind),
                CStr::from_ptr(text),
            )
        };
        let (id, kind, text) = (
            id.to_string_lossy(),
            kind.to_string_lossy(),
            text.to_string_lossy(),
        );
        let Ok(mut active) = ACTIVE.lock() else {
            return;
        };
        let Some((_, window)) = active.as_ref().filter(|(owner, _)| *owner == id) else {
            return;
        };
        let window = window.clone();
        if matches!(kind.as_ref(), "end" | "error") {
            *active = None;
        }
        drop(active);
        emit(&window, &id, &kind, &text);
    }
    pub fn start(window: WebviewWindow, id: String) -> Result<()> {
        let mut active = ACTIVE.lock().map_err(|e| e.to_string())?;
        if active.is_some() {
            return Err("Dictation is already active".into());
        }
        let token = CString::new(id.as_str()).map_err(|_| "Invalid dictation request")?;
        *active = Some((id, window));
        unsafe { desynced_dictation_start(token.as_ptr(), event) };
        Ok(())
    }
    pub fn stop(id: &str, cancel: bool) -> Result<()> {
        let active = ACTIVE.lock().map_err(|e| e.to_string())?;
        if active.as_ref().is_some_and(|(owner, _)| owner == id) {
            let token = CString::new(id).map_err(|_| "Invalid dictation request")?;
            unsafe { desynced_dictation_stop(token.as_ptr(), cancel) };
        }
        Ok(())
    }
}

#[cfg(target_os = "windows")]
mod platform {
    use super::*;
    use base64::{engine::general_purpose::STANDARD, Engine};
    use std::{process::Stdio, sync::Mutex, time::Duration};
    use tokio::{
        io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
        process::Command,
        sync::mpsc,
    };

    type Signal = mpsc::UnboundedSender<bool>;
    static ACTIVE: Mutex<Option<(String, Signal)>> = Mutex::new(None);

    pub fn start(window: WebviewWindow, id: String) -> Result<()> {
        let mut active = ACTIVE.lock().map_err(|e| e.to_string())?;
        if active.is_some() {
            return Err("Dictation is already active".into());
        }
        let (tx, rx) = mpsc::unbounded_channel();
        *active = Some((id.clone(), tx));
        tauri::async_runtime::spawn(async move {
            let result = listen(&window, &id, rx).await;
            if let Ok(mut active) = ACTIVE.lock() {
                *active = None;
            }
            match result {
                Ok(()) => emit(&window, &id, "end", ""),
                Err(error) => emit(&window, &id, "error", &error),
            }
        });
        Ok(())
    }

    async fn listen(
        window: &WebviewWindow,
        id: &str,
        mut signals: mpsc::UnboundedReceiver<bool>,
    ) -> Result<()> {
        let script = include_str!("../native/dictation.ps1");
        let encoded = STANDARD.encode(
            script
                .encode_utf16()
                .flat_map(u16::to_le_bytes)
                .collect::<Vec<_>>(),
        );
        let system =
            std::env::var_os("SystemRoot").ok_or("Windows system directory unavailable")?;
        let executable = std::path::PathBuf::from(system)
            .join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
        let mut child = Command::new(executable)
            .args(["-NoProfile", "-NonInteractive", "-EncodedCommand", &encoded])
            .creation_flags(0x0800_0000)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .map_err(|_| "Could not start Windows speech recognition")?;
        let mut stdin = child.stdin.take().ok_or("No speech input channel")?;
        let mut lines =
            BufReader::new(child.stdout.take().ok_or("No speech output channel")?).lines();
        let deadline = tokio::time::sleep(Duration::from_secs(120));
        tokio::pin!(deadline);
        let mut stopping = false;
        loop {
            tokio::select! {
                signal = signals.recv() => {
                    if signal != Some(false) { return Ok(()); }
                    if !stopping {
                        stopping = true;
                        stdin.write_all(b"stop\n").await.map_err(|_| "Speech recognition stopped")?;
                        deadline.as_mut().reset(tokio::time::Instant::now() + Duration::from_secs(5));
                    }
                }
                _ = &mut deadline => {
                    if stopping { return Ok(()); }
                    stopping = true;
                    stdin.write_all(b"stop\n").await.map_err(|_| "Speech recognition stopped")?;
                    deadline.as_mut().reset(tokio::time::Instant::now() + Duration::from_secs(5));
                }
                line = lines.next_line() => {
                    let Some(line) = line.map_err(|_| "Could not read speech recognition output")? else { break };
                    if line == "ready" { emit(window, id, "ready", ""); }
                    else if let Some(value) = line.strip_prefix("text ") {
                        if let Ok(value) = STANDARD.decode(value) {
                            if let Ok(text) = String::from_utf8(value) { emit(window, id, "text", &text); }
                        }
                    } else if line == "error" {
                        return Err("Windows speech recognition could not start. Check microphone access and install speech recognition for your language. You can also use Windows + H.".into());
                    }
                }
            }
        }
        if child.wait().await.is_ok_and(|status| status.success()) {
            Ok(())
        } else {
            Err("Windows speech recognition stopped. You can also use Windows + H.".into())
        }
    }

    pub fn stop(id: &str, cancel: bool) -> Result<()> {
        if let Some((_, signal)) = ACTIVE
            .lock()
            .map_err(|e| e.to_string())?
            .as_ref()
            .filter(|(owner, _)| owner == id)
        {
            let _ = signal.send(cancel);
        }
        Ok(())
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
mod platform {
    use super::*;
    pub fn start(_: WebviewWindow, _: String) -> Result<()> {
        Err("Native dictation is available on macOS and Windows".into())
    }
    pub fn stop(_: &str, _: bool) -> Result<()> {
        Ok(())
    }
}
