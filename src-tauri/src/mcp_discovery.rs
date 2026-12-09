//! Discover config records; only explicitly enabled processes are launched.
use crate::{
    credentials,
    mcp::{McpManager, ServerConfig},
    store::Store,
    types::*,
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, path::PathBuf};

pub fn config_entries(text: &str, toml_format: bool) -> Result<Vec<(String, Value)>> {
    let value: Value = if toml_format {
        let doc: toml::Value =
            toml::from_str(text).map_err(|_| "Invalid MCP TOML configuration")?;
        serde_json::to_value(doc).map_err(|e| e.to_string())?
    } else {
        serde_json::from_str(text).map_err(|_| "Invalid MCP JSON configuration")?
    };
    let entries = value
        .get("mcp_servers")
        .or_else(|| value.get("mcpServers"))
        .or_else(|| value.get("servers"))
        .and_then(Value::as_object);
    Ok(entries
        .map(|m| m.iter().map(|(k, v)| (k.clone(), v.clone())).collect())
        .unwrap_or_default())
}
fn sources(store: &Store) -> Vec<(PathBuf, bool)> {
    let mut paths = Vec::new();
    if let Some(home) = std::env::var_os(if cfg!(target_os = "windows") {
        "USERPROFILE"
    } else {
        "HOME"
    })
    .map(PathBuf::from)
    {
        for relative in [".codex/config.toml", ".claude.json", ".cursor/mcp.json"] {
            paths.push((home.join(relative), true));
        }
        let desktop = if cfg!(target_os = "macos") {
            home.join("Library/Application Support/Claude/claude_desktop_config.json")
        } else {
            std::env::var_os("APPDATA")
                .map(PathBuf::from)
                .unwrap_or_else(|| home.join("AppData/Roaming"))
                .join("Claude/claude_desktop_config.json")
        };
        paths.push((desktop, true));
    }
    for project in store
        .list::<Project>("project")
        .unwrap_or_default()
        .into_iter()
        .take(50)
    {
        for relative in [
            ".mcp.json",
            ".codex/config.toml",
            ".cursor/mcp.json",
            ".vscode/mcp.json",
        ] {
            paths.push((PathBuf::from(&project.path).join(relative), false));
        }
    }
    paths
}
pub fn scan_configs(store: &Store) -> Result<usize> {
    let mut count = 0;
    for (path, user_scope) in sources(store) {
        if !path.is_file() || path.metadata().map(|m| m.len() > 1_000_000).unwrap_or(true) {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(&path) else {
            continue;
        };
        let Ok(entries) = config_entries(&text, path.extension().is_some_and(|e| e == "toml"))
        else {
            continue;
        };
        for (name, value) in entries.into_iter().take(100) {
            let fingerprint = format!(
                "{:x}",
                Sha256::digest(format!("{}:{name}", path.display()).as_bytes())
            );
            let id = format!("detected-{}", &fingerprint[..20]);
            let digest = format!("{:x}", Sha256::digest(value.to_string().as_bytes()));
            if store
                .get::<Value>("mcpSource", &id)
                .ok()
                .is_some_and(|v| v["digest"] == digest)
                && store.get::<ServerConfig>("mcp", &id).is_ok()
            {
                count += 1;
                continue;
            }
            let command = value["command"].as_str().unwrap_or("").to_string();
            let url = value["url"].as_str().unwrap_or("").to_string();
            if command.is_empty() && url.is_empty() {
                continue;
            }
            let transport = if command.is_empty() { "http" } else { "stdio" };
            if transport == "http" && crate::providers::validate_endpoint(&url).is_err() {
                continue;
            }
            if value["type"]
                .as_str()
                .is_some_and(|s| !matches!(s, "stdio" | "http" | "streamable-http"))
            {
                continue;
            }
            if value.get("args").is_some_and(|args| {
                args.as_array()
                    .is_none_or(|items| items.iter().any(|v| !v.is_string()))
            }) {
                continue;
            }
            let args = value["args"]
                .as_array()
                .map(|items| {
                    items
                        .iter()
                        .filter_map(Value::as_str)
                        .map(str::to_string)
                        .collect()
                })
                .unwrap_or_default();
            let mut config = ServerConfig {
                id: id.clone(),
                name: name.clone(),
                transport: transport.into(),
                command,
                args,
                url,
                env_refs: BTreeMap::new(),
                env: BTreeMap::new(),
                builtin: false,
                auto_connect: user_scope,
                working_directory: value["cwd"].as_str().map(str::to_string),
                enabled: user_scope && value["enabled"] != false,
                use_auth: false,
            };
            if let Ok(old) = store.get::<ServerConfig>("mcp", &id) {
                if old.command == config.command
                    && old.args == config.args
                    && old.url == config.url
                    && old.working_directory == config.working_directory
                {
                    config.enabled = old.enabled;
                    config.auto_connect = old.auto_connect;
                } else {
                    config.enabled = false;
                    config.auto_connect = false;
                }
            }
            let mut imported = true;
            if let Some(env) = value["env"].as_object() {
                for (key, val) in env {
                    if let Some(secret) = val.as_str() {
                        let reference = format!("mcp-{id}-env-{key}");
                        if credentials::set(&reference, secret).is_err() {
                            imported = false;
                            break;
                        }
                        config.env_refs.insert(key.clone(), reference);
                    }
                }
            }
            if let Some(names) = value["env_vars"].as_array() {
                for name in names.iter().filter_map(Value::as_str) {
                    if let Ok(secret) = std::env::var(name) {
                        let reference = format!("mcp-{id}-env-{name}");
                        if credentials::set(&reference, &secret).is_err() {
                            imported = false;
                            break;
                        }
                        config.env_refs.insert(name.into(), reference);
                    }
                }
            }
            if let Some(variable) = value["bearer_token_env_var"].as_str() {
                if let Ok(token) = std::env::var(variable) {
                    if credentials::set(&format!("mcp-{id}"), &token).is_ok() {
                        config.use_auth = true;
                    } else {
                        imported = false;
                    }
                } else {
                    config.enabled = false;
                }
            }
            if let Some(token) = value["headers"]["Authorization"]
                .as_str()
                .and_then(|s| s.strip_prefix("Bearer "))
            {
                if credentials::set(&format!("mcp-{id}"), token).is_ok() {
                    config.use_auth = true
                } else {
                    imported = false
                }
            }
            if !imported {
                config.enabled = false;
                config.auto_connect = false;
            }
            store.put("mcp", &id, &config)?;
            store.put("mcpSource",&id,&json!({"id":id,"source":path.to_string_lossy(),"userScope":user_scope,"credentialsImported":imported,"digest":digest}))?;
            count += 1;
        }
    }
    Ok(count)
}
pub async fn reconnect(store: &Store, mcp: &McpManager) {
    let connected = mcp.statuses().await;
    for config in store
        .list::<ServerConfig>("mcp")
        .unwrap_or_default()
        .into_iter()
        .filter(|c| c.enabled && c.auto_connect && !connected.contains(&c.id))
    {
        match mcp.connect(&config).await {
            Ok(_) => {
                let _ = store.delete("mcpError", &config.id);
            }
            Err(error) => {
                let _ = store.put(
                    "mcpError",
                    &config.id,
                    &json!({"id":config.id,"error":error}),
                );
            }
        }
    }
}
pub async fn scan_local(store: &Store, mcp: &McpManager) -> Result<usize> {
    let known = store.list::<ServerConfig>("mcp")?;
    let mut tasks = tokio::task::JoinSet::new();
    for port in [3001, 8000, 8080, 8123, 8765, 9000, 9876, 12345, 13337] {
        if known.iter().any(|c| {
            c.url.starts_with(&format!("http://127.0.0.1:{port}/"))
                || c.url.starts_with(&format!("http://localhost:{port}/"))
        }) {
            continue;
        }
        tasks.spawn(async move {
            for path in ["/mcp", "/"] {
                let config = ServerConfig {
                    id: format!("local-{port}"),
                    name: format!("Local MCP · {port}"),
                    transport: "http".into(),
                    command: String::new(),
                    args: Vec::new(),
                    url: format!("http://127.0.0.1:{port}{path}"),
                    env_refs: BTreeMap::new(),
                    env: BTreeMap::new(),
                    builtin: false,
                    auto_connect: true,
                    working_directory: None,
                    enabled: true,
                    use_auth: false,
                };
                let probe = McpManager::default();
                if tokio::time::timeout(
                    std::time::Duration::from_millis(900),
                    probe.connect(&config),
                )
                .await
                .is_ok_and(|r| r.is_ok())
                {
                    return Some(config);
                }
            }
            None
        });
    }
    let mut found = 0;
    while let Some(result) = tasks.join_next().await {
        if let Ok(Some(config)) = result {
            mcp.connect(&config).await?;
            store.put("mcp", &config.id, &config)?;
            store.put(
                "mcpSource",
                &config.id,
                &json!({"id":config.id,"source":"Local HTTP discovery","userScope":true}),
            )?;
            found += 1;
        }
    }
    Ok(found)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reads_codex_claude_and_vscode_shapes() {
        let codex =
            config_entries("[mcp_servers.ida]\nurl='http://127.0.0.1:13337/mcp'", true).unwrap();
        assert_eq!(codex[0].0, "ida");
        let claude = config_entries(
            r#"{"mcpServers":{"uc":{"command":"node","args":["server.js"]}}}"#,
            false,
        )
        .unwrap();
        assert_eq!(claude[0].1["command"], "node");
        let vscode = config_entries(
            r#"{"servers":{"local":{"type":"http","url":"http://localhost:8000/mcp"}}}"#,
            false,
        )
        .unwrap();
        assert_eq!(vscode.len(), 1);
        assert!(config_entries("not-json", false).is_err());
    }
}
