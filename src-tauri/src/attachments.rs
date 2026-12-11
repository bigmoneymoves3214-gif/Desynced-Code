//! User-selected files are referenced in place inside the project, or copied into it.
use crate::{
    tools::scoped_path,
    types::{id, Result},
};
use serde_json::{json, Value};
use std::{
    fs,
    io::{Read, Write},
    path::Path,
};
const COPY_BYTES: u64 = 1024 * 1024 * 1024;
fn area(root: &Path) -> Result<std::path::PathBuf> {
    let path = scoped_path(root, ".desynced/attachments")?;
    fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    // Keep imported task data out of Git without modifying project ignore rules.
    let ignore = scoped_path(root, ".desynced/attachments/.gitignore")?;
    match fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(ignore)
    {
        Ok(mut f) => f.write_all(b"*\n").map_err(|e| e.to_string())?,
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => (),
        Err(e) => return Err(e.to_string()),
    }
    Ok(path)
}
fn describe(root: &Path, path: &Path, name: &str) -> Value {
    json!({"name":name,"path":path.strip_prefix(root).unwrap().to_string_lossy().replace('\\',"/"),"directory":path.is_dir()})
}
pub fn import(root: &Path, paths: &[String]) -> Result<Value> {
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let mut attachments = vec![];
    let mut warnings = vec![];
    for path in paths {
        let source = Path::new(path);
        let name = source
            .file_name()
            .ok_or("Select a named file or folder")?
            .to_string_lossy()
            .into_owned();
        let one = (|| -> Result<Value> {
            if fs::symlink_metadata(source)
                .map_err(|e| e.to_string())?
                .file_type()
                .is_symlink()
            {
                return Err("Symbolic links cannot be attached".into());
            }
            let source = source.canonicalize().map_err(|e| e.to_string())?;
            if let Ok(relative) = source.strip_prefix(&root) {
                let checked = scoped_path(&root, &relative.to_string_lossy())?;
                return Ok(describe(&root, &checked, &name));
            }
            let staging = tempfile::tempdir_in(area(&root)?).map_err(|e| e.to_string())?;
            let destination = staging.path().join(&name);
            let mut copied = 0u64;
            let mut entries = 0usize;
            let mut skipped = 0;
            for item in walkdir::WalkDir::new(&source)
                .follow_links(false)
                .into_iter()
                .filter_entry(|e| {
                    e.depth() == 0
                        || !matches!(
                            e.file_name().to_str(),
                            Some(".git" | "node_modules" | "target" | ".desynced")
                        )
                })
            {
                let item = item.map_err(|e| e.to_string())?;
                entries += 1;
                if entries > 10000 {
                    return Err("Folder has more than 10,000 entries. Add it as a project to reference it without copying.".into());
                }
                let relative = item
                    .path()
                    .strip_prefix(&source)
                    .map_err(|e| e.to_string())?;
                let target = if relative.as_os_str().is_empty() {
                    destination.clone()
                } else {
                    destination.join(relative)
                };
                if item.file_type().is_symlink() {
                    skipped += 1;
                    continue;
                }
                if item.file_type().is_dir() {
                    fs::create_dir_all(&target).map_err(|e| e.to_string())?;
                    continue;
                }
                if !item.file_type().is_file() {
                    skipped += 1;
                    continue;
                }
                if let Some(parent) = target.parent() {
                    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                }
                let mut input = fs::File::open(item.path())
                    .map_err(|e| e.to_string())?
                    .take(COPY_BYTES.saturating_sub(copied) + 1);
                let mut output = fs::File::create(&target).map_err(|e| e.to_string())?;
                copied += std::io::copy(&mut input, &mut output).map_err(|e| e.to_string())?;
                if copied > COPY_BYTES {
                    return Err("Attachment copy exceeds 1 GiB. Add its folder as a project to reference large files in place.".into());
                }
            }
            let saved = area(&root)?.join(id());
            fs::rename(staging.path(), &saved).map_err(|e| e.to_string())?;
            if source.is_dir() {
                warnings.push(format!("{name}: copied folder; dependency/build folders and repository metadata are excluded; {skipped} links or special files skipped."));
            }
            Ok(describe(&root, &saved.join(&name), &name))
        })();
        match one {
            Ok(value) => attachments.push(value),
            Err(e) => warnings.push(format!("{name}: {e}")),
        }
    }
    Ok(json!({"attachments":attachments,"warnings":warnings}))
}
pub fn upload(root: &Path, name: &str, encoded: &str) -> Result<Value> {
    use base64::Engine;
    if encoded.len() > 45 * 1024 * 1024 {
        return Err("Browser uploads are limited to 32 MiB per file. Use desktop drag-and-drop for larger files.".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|_| "Invalid attachment encoding")?;
    if bytes.len() > 32 * 1024 * 1024 {
        return Err("Browser upload exceeds 32 MiB".into());
    }
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let folder = area(&root)?.join(id());
    let relative = format!(
        ".desynced/attachments/{}/{}",
        folder.file_name().unwrap().to_string_lossy(),
        name.replace('\\', "/")
    );
    let target = scoped_path(&root, &relative)?;
    if !target.starts_with(&folder) || target == folder {
        return Err("Invalid attachment name".into());
    }
    fs::create_dir_all(target.parent().ok_or("Invalid attachment parent")?)
        .map_err(|e| e.to_string())?;
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&target)
        .map_err(|e| e.to_string())?;
    file.write_all(&bytes).map_err(|e| e.to_string())?;
    Ok(describe(&root, &target, name))
}
#[cfg(target_os = "macos")]
const MAC_CLIPBOARD_SCRIPT: &str = r#"ObjC.import('AppKit'); var p=$.NSPasteboard.generalPasteboard; var urls=p.readObjectsForClassesOptions($.NSArray.arrayWithObject($.NSURL), $()); var paths=[]; if(urls){ for(var i=0;i<urls.count;i++){var u=urls.objectAtIndex(i);if(u.isFileURL)paths.push(ObjC.unwrap(u.path));}} var t=ObjC.unwrap(p.stringForType($.NSPasteboardTypeString)); JSON.stringify({paths:paths,text:typeof t==='string'?t:''});"#;

