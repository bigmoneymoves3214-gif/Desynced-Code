use crate::{mcp::ServerConfig, store::Store, types::*};
use std::{collections::BTreeMap, path::Path};
pub fn install(resources: &Path, data: &Path, store: &Store) -> Result<()> {
    let root = resources.join("resources/uc");
    let root = if root.join("server.mjs").is_file() {
        root
    } else {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/uc")
    };
    if !root.join("server.mjs").is_file() {
        return Err(
            "Bundled UnknownCheats MCP is missing. Run npm run prepare:mcp before building.".into(),
        );
    }
    let enabled = store
        .get::<ServerConfig>("mcp", "uc-forum")
        .map(|s| s.enabled)
        .unwrap_or(true);
    let reconnect = store
        .get::<ServerConfig>("mcp", "uc-forum")
        .map(|s| s.auto_connect)
        .unwrap_or(true);
    let mut env = BTreeMap::new();
    env.insert(
        "UC_MCP_DATA_DIR".into(),
        data.join("uc-forum").to_string_lossy().into_owned(),
    );
    env.insert("UC_BROWSER".into(), "auto".into());
    env.insert("UC_CONNECTOR".into(), "chrome".into());
    let config = ServerConfig {
        id: "uc-forum".into(),
        name: "UnknownCheats".into(),
        transport: "stdio".into(),
        command: root
            .join(if cfg!(target_os = "windows") {
                "node.exe"
            } else {
                "node"
            })
            .to_string_lossy()
            .into_owned(),
        args: vec![root.join("server.mjs").to_string_lossy().into_owned()],
        url: String::new(),
        env_refs: BTreeMap::new(),
        env,
        builtin: true,
        auto_connect: reconnect,
        working_directory: None,
        use_auth: false,
        enabled,
    };
    store.put("mcp", &config.id, &config)
}
