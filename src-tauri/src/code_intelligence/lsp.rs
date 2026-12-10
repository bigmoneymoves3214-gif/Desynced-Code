use crate::{store::Store, types::Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{path::Path, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    process::{ChildStdin, ChildStdout, Command},
};
use tokio_util::sync::CancellationToken;
#[derive(Clone, Serialize, Deserialize)]
pub struct Server {
    pub language: String,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
}
pub fn configure(store: &Store, value: Option<Value>) -> Result<Value> {
    if let Some(value) = value {
        let servers: Vec<Server> = serde_json::from_value(value).map_err(|e| e.to_string())?;
        if servers.len() > 8 {
            return Err("Configure at most eight language servers".into());
        }
        let mut seen = std::collections::HashSet::new();
        for s in &servers {
            if !matches!(
                s.language.as_str(),
                "c" | "cpp"
                    | "rust"
                    | "typescript"
                    | "typescriptreact"
                    | "javascriptreact"
                    | "python"
            ) || !seen.insert(&s.language)
                || s.command.trim().is_empty()
                || s.command.len() > 4096
                || s.args.len() > 32
                || s.args.iter().any(|a| a.len() > 4096)
            {
                return Err("Invalid or duplicate language server configuration".into());
            }
        }
        store.put("setting", "languageServers", &servers)?;
    }
    Ok(json!(store
        .optional::<Vec<Server>>("setting", "languageServers")?
        .unwrap_or_default()))
}
async fn send(input: &mut ChildStdin, value: Value) -> Result<()> {
    let body = value.to_string();
    input
        .write_all(format!("Content-Length: {}\r\n\r\n{}", body.len(), body).as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    input.flush().await.map_err(|e| e.to_string())
}
async fn receive<R: tokio::io::AsyncBufRead + Unpin>(output: &mut R) -> Result<Value> {
    let mut size = None;
    let mut header_bytes = 0;
    loop {
        let mut line = String::new();
        let n = output
            .take(8193)
            .read_line(&mut line)
            .await
            .map_err(|e| e.to_string())?;
        if n == 0 {
            return Err("Language server closed its output".into());
        }
        header_bytes += n;
        if header_bytes > 8192 {
            return Err("LSP headers exceed limit".into());
        }
        if line == "\r\n" || line == "\n" {
            break;
        }
        if let Some((name, value)) = line.split_once(':') {
            if name.eq_ignore_ascii_case("Content-Length") {
                if size.is_some() {
                    return Err("Duplicate LSP Content-Length".into());
                }
                size = Some(
                    value
                        .trim()
                        .parse::<usize>()
                        .map_err(|_| "Invalid LSP length")?,
                );
            }
        }
    }
    let n = size.ok_or("Missing LSP Content-Length")?;
    if n > 4 * 1024 * 1024 {
        return Err("LSP frame exceeds 4 MiB".into());
    }
    let mut body = vec![0; n];
    output
        .read_exact(&mut body)
        .await
        .map_err(|e| e.to_string())?;
    serde_json::from_slice(&body).map_err(|e| e.to_string())
}
async fn response(
    input: &mut ChildStdin,
    output: &mut BufReader<ChildStdout>,
    id: u64,
) -> Result<Value> {
    for _ in 0..2000 {
        let msg = receive(output).await?;
        if msg.get("method").is_some() {
            if let Some(request_id) = msg.get("id") {
                let result = match msg["method"].as_str() {
                    Some("workspace/configuration") => json!(msg["params"]["items"]
                        .as_array()
                        .map(|items| vec![Value::Null; items.len()])
                        .unwrap_or_default()),
                    Some("workspace/applyEdit") => {
                        json!({"applied":false,"failureReason":"This connection provides read-only navigation"})
                    }
                    _ => Value::Null,
                };
                send(
                    input,
                    json!({"jsonrpc":"2.0","id":request_id,"result":result}),
                )
                .await?;
            }
            continue;
        }
        if msg["id"] == id {
            if let Some(error) = msg.get("error") {
                return Err(format!(
                    "Language server error: {}",
                    error.to_string().chars().take(1000).collect::<String>()
                ));
            }
            return Ok(msg["result"].clone());
        }
    }
    Err("Language server sent too many messages without responding".into())
}
fn locations(root: &Path, result: Value) -> Value {
    let entries = match result {
        Value::Array(a) => a,
        Value::Null => vec![],
        v => vec![v],
    };
    let mut output = vec![];
    let mut omitted = 0;
    for entry in entries {
        let uri = entry["uri"].as_str().or(entry["targetUri"].as_str());
        let path = uri
            .and_then(|u| reqwest::Url::parse(u).ok())
            .and_then(|u| u.to_file_path().ok())
            .and_then(|p| p.canonicalize().ok());
        let Some(path) = path.filter(|p| p.starts_with(root)) else {
            omitted += 1;
            continue;
        };
        if output.len() >= 100 {
            omitted += 1;
            continue;
        }
        let range = if entry.get("range").is_some() {
            &entry["range"]
        } else {
            &entry["targetSelectionRange"]
        };
        if let (Some(line), Some(column)) = (
            range["start"]["line"].as_u64(),
            range["start"]["character"].as_u64(),
        ) {
            output.push(json!({"path":path.strip_prefix(root).unwrap_or(&path).to_string_lossy().replace('\\',"/"),"line":line+1,"column":column+1}));
        } else {
            omitted += 1;
        }
    }
    json!({"locations":output,"omitted":omitted,"note":"Semantic locations from the configured language server; line and UTF-16 column are 1-based. External-workspace locations are omitted. No matches may mean the project is still indexing or missing build configuration."})
}
pub async fn navigate(
    store: &Store,
    root: &Path,
    a: &Value,
    cancel: &CancellationToken,
) -> Result<Value> {
    let path = a["path"].as_str().ok_or("Missing path")?;
    let file = crate::tools::scoped_path(root, path)?;
    let (language, _) = super::language(&file).ok_or("Unsupported source language")?;
    let server=store.optional::<Vec<Server>>("setting","languageServers")?.unwrap_or_default().into_iter().find(|s|s.language==language).ok_or("Configure this language in Settings → Code intelligence first. AST tools remain available without a language server.")?;
    let method = match a["operation"].as_str() {
        Some("definition") => "textDocument/definition",
        Some("references") => "textDocument/references",
        _ => return Err("Choose definition or references".into()),
    };
    let text = super::read_source(root, path)?;
    let line = a["line"]
        .as_u64()
        .filter(|n| *n > 0)
        .ok_or("Line is 1-based")? as usize;
    let column = a["column"]
        .as_u64()
        .filter(|n| *n > 0)
        .ok_or("UTF-16 column is 1-based")? as usize;
    if text
        .lines()
        .nth(line - 1)
        .is_none_or(|s| column > s.encode_utf16().count() + 1)
    {
        return Err("Position lies outside the source file".into());
    }
    let uri = reqwest::Url::from_file_path(&file)
        .map_err(|_| "Invalid source URI")?
        .to_string();
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let root_uri = reqwest::Url::from_directory_path(&root)
        .map_err(|_| "Invalid workspace URI")?
        .to_string();
    let mut command = Command::new(&server.command);
    command
        .args(&server.args)
        .current_dir(&root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    #[cfg(unix)]
    command.process_group(0);
    let mut child = command
        .spawn()
        .map_err(|e| format!("Could not start {}: {e}", server.command))?;
    let pid = child.id();
    let mut input = child.stdin.take().ok_or("Missing server stdin")?;
    let mut output = BufReader::new(child.stdout.take().ok_or("Missing server stdout")?);
    let work = async {
        send(&mut input,json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"processId":std::process::id(),"rootUri":root_uri,"workspaceFolders":[{"uri":root_uri,"name":"Workspace"}],"capabilities":{"general":{"positionEncodings":["utf-16"]}}}})).await?;
        let initialized = response(&mut input, &mut output, 1).await?;
        if initialized["capabilities"]["positionEncoding"]
            .as_str()
            .is_some_and(|v| v != "utf-16")
        {
            return Err("Language server did not select UTF-16 positions".into());
        }
        send(
            &mut input,
            json!({"jsonrpc":"2.0","method":"initialized","params":{}}),
        )
        .await?;
        send(&mut input,json!({"jsonrpc":"2.0","method":"textDocument/didOpen","params":{"textDocument":{"uri":uri,"languageId":language,"version":1,"text":text}}})).await?;
        send(&mut input,json!({"jsonrpc":"2.0","id":2,"method":method,"params":{"textDocument":{"uri":uri},"position":{"line":line-1,"character":column-1},"context":{"includeDeclaration":true}}})).await?;
        let result = response(&mut input, &mut output, 2).await?;
        send(
            &mut input,
            json!({"jsonrpc":"2.0","id":3,"method":"shutdown","params":null}),
        )
        .await?;
        let _ = tokio::time::timeout(Duration::from_secs(2), response(&mut input, &mut output, 3))
            .await;
        let _ = send(&mut input, json!({"jsonrpc":"2.0","method":"exit"})).await;
        Ok(locations(&root, result))
    };
    let result = tokio::select! {_=cancel.cancelled()=>Err("Cancelled".into()),r=tokio::time::timeout(Duration::from_secs(45),work)=>r.unwrap_or_else(|_|Err("Language server timed out after 45 seconds; check server installation and project configuration".into()))};
    #[cfg(unix)]
    if let Some(pid) = pid {
        unsafe {
            libc::kill(-(pid as i32), libc::SIGKILL);
        }
    }
    #[cfg(windows)]
    if let Some(pid) = pid {
        let _ = Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .await;
    }
    let _ = child.kill().await;
    let _ = child.wait().await;
    result
}
#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn frames_are_utf8_and_bounded() {
        let body = json!({"result":"λ"}).to_string();
        let bytes = format!("Content-Length: {}\r\n\r\n{}", body.len(), body);
        assert_eq!(
            receive(&mut BufReader::new(bytes.as_bytes()))
                .await
                .unwrap()["result"],
            "λ"
        );
        assert!(receive(&mut BufReader::new(
            b"Content-Length: 99999999\r\n\r\n".as_slice()
        ))
        .await
        .is_err());
    }
    #[test]
    fn locations_filter_external_paths_and_convert_positions() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.rs");
        std::fs::write(&p, "").unwrap();
        let root = d.path().canonicalize().unwrap();
        let uri = reqwest::Url::from_file_path(p.canonicalize().unwrap()).unwrap();
        let result = locations(
            &root,
            json!([{"uri":uri.as_str(),"range":{"start":{"line":2,"character":3}}},{"uri":"https://example.com"}]),
        );
        assert_eq!(result["locations"][0]["line"], 3);
        assert_eq!(result["omitted"], 1);
    }
}