/// Invoked only by a user paste gesture, never polled.
pub async fn clipboard() -> Result<Value> {
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut c = tokio::process::Command::new("/usr/bin/osascript");
        c.args(["-l", "JavaScript", "-e", MAC_CLIPBOARD_SCRIPT]);
        c
    };
    #[cfg(target_os = "windows")]
    {
        tokio::task::spawn_blocking(windows_clipboard)
            .await
            .map_err(|e| e.to_string())?
    }
    #[cfg(target_os = "macos")]
    {
        command.kill_on_drop(true);
        let out = tokio::time::timeout(std::time::Duration::from_secs(15), command.output())
            .await
            .map_err(|_| "Clipboard read timed out; try Paste again")?
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err("Could not read copied files from the system clipboard".into());
        }
        serde_json::from_slice(&out.stdout)
            .map_err(|_| "Clipboard returned invalid data".into())
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    Err("Native file clipboard is available on Mac and Windows".into())
}
#[cfg(target_os = "windows")]
fn windows_clipboard() -> Result<Value> {
    use std::ffi::c_void;
    #[link(name = "user32")]
    unsafe extern "system" {
        fn OpenClipboard(window: *mut c_void) -> i32;
        fn CloseClipboard() -> i32;
        fn GetClipboardData(format: u32) -> *mut c_void;
    }
    #[link(name = "shell32")]
    unsafe extern "system" {
        fn DragQueryFileW(drop: *mut c_void, index: u32, buffer: *mut u16, len: u32) -> u32;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GlobalLock(memory: *mut c_void) -> *mut c_void;
        fn GlobalUnlock(memory: *mut c_void) -> i32;
        fn GlobalSize(memory: *mut c_void) -> usize;
    }
    struct Clipboard;
    impl Drop for Clipboard {
        fn drop(&mut self) {
            unsafe {
                CloseClipboard();
            }
        }
    }
    // Clipboard handles remain owned by Windows. Keep them locked/open while reading.
    unsafe {
        if OpenClipboard(std::ptr::null_mut()) == 0 {
            return Err("Clipboard is busy. Try Paste again.".into());
        }
        let _clipboard = Clipboard;
        let drop = GetClipboardData(15); // CF_HDROP
        let mut paths = vec![];
        if !drop.is_null() {
            let count = DragQueryFileW(drop, u32::MAX, std::ptr::null_mut(), 0);
            if count > 10000 {
                return Err("Paste fewer than 10,000 paths at once".into());
            }
            for index in 0..count {
                let size = DragQueryFileW(drop, index, std::ptr::null_mut(), 0);
                if size > 32768 {
                    return Err("Clipboard path is too long".into());
                }
                let mut buffer = vec![0u16; size as usize + 1];
                let written = DragQueryFileW(drop, index, buffer.as_mut_ptr(), size + 1);
                paths.push(String::from_utf16_lossy(&buffer[..written as usize]));
            }
        }
        let mut text = String::new();
        if paths.is_empty() {
            let handle = GetClipboardData(13); // CF_UNICODETEXT
            if !handle.is_null() {
                let size = GlobalSize(handle);
                if size > 8 * 1024 * 1024 {
                    return Err("Clipboard text exceeds 8 MiB. Attach a file instead.".into());
                }
                let memory = GlobalLock(handle) as *const u16;
                if !memory.is_null() {
                    let units = std::slice::from_raw_parts(memory, size / 2);
                    let end = units.iter().position(|v| *v == 0).unwrap_or(units.len());
                    text = String::from_utf16_lossy(&units[..end]);
                    GlobalUnlock(handle);
                }
            }
        }
        Ok(json!({"paths":paths,"text":text}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn imports_preserve_bytes_and_folders_and_reference_workspace_files() {
        let root = tempfile::tempdir().unwrap();
        let external = tempfile::tempdir().unwrap();
        fs::create_dir(external.path().join("folder")).unwrap();
        fs::write(external.path().join("folder/a.bin"), [0, 255, 1]).unwrap();
        let value = import(
            root.path(),
            &[external
                .path()
                .join("folder")
                .to_string_lossy()
                .into_owned()],
        )
        .unwrap();
        let single = import(
            root.path(),
            &[external
                .path()
                .join("folder/a.bin")
                .to_string_lossy()
                .into_owned()],
        )
        .unwrap();
        assert_eq!(
            single["attachments"].as_array().unwrap().len(),
            1,
            "{single}"
        );
        let path = value["attachments"][0]["path"].as_str().unwrap();
        assert_eq!(
            fs::read(root.path().join(path).join("a.bin")).unwrap(),
            vec![0, 255, 1]
        );
        let again = import(
            root.path(),
            &[root.path().join(path).to_string_lossy().into_owned()],
        )
        .unwrap();
        assert_eq!(again["attachments"][0]["path"], path);
    }
    #[cfg(target_os = "macos")]
    #[tokio::test]
    async fn mac_clipboard_reads_files_and_text_from_an_isolated_pasteboard() {
        let d = tempfile::tempdir().unwrap();
        let file = d.path().join("notes.txt");
        fs::write(&file, "fixture").unwrap();
        for mode in ["files", "text"] {
            let mut setup =
                "var p=$.NSPasteboard.pasteboardWithUniqueName; p.clearContents; ".to_owned();
            if mode == "files" {
                setup.push_str(&format!("var a=$.NSMutableArray.array; a.addObject($.NSURL.fileURLWithPath({})); a.addObject($.NSURL.fileURLWithPath({})); p.writeObjects(a);",json!(file.to_string_lossy()),json!(d.path().to_string_lossy())));
            } else {
                setup.push_str("p.setStringForType('paste λ', $.NSPasteboardTypeString);");
            }
            let script = MAC_CLIPBOARD_SCRIPT
                .replace("var p=$.NSPasteboard.generalPasteboard;", &setup)
                .replace("JSON.stringify(", "var result=JSON.stringify(")
                + " p.releaseGlobally; result;";
            let output = tokio::process::Command::new("/usr/bin/osascript")
                .args(["-l", "JavaScript", "-e", &script])
                .output()
                .await
                .unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
            let value: Value = serde_json::from_slice(&output.stdout).unwrap();
            if mode == "files" {
                assert_eq!(
                    value["paths"],
                    json!([file.to_string_lossy(), d.path().to_string_lossy()])
                );
            } else {
                assert_eq!(value["text"], "paste λ");
                assert_eq!(value["paths"], json!([]));
            }
        }
    }
    #[cfg(target_os = "windows")]
    #[tokio::test]
    async fn windows_clipboard_reads_copied_files_and_unicode_text() {
        let d = tempfile::tempdir().unwrap();
        let file = d.path().join("notes.txt");
        fs::write(&file, "fixture").unwrap();
        for mode in ["files", "text"] {
            let mut command = tokio::process::Command::new("powershell.exe");
            command.env_remove("PSModulePath");
            command
                .env("DESYNCED_CLIP_FILE", &file)
                .env("DESYNCED_CLIP_DIR", d.path())
                .env("DESYNCED_CLIP_MODE", mode);
            command.args(["-NoProfile","-NonInteractive","-STA","-Command",r#"Add-Type -AssemblyName System.Windows.Forms; if($env:DESYNCED_CLIP_MODE -eq 'files') { $files=New-Object System.Collections.Specialized.StringCollection; [void]$files.Add($env:DESYNCED_CLIP_FILE); [void]$files.Add($env:DESYNCED_CLIP_DIR); [System.Windows.Forms.Clipboard]::SetFileDropList($files) } else { [System.Windows.Forms.Clipboard]::SetText(('paste ' + [char]0x03bb)) }"#]);
            command.kill_on_drop(true);
            let result = tokio::time::timeout(std::time::Duration::from_secs(30), command.output())
                .await
                .unwrap()
                .unwrap();
            assert!(
                result.status.success(),
                "{}",
                String::from_utf8_lossy(&result.stderr)
            );
            let value = clipboard().await.unwrap();
            if mode == "files" {
                assert_eq!(
                    value["paths"],
                    json!([file.to_string_lossy(), d.path().to_string_lossy()])
                );
            } else {
                assert_eq!(value["text"], "paste λ");
                assert_eq!(value["paths"], json!([]));
            }
        }
    }
    #[test]
    fn uploaded_names_cannot_escape() {
        let root = tempfile::tempdir().unwrap();
        assert!(upload(root.path(), "../../outside", "YQ==").is_err());
        let file = upload(root.path(), "folder/a.txt", "YQ==").unwrap();
        assert_eq!(
            fs::read(root.path().join(file["path"].as_str().unwrap())).unwrap(),
            b"a"
        );
    }
    #[cfg(unix)]
    #[test]
    fn links_are_not_imported() {
        let root = tempfile::tempdir().unwrap();
        let src = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink("/etc", src.path().join("link")).unwrap();
        let result = import(
            root.path(),
            &[src.path().join("link").to_string_lossy().into_owned()],
        )
        .unwrap();
        assert_eq!(result["attachments"].as_array().unwrap().len(), 0);
    }
}
