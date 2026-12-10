//! Official Rust MCP SDK handles negotiation, sessions and transport framing.
use crate::{credentials, providers::validate_endpoint, types::*};
use rmcp::{
    model::CallToolRequestParam,
    service::{RoleClient, RunningService},
    transport::{
        streamable_http_client::StreamableHttpClientTransportConfig, StreamableHttpClientTransport,
        TokioChildProcess,
    },
    ServiceExt,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{BTreeMap, HashMap},
    sync::Arc,
};
use tokio::{process::Command, sync::Mutex};
use tokio_util::sync::CancellationToken;
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerConfig {
    pub id: String,
    pub name: String,
    pub transport: String,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    pub url: String,
    #[serde(default)]
    pub env_refs: BTreeMap<String, String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    #[serde(default)]
    pub builtin: bool,
    #[serde(default)]
    pub auto_connect: bool,
    #[serde(default)]
    pub working_directory: Option<String>,
    #[serde(default)]
    pub use_auth: bool,
    pub enabled: bool,
}
struct Connection {
    service: RunningService<RoleClient, ()>,
    tools: Vec<ToolSchema>,
}
#[derive(Default)]
pub struct McpManager {
    connections: Mutex<HashMap<String, Arc<Connection>>>,
    connection_locks: Mutex<HashMap<String, Arc<Mutex<()>>>>,
}
impl McpManager {
    pub async fn connect(&self, c: &ServerConfig) -> Result<Vec<ToolSchema>> {
        if !c.enabled {
            return Err("Server is disabled".into());
        }
        if c.id.is_empty()
            || !c
                .id
                .chars()
                .all(|ch| ch.is_ascii_alphanumeric() || ch == '-')
        {
            return Err("Server ID must contain only letters, digits and hyphens".into());
        }
        // Bootstrap reconnect and the settings/agent paths can race. Keep one
        // transport (and one approved Chrome connection) per saved server.
        let lock = self
            .connection_locks
            .lock()
            .await
            .entry(c.id.clone())
            .or_default()
            .clone();
        let _guard = lock.lock().await;
        if let Some(existing) = self.connections.lock().await.get(&c.id) {
            if !existing.service.peer().is_transport_closed() {
                return Ok(existing.tools.clone());
            }
        }
        let service = if c.transport == "stdio" {
            if c.command.is_empty() {
                return Err("Missing MCP executable".into());
            }
            let mut command = Command::new(&c.command);
            #[cfg(target_os = "windows")]
            command.creation_flags(0x08000000); // CREATE_NO_WINDOW
            if c.builtin {
                for name in [
                    "UC_COOKIE",
                    "UC_COOKIE_FILE",
                    "UC_CDP_URL",
                    "UC_PROFILE_DIR",
                    "VIRUSTOTAL_API_KEY",
                ] {
                    command.env_remove(name);
                }
            }
            if let Some(cwd) = &c.working_directory {
                command.current_dir(cwd);
            }
            let mut executable_dirs = Vec::new();
            if let Some(current) = std::env::var_os("PATH") {
                executable_dirs.extend(std::env::split_paths(&current));
            }
            if let Some(home) = std::env::var_os(if cfg!(target_os = "windows") {
                "USERPROFILE"
            } else {
                "HOME"
            }) {
                let home = std::path::PathBuf::from(home);
                executable_dirs.extend([home.join(".local/bin"), home.join(".cargo/bin")]);
            }
            if cfg!(target_os = "macos") {
                executable_dirs.extend([
                    std::path::PathBuf::from("/opt/homebrew/bin"),
                    std::path::PathBuf::from("/usr/local/bin"),
                ]);
            }
            if let Ok(path) = std::env::join_paths(executable_dirs) {
                command.env("PATH", path);
            }
            command.envs(&c.env);
            command
                .args(&c.args)
                .kill_on_drop(true)
                .stderr(std::process::Stdio::null());
            for (name, reference) in &c.env_refs {
                command.env(name, credentials::get(reference)?);
            }
            let transport = TokioChildProcess::new(command).map_err(|e| e.to_string())?;
            tokio::time::timeout(std::time::Duration::from_secs(30), ().serve(transport))
                .await
                .map_err(|_| "MCP handshake timed out")?
                .map_err(|_| "MCP handshake failed. Check the executable and arguments.")?
        } else if c.transport == "http" {
            validate_endpoint(&c.url)?;
            let config = StreamableHttpClientTransportConfig {
                uri: c.url.clone().into(),
                auth_header: if c.use_auth {
                    Some(credentials::get(&format!("mcp-{}", c.id))?)
                } else {
                    None
                },
                ..Default::default()
            };
            tokio::time::timeout(
                std::time::Duration::from_secs(30),
                ().serve(StreamableHttpClientTransport::from_config(config)),
            )
            .await
            .map_err(|_| "MCP handshake timed out")?
            .map_err(|_| "MCP HTTP handshake failed")?
        } else {
            return Err("Supported transports: stdio and Streamable HTTP".into());
        };
        let discovered =
            tokio::time::timeout(std::time::Duration::from_secs(30), service.list_all_tools())
                .await
                .map_err(|_| "MCP tool discovery timed out")?
                .map_err(|_| "MCP tool discovery failed")?;
        let tools = discovered
            .into_iter()
            .map(|t| ToolSchema {
                name: format!("mcp__{}__{}", c.id, t.name),
                description: t.description.unwrap_or_default().into_owned(),
                input_schema: Value::Object((*t.input_schema).clone()),
            })
            .collect::<Vec<_>>();
        self.connections.lock().await.insert(
            c.id.clone(),
            Arc::new(Connection {
                service,
                tools: tools.clone(),
            }),
        );
        Ok(tools)
    }
    pub async fn disconnect(&self, id: &str) {
        let lock = self
            .connection_locks
            .lock()
            .await
            .entry(id.to_owned())
            .or_default()
            .clone();
        let _guard = lock.lock().await;
        self.connections.lock().await.remove(id);
    }
    pub async fn tools(&self) -> Vec<ToolSchema> {
        self.connections
            .lock()
            .await
            .values()
            .filter(|c| !c.service.peer().is_transport_closed())
            .flat_map(|c| c.tools.clone())
            .collect()
    }
    pub async fn statuses(&self) -> Vec<String> {
        self.connections
            .lock()
            .await
            .iter()
            .filter(|(_, c)| !c.service.peer().is_transport_closed())
            .map(|(id, _)| id.clone())
            .collect()
    }
    pub async fn call(&self, call: &ToolCall, cancel: &CancellationToken) -> Result<Value> {
        let parts = call
            .name
            .strip_prefix("mcp__")
            .ok_or("Invalid MCP tool")?
            .split_once("__")
            .ok_or("Invalid MCP namespace")?;
        let connection = self
            .connections
            .lock()
            .await
            .get(parts.0)
            .cloned()
            .ok_or("MCP server disconnected")?;
        if parts.0 == "uc-forum"
            && !matches!(parts.1, "uc_status" | "uc_login" | "uc_read_download")
        {
            let verification = tokio::time::timeout(
                std::time::Duration::from_secs(90),
                connection.service.call_tool(CallToolRequestParam {
                    name: "uc_status".into(),
                    arguments: Some(Default::default()),
                }),
            );
            let status = tokio::select! {
                _ = cancel.cancelled() => return Err("Cancelled".into()),
                result = verification => result,
            }
            .map_err(|_| "UnknownCheats session verification timed out; check Chrome’s connection or the forum status in MCP servers")?
            .map_err(|_| "Could not verify the UnknownCheats session")?;
            let report = serde_json::to_value(status).map_err(|e| e.to_string())?;
            let summary = report
                .pointer("/content/0/text")
                .and_then(Value::as_str)
                .and_then(|s| s.lines().next())
                .unwrap_or("Could not verify the UnknownCheats session.");
            let verified = report
                .pointer("/structuredContent/loggedIn")
                .and_then(Value::as_bool)
                .unwrap_or_else(|| summary.starts_with("Session: logged in"));
            if report["isError"] == true || !verified {
                return Err(summary.chars().take(500).collect());
            }
        }
        let params = CallToolRequestParam {
            name: parts.1.to_string().into(),
            arguments: Some(
                call.arguments
                    .as_object()
                    .ok_or("MCP arguments must be an object")?
                    .clone(),
            ),
        };
        let timeout = if parts.1 == "uc_login" {
            call.arguments["timeout_seconds"]
                .as_u64()
                .unwrap_or(300)
                .clamp(30, 1800)
                + 15
        } else if parts.0 == "uc-forum" && parts.1 == "uc_download" {
            660
        } else {
            120
        };
        let result = tokio::select! {_=cancel.cancelled()=>return Err("Cancelled".into()),r=tokio::time::timeout(std::time::Duration::from_secs(timeout),connection.service.call_tool(params))=>match r{Ok(Ok(result))=>result,Ok(Err(_))=>{self.connections.lock().await.remove(parts.0);return Err("MCP tool invocation failed; the saved server will reconnect automatically".into())},Err(_)=>return Err("MCP tool timed out".into())}};
        let value = serde_json::to_value(result).map_err(|e| e.to_string())?;
        if value.to_string().len() > 1_000_000 {
            return Err("MCP result exceeded 1 MB limit".into());
        }
        if value["isError"] == true {
            let message = value["content"]
                .as_array()
                .map(|items| {
                    items
                        .iter()
                        .filter_map(|v| v["text"].as_str())
                        .collect::<Vec<_>>()
                        .join("\n")
                })
                .unwrap_or_else(|| "MCP tool returned an error".into());
            return Err(message.chars().take(8000).collect());
        }
        Ok(value)
    }
}
