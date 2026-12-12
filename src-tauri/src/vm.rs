//! Hyper-V / PowerShell Direct. Host availability is always checked natively.
use crate::{credentials, store::Store, tools::ProcessTreeGuard, types::*};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::process::Stdio;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::Command,
};
use tokio_util::sync::CancellationToken;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VmTarget {
    pub id: String,
    pub name: String,
    pub vm_id: String,
    pub username: String,
    pub enabled: bool,
    #[serde(default)]
    pub managed: bool,
    #[serde(default)]
    pub driver_lab: bool,
    #[serde(default)]
    pub storage_path: Option<String>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VmCreate {
    pub name: String,
    pub storage_directory: String,
    pub source_kind: String,
    pub source_path: String,
    pub memory_gib: u64,
    pub processors: u64,
    pub disk_gib: u64,
    #[serde(default)]
    pub switch_id: Option<String>,
    #[serde(default = "yes")]
    pub secure_boot: bool,
    #[serde(default = "yes")]
    pub virtual_tpm: bool,
    #[serde(default)]
    pub nested_virtualization: bool,
}
fn yes() -> bool {
    true
}
pub fn validate_create(c: &VmCreate) -> Result<()> {
    if c.name.trim().is_empty()
        || c.name.len() > 80
        || c.name
            .chars()
            .any(|ch| ch.is_control() || "\\/:*?\"<>|".contains(ch))
    {
        return Err("VM name must contain 1–80 ordinary filename characters".into());
    }
    if !matches!(c.source_kind.as_str(), "iso" | "vhdx") {
        return Err("Choose a Windows ISO or a powered-off Windows VHDX image".into());
    }
    if !(2..=128).contains(&c.memory_gib)
        || !(1..=64).contains(&c.processors)
        || !(32..=2048).contains(&c.disk_gib)
    {
        return Err("VM resources exceed supported bounds".into());
    }
    if c.storage_directory.trim().is_empty() || c.source_path.trim().is_empty() {
        return Err("Choose VM storage and Windows installation media/image".into());
    }
    if let Some(id) = c.switch_id.as_deref().filter(|id| !id.is_empty()) {
        uuid::Uuid::parse_str(id).map_err(|_| "Invalid Hyper-V switch identifier")?;
    }
    Ok(())
}
pub async fn create(store: &Store, config: VmCreate, cancel: CancellationToken) -> Result<Value> {
    if !enabled(store) {
        return Err("Enable Windows VM access first".into());
    }
    validate_create(&config)?;
    let creation_id = id();
    let mut payload = serde_json::to_value(&config).map_err(|e| e.to_string())?;
    payload["operation"] = json!("create");
    payload["creationId"] = json!(creation_id);
    store.put(
        "vmCreation",
        &creation_id,
        &json!({"id":creation_id,"config":config,"status":"creating","createdAt":now()}),
    )?;
    let result = host_request(payload, 600, cancel).await;
    match result {
        Ok(result) => {
            let target = VmTarget {
                id: creation_id.clone(),
                name: config.name,
                vm_id: result["vmId"]
                    .as_str()
                    .ok_or("Creation returned no VM identifier")?
                    .into(),
                username: String::new(),
                enabled: true,
                managed: true,
                driver_lab: true,
                storage_path: result["storagePath"].as_str().map(str::to_string),
            };
            validate_target(&target)?;
            store.put("vm", &target.id, &target)?;
            store.put("vmCreation",&creation_id,&json!({"id":creation_id,"status":"created","target":target,"installationRequired":config.source_kind=="iso"}))?;
            Ok(json!({"target":target,"installationRequired":config.source_kind=="iso"}))
        }
        Err(error) => {
            store.put("vmCreation",&creation_id,&json!({"id":creation_id,"status":"interrupted_or_failed","error":error,"config":config}))?;
            Err(error)
        }
    }
}
pub fn enabled(store: &Store) -> bool {
    cfg!(target_os = "windows")
        && store
            .get::<bool>("setting", "windowsVmEnabled")
            .unwrap_or(false)
}
pub fn schemas() -> Vec<ToolSchema> {
    let target =
        json!({"type":"string","description":"ID from vm_list, not a host path or executable"});
    vec![
 ("vm_list","List Windows VM targets explicitly enabled by the user",json!({}),vec![]),
 ("vm_start","Start a configured local Hyper-V VM",json!({"targetId":target.clone()}),vec!["targetId"]),
 ("vm_stop","Shut down a configured VM; force=true powers it off immediately",json!({"targetId":target.clone(),"force":{"type":"boolean"}}),vec!["targetId"]),
 ("vm_checkpoint","Create a Hyper-V checkpoint before guest changes",json!({"targetId":target.clone(),"name":{"type":"string","maxLength":120}}),vec!["targetId","name"]),
 ("vm_restore_checkpoint","Restore a named checkpoint on an enabled guest. This replaces guest state; collect evidence first.",json!({"targetId":target.clone(),"name":{"type":"string","maxLength":120}}),vec!["targetId","name"]),
 ("vm_upload_file","Copy a workspace file into the selected guest without executing it on the host",json!({"targetId":target.clone(),"sourcePath":{"type":"string"},"guestPath":{"type":"string"}}),vec!["targetId","sourcePath","guestPath"]),
 ("vm_upload_project","Copy a workspace directory to the guest. Excludes symlinks, .git, .desynced, common build/dependency directories and .env files. Bounded to 5000 files / 512 MiB. Reports skipped paths; inspect whether required package files were excluded.",json!({"targetId":target.clone(),"sourcePath":{"type":"string"},"guestPath":{"type":"string"}}),vec!["targetId","sourcePath","guestPath"]),
 ("vm_execute","Execute arbitrary PowerShell in an enabled Windows guest using its configured account. Build, test, install, inspect and manage guest resources. This is command access, not an interactive desktop.",json!({"targetId":target.clone(),"command":{"type":"string","maxLength":16000},"workingDirectory":{"type":"string"},"timeoutSeconds":{"type":"integer","minimum":1,"maximum":600}}),vec!["targetId","command"]),
 ("vm_read_file","Read a guest text file and its versionHash",json!({"targetId":target.clone(),"path":{"type":"string"}}),vec!["targetId","path"]),
 ("vm_write_file","Write a guest text file using its versionHash from vm_read_file, or 'missing' for a new file. Use vm_checkpoint for guest-wide recovery.",json!({"targetId":target,"path":{"type":"string"},"content":{"type":"string","maxLength":524288},"expectedHash":{"type":"string"}}),vec!["targetId","path","content","expectedHash"])
 ].into_iter().map(|(name,description,properties,required)|ToolSchema{name:name.into(),description:description.into(),input_schema:json!({"type":"object","properties":properties,"required":required,"additionalProperties":false})}).collect()
}
pub fn validate_target(target: &VmTarget) -> Result<()> {
    if target.id.is_empty()
        || target.name.trim().is_empty()
        || uuid::Uuid::parse_str(&target.vm_id).is_err()
    {
        return Err("Select a VM with a valid Hyper-V identifier".into());
    }
    Ok(())
}
pub fn validate_session_target(store: &Store, target: Option<&str>) -> Result<()> {
    if let Some(id) = target {
        if !enabled(store) {
            return Err("Windows VM access is disabled".into());
        }
        let t: VmTarget = store.get("vm", id)?;
        validate_target(&t)?;
        if !t.enabled || t.username.trim().is_empty() {
            return Err("Enable this guest and configure its account first".into());
        }
    }
    Ok(())
}
pub fn allowed_in_guest_session(tool: &str) -> bool {
    matches!(
        tool,
        "update_plan"
            | "repository_map"
            | "code_symbols"
            | "report_goal"
            | "request_user_input"
            | "consult_subagents"
            | "list_directory"
            | "read_file"
            | "search_files"
            | "search_contents"
            | "file_metadata"
    ) || tool.starts_with("computer_")
        || tool.starts_with("vm_")
        || tool.starts_with("lab_")
}
pub fn stage_project(
    root: &std::path::Path,
    relative: &str,
) -> Result<(tempfile::TempDir, u64, Vec<String>)> {
    let source = crate::tools::scoped_path(root, relative)?;
    if !source.is_dir() {
        return Err("Project upload source must be a workspace directory".into());
    }
    let staging = tempfile::tempdir().map_err(|e| e.to_string())?;
    let mut count = 0;
    let mut bytes = 0u64;
    let mut skipped = Vec::new();
    let excluded = |e: &walkdir::DirEntry| {
        let name = e.file_name().to_string_lossy();
        e.depth() > 0
            && (e.file_type().is_symlink()
                || matches!(
                    name.as_ref(),
                    ".git"
                        | ".desynced"
                        | "node_modules"
                        | "target"
                        | "dist"
                        | "build"
                        | ".next"
                        | ".ssh"
                        | ".DS_Store"
                )
                || name == ".env"
                || name.starts_with(".env."))
    };
    let mut walker = walkdir::WalkDir::new(&source)
        .follow_links(false)
        .into_iter();
    while let Some(item) = walker.next() {
        let entry = item.map_err(|e| e.to_string())?;
        let path = entry
            .path()
            .strip_prefix(&source)
            .map_err(|e| e.to_string())?;
        if excluded(&entry) {
            if skipped.len() < 100 {
                skipped.push(path.to_string_lossy().into_owned());
            }
            if entry.file_type().is_dir() {
                walker.skip_current_dir();
            }
            continue;
        }
        if entry.file_type().is_file() {
            let size = entry.metadata().map_err(|e| e.to_string())?.len();
            bytes = bytes
                .checked_add(size)
                .ok_or("Project upload size overflow")?;
            count += 1;
            if count > 5000 || bytes > 512 * 1024 * 1024 {
                return Err(
                    "Project upload exceeds 5000 files or 512 MiB; select a smaller directory"
                        .into(),
                );
            }
            let destination = staging.path().join(path);
            if let Some(parent) = destination.parent() {
                std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            std::fs::copy(entry.path(), destination).map_err(|e| e.to_string())?;
        }
    }
    if count == 0 {
        return Err("No transferable files in this directory".into());
    }
    Ok((staging, count, skipped))
}
fn redact(value: &mut Value, secret: &str) {
    if secret.is_empty() {
        return;
    }
    match value {
        Value::String(s) => *s = s.replace(secret, "[redacted]"),
        Value::Array(items) => items.iter_mut().for_each(|v| redact(v, secret)),
        Value::Object(map) => map.values_mut().for_each(|v| redact(v, secret)),
        _ => {}
    }
}
fn encoded_script() -> String {
    let bytes = BOOTSTRAP
        .encode_utf16()
        .flat_map(u16::to_le_bytes)
        .collect::<Vec<_>>();
    STANDARD.encode(bytes)
}
const BOOTSTRAP:&str="$ErrorActionPreference='Stop';[Console]::InputEncoding=New-Object System.Text.UTF8Encoding($false);[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false);$request=[Console]::In.ReadToEnd()|ConvertFrom-Json;$p=$request.payload;$guestSource=$request.guestBridge;$computerSource=$request.computerBridge;& ([ScriptBlock]::Create([string]$request.bridge))";
pub async fn host_request(
    payload: Value,
    timeout: u64,
    cancel: CancellationToken,
) -> Result<Value> {
    if !cfg!(target_os = "windows") {
        return Err("Windows VM access requires a Windows Hyper-V host".into());
    }
    let password = payload["password"].as_str().unwrap_or("").to_string();
    let mut command = Command::new("powershell.exe");
    command.env_remove("PSModulePath");
    command
        .args([
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-EncodedCommand",
            &encoded_script(),
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(target_os = "windows")]
    command.creation_flags(0x08000000);
    let mut child = command
        .spawn()
        .map_err(|_| "Could not launch Windows PowerShell")?;
    let _tree = ProcessTreeGuard(child.id().unwrap_or(0));
    let mut input = child.stdin.take().ok_or("Missing VM input pipe")?;
    let bytes=serde_json::to_vec(&json!({"bridge":include_str!("../../scripts/hyperv-host.ps1"),"guestBridge":include_str!("../../scripts/windows-guest.ps1"),"computerBridge":include_str!("../../scripts/windows-computer.ps1"),"payload":payload})).map_err(|e|e.to_string())?;
    let send = async {
        input
            .write_all(&bytes)
            .await
            .map_err(|_| "Could not send VM request")?;
        drop(input);
        Ok::<(), String>(())
    };
    tokio::select! {_=cancel.cancelled()=>return Err("VM request cancelled".into()),result=tokio::time::timeout(std::time::Duration::from_secs(15),send)=>result.map_err(|_|"VM input timed out")??}
    let stdout = child.stdout.take().ok_or("Missing VM output")?;
    let stderr = child.stderr.take().ok_or("Missing VM error pipe")?;
    let operation = async {
        let mut output = Vec::new();
        let mut errors = Vec::new();
        let mut stdout = stdout.take(2_500_001);
        let mut stderr = stderr.take(64_001);
        let (a, b) = tokio::join!(
            stdout.read_to_end(&mut output),
            stderr.read_to_end(&mut errors)
        );
        a.map_err(|_| "VM output read failed")?;
        b.map_err(|_| "VM error read failed")?;
        if output.len() > 2_500_000 || errors.len() > 64_000 {
            return Err("VM response exceeded output limits".to_string());
        }
        let status = child.wait().await.map_err(|e| e.to_string())?;
        let mut value:Value=serde_json::from_slice(&output).map_err(|_|"VM bridge did not return JSON. Check Windows PowerShell, Hyper-V and host privileges.".to_string())?;
        redact(&mut value, &password);
        if !status.success() || value.get("error").is_some() {
            let message = value["error"]
                .as_str()
                .unwrap_or("Hyper-V operation failed");
            return Err(if password.is_empty() {
                message.into()
            } else {
                message.replace(&password, "[redacted]")
            });
        }
        Ok(value)
    };
    tokio::select! {_=cancel.cancelled()=>Err("VM operation cancelled; guest commands may already have changed state".into()),result=tokio::time::timeout(std::time::Duration::from_secs(timeout.clamp(1,600)),operation)=>result.map_err(|_|"VM operation timed out; check the guest before retrying")?}
}
pub async fn computer_request(
    store: &Store,
    target_id: &str,
    session: &str,
    request: Value,
    cancel: CancellationToken,
) -> Result<Value> {
    validate_session_target(store, Some(target_id))?;
    let target: VmTarget = store.get("vm", target_id)?;
    let value=host_request(json!({"operation":"computer","vmId":target.vm_id,"username":target.username,"password":credentials::get(&format!("vm-{}",target.id))?,"computerRequest":request,"computerJobId":id(),"sessionId":session}),45,cancel).await?;
    if let Some(error) = value["error"].as_str() {
        return Err(error.into());
    }
    Ok(value)
}
pub async fn execute(
    store: &Store,
    call: &ToolCall,
    cancel: CancellationToken,
    sink: &EventSink,
    session: &str,
    workspace: Option<&std::path::Path>,
) -> Result<Value> {
    if !enabled(store) {
        return Err("Allow Agent for Windows VMs is disabled or this host is not Windows".into());
    }
    let targets = store.list::<VmTarget>("vm")?;
    if call.arguments["content"]
        .as_str()
        .is_some_and(|s| s.len() > 524288)
    {
        return Err("Guest file exceeds the 512 KiB limit".into());
    }
    if call.name == "vm_list" {
        let available = host_request(json!({"operation":"list"}), 30, cancel).await?;
        let machines = available
            .as_array()
            .ok_or("Hyper-V did not return an array")?;
        return Ok(json!(targets.iter().filter(|t|t.enabled).map(|t|json!({"targetId":t.id,"name":t.name,"vmId":t.vm_id,"state":machines.iter().find(|m|m["vmId"].as_str().is_some_and(|id|id.eq_ignore_ascii_case(&t.vm_id))).map(|m|m["state"].clone()).unwrap_or(json!("Unavailable"))})).collect::<Vec<_>>()));
    }
    let target_id = call.arguments["targetId"]
        .as_str()
        .ok_or("Missing targetId")?;
    let target = targets
        .iter()
        .find(|t| t.id == target_id && t.enabled)
        .ok_or("VM target is not enabled")?;
    validate_target(target)?;
    let op = match call.name.as_str() {
        "vm_start" => "start",
        "vm_stop" => "stop",
        "vm_checkpoint" => "checkpoint",
        "vm_restore_checkpoint" => "restore",
        "vm_upload_file" => "upload",
        "vm_upload_project" => "upload_project",
        "vm_execute" => "execute",
        "vm_read_file" => "read",
        "vm_write_file" => "write",
        _ => return Err("Unknown VM tool".into()),
    };
    let mut payload = call.arguments.clone();
    payload["operation"] = json!(op);
    payload["vmId"] = json!(target.vm_id);
    if matches!(
        op,
        "execute" | "read" | "write" | "upload" | "upload_project"
    ) {
        payload["username"] = json!(target.username);
        payload["password"] = json!(credentials::get(&format!("vm-{}", target.id))?);
    }
    let mut staging = None;
    let mut skipped = Vec::new();
    if op == "upload_project" {
        let root = workspace.ok_or("Uploads require a selected project")?;
        let (dir, count, omitted) = stage_project(
            root,
            call.arguments["sourcePath"]
                .as_str()
                .ok_or("Missing sourcePath")?,
        )?;
        payload["sourcePath"] = json!(dir.path().to_string_lossy());
        payload["fileCount"] = json!(count);
        skipped = omitted;
        staging = Some(dir);
    }
    if op == "upload" {
        let root = workspace.ok_or("Uploads require a selected project")?;
        let relative = call.arguments["sourcePath"]
            .as_str()
            .ok_or("Missing sourcePath")?;
        let source = crate::tools::scoped_path(root, relative)?;
        if !source.is_file()
            || source.metadata().map_err(|e| e.to_string())?.len() > 512 * 1024 * 1024
        {
            return Err("Upload requires a workspace file up to 512 MiB".into());
        }
        payload["sourcePath"] = json!(source.to_string_lossy());
    }
    let mut result = host_request(
        payload,
        call.arguments["timeoutSeconds"].as_u64().unwrap_or(120),
        cancel,
    )
    .await?;
    if staging.is_some() {
        result["skippedPaths"] = json!(skipped);
    }
    if let Some(text) = result["output"].as_str() {
        emit(
            sink,
            session,
            "terminal",
            json!({"channel":"vm","targetId":target.id,"text":text,"pid":0}),
        );
    }
    Ok(result)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn project_staging_omits_links_generated_data_and_environment_files() {
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir(root.path().join("src")).unwrap();
        std::fs::write(root.path().join("src/main.cpp"), "int main(){}").unwrap();
        std::fs::write(root.path().join(".env"), "KEY=private").unwrap();
        std::fs::create_dir(root.path().join("node_modules")).unwrap();
        std::fs::write(root.path().join("node_modules/ignored"), "generated").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink("/etc/passwd", root.path().join("outside")).unwrap();
        let (dir, count, skipped) = stage_project(root.path(), ".").unwrap();
        assert_eq!(count, 1);
        assert!(dir.path().join("src/main.cpp").is_file());
        assert!(!dir.path().join(".env").exists());
        assert!(!dir.path().join("outside").exists());
        assert!(skipped.contains(&".env".into()));
        assert!(stage_project(root.path(), "..").is_err());
    }
    #[test]
    fn creation_payload_roundtrip_and_resource_bounds() {
        let c:VmCreate=serde_json::from_value(json!({"name":"Lab","storageDirectory":"C:\\VMs","sourceKind":"iso","sourcePath":"C:\\Windows.iso","memoryGib":8,"processors":4,"diskGib":80,"switchId":null})).unwrap();
        assert!(validate_create(&c).is_ok());
        assert!(c.secure_boot && c.virtual_tpm);
        let mut bad = c.clone();
        bad.source_kind = "qcow2".into();
        assert!(validate_create(&bad).is_err());
        bad = c.clone();
        bad.name = "../escape".into();
        assert!(validate_create(&bad).is_err());
        bad = c.clone();
        bad.memory_gib = 0;
        assert!(validate_create(&bad).is_err());
        bad = c;
        bad.switch_id = Some("'; command".into());
        assert!(validate_create(&bad).is_err());
    }
    #[test]
    fn guest_scope_excludes_host_execution_even_when_approval_is_bypassed() {
        for name in [
            "execute_command",
            "write_file",
            "rename_file",
            "delete_file",
            "git_status",
            "mcp__server__run",
        ] {
            assert!(!crate::permissions::needs_approval(name, "bypass"));
            assert!(!allowed_in_guest_session(name), "{name}");
        }
        for name in [
            "read_file",
            "vm_upload_file",
            "vm_execute",
            "lab_run_driver",
        ] {
            assert!(allowed_in_guest_session(name));
        }
    }
    #[test]
    fn credential_redaction_covers_successful_nested_output() {
        let mut value = json!({"output":[{"text":"value secret-value"}],"name":"safe"});
        redact(&mut value, "secret-value");
        assert_eq!(value["output"][0]["text"], "value [redacted]");
    }
    #[test]
    fn vm_identifier_cannot_be_a_powershell_expression() {
        let t = VmTarget {
            id: "test".into(),
            name: "Test".into(),
            vm_id: "'; Write-Output injected".into(),
            username: "guest".into(),
            enabled: true,
            managed: false,
            driver_lab: false,
            storage_path: None,
        };
        assert!(validate_target(&t).is_err());
    }
    #[test]
    fn bridge_is_static_and_receives_secrets_only_from_stdin() {
        let data = STANDARD.decode(encoded_script()).unwrap();
        let units = data
            .as_chunks::<2>()
            .0
            .iter()
            .map(|b| u16::from_le_bytes([b[0], b[1]]))
            .collect::<Vec<_>>();
        let script = String::from_utf16(&units).unwrap();
        assert!(script.contains("[Console]::In.ReadToEnd()"));
        assert!(encoded_script().len() < 4000);
        let bridge = include_str!("../../scripts/hyperv-host.ps1");
        assert!(bridge.contains("-VMId $vm.Id -Credential $credential"));
        assert!(bridge.contains("$message.Replace([string]$p.password, '[redacted]')"));
    }
    #[tokio::test]
    async fn non_windows_host_does_not_simulate_vms() {
        if !cfg!(target_os = "windows") {
            assert!(
                host_request(json!({"operation":"list"}), 1, CancellationToken::new())
                    .await
                    .unwrap_err()
                    .contains("Windows")
            );
        }
    }
}