#[cfg(test)]
mod integration {
    use super::*;
    #[tokio::test]
    async fn fixture_handles_callbacks_and_cancellation() {
        let d = tempfile::tempdir().unwrap();
        let store = Store::open(&d.path().join("db")).unwrap();
        let script = d.path().join("server.mjs");
        std::fs::write(
            &script,
            include_str!("../../../tests/fixtures/lsp-server.mjs"),
        )
        .unwrap();
        std::fs::write(d.path().join("main.cpp"), "int target() { return 1; }\n").unwrap();
        let node = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("resources/uc")
            .join(if cfg!(windows) { "node.exe" } else { "node" });
        let args = json!({"path":"main.cpp","line":1,"column":5,"operation":"references"});
        configure(&store,Some(json!([{"language":"cpp","command":node,"args":[script.to_string_lossy(),"normal"]}]))).unwrap();
        let result = navigate(&store, d.path(), &args, &CancellationToken::new())
            .await
            .unwrap();
        assert_eq!(result["locations"][0]["column"], 5);
        configure(
            &store,
            Some(
                json!([{"language":"cpp","command":node,"args":[script.to_string_lossy(),"hang"]}]),
            ),
        )
        .unwrap();
        let cancel = CancellationToken::new();
        let trigger = cancel.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(300)).await;
            trigger.cancel();
        });
        let result = tokio::time::timeout(
            Duration::from_secs(5),
            navigate(&store, d.path(), &args, &cancel),
        )
        .await
        .unwrap();
        assert_eq!(result.unwrap_err(), "Cancelled");
    }
    #[tokio::test]
    async fn real_clangd_definition_when_installed() {
        // CI also exercises framing with a deterministic fixture; this checks the installed compiler service.
        let command = if cfg!(target_os = "macos") {
            "/usr/bin/clangd"
        } else {
            "clangd"
        };
        if Command::new(command)
            .arg("--version")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .await
            .is_err()
        {
            return;
        }
        let d = tempfile::tempdir().unwrap();
        let store = Store::open(&d.path().join("db")).unwrap();
        std::fs::write(
            d.path().join("main.cpp"),
            "int target() { return 1; }\nint main() { return target(); }\n",
        )
        .unwrap();
        configure(
            &store,
            Some(json!([{"language":"cpp","command":command,"args":["--background-index=false"]}])),
        )
        .unwrap();
        let result = navigate(
            &store,
            d.path(),
            &json!({"path":"main.cpp","line":2,"column":21,"operation":"definition"}),
            &CancellationToken::new(),
        )
        .await
        .unwrap();
        assert_eq!(result["locations"][0]["path"], "main.cpp");
        assert_eq!(result["locations"][0]["line"], 1);
    }
}
