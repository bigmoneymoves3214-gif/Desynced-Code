use crate::{
    mcp::{McpManager, ServerConfig},
    providers::{list_models, HttpProvider, ModelProvider},
    store::Store,
    tools::{hash, ToolRuntime},
    types::*,
};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex},
};
use tokio::{
    io::{AsyncBufReadExt, BufReader},
    process::{Child, Command},
};
use tokio_util::sync::CancellationToken;
fn fixture(name: &str) -> String {
    format!("{}/../tests/fixtures/{name}", env!("CARGO_MANIFEST_DIR"))
}
async fn server(name: &str, args: &[&str]) -> (Child, String) {
    let mut child = Command::new("node")
        .arg(fixture(name))
        .args(args)
        .stdout(std::process::Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    let mut line = String::new();
    tokio::time::timeout(
        std::time::Duration::from_secs(15),
        BufReader::new(child.stdout.take().unwrap()).read_line(&mut line),
    )
    .await
    .unwrap()
    .unwrap();
    let value: Value = serde_json::from_str(&line).unwrap();
    (child, value["url"].as_str().unwrap().into())
}
fn config(kind: &str, url: &str) -> ProviderConfig {
    ProviderConfig {
        id: "fixture".into(),
        name: "Fixture".into(),
        kind: kind.into(),
        endpoint: format!("{url}/{}", if kind == "gemini" { "v1beta" } else { "v1" }),
        model: "fixture-model".into(),
        capabilities: Capabilities::default(),
        input_price: Some(1.0),
        output_price: Some(2.0),
    }
}
#[tokio::test]
async fn reasoning_picks_reach_each_http_dialect_and_default_sends_no_override() {
    let (mut child, url) = server("provider-server.mjs", &[]).await;
    for (kind, model, effort, pointer, expected) in [
        (
            "deepseek",
            "deepseek-flash",
            Some("max"),
            "/reasoning_effort",
            json!("max"),
        ),
        (
            "deepseek",
            "deepseek-v4-pro",
            Some("off"),
            "/thinking/type",
            json!("disabled"),
        ),
        ("deepseek", "deepseek-flash", None, "/thinking", Value::Null),
        (
            "openai",
            "gpt-5.4-2026-03-05",
            Some("off"),
            "/reasoning_effort",
            json!("none"),
        ),
        (
            "anthropic",
            "claude-opus-4-6",
            Some("high"),
            "/output_config/effort",
            json!("high"),
        ),
        (
            "gemini",
            "gemini-3.1-pro-preview",
            Some("medium"),
            "/generationConfig/thinkingConfig/thinkingLevel",
            json!("MEDIUM"),
        ),
        (
            "openrouter",
            "configured",
            Some("high"),
            "/reasoning/effort",
            json!("high"),
        ),
        (
            "custom",
            "configured",
            Some("low"),
            "/reasoning_effort",
            json!("low"),
        ),
    ] {
        let mut cfg = config(kind, &format!("{url}/inspect-effort"));
        cfg.model = model.into();
        cfg.capabilities.streaming = false;
        cfg.capabilities.reasoning = matches!(kind, "openrouter" | "custom");
        let mut provider = HttpProvider::new(cfg, "fixture".into()).unwrap();
        provider.reasoning_effort = effort.map(str::to_owned);
        let answer = provider
            .complete(
                &[Message::new("s", "user", "test".into())],
                &[],
                Arc::new(|_| {}),
                CancellationToken::new(),
            )
            .await
            .unwrap();
        let body: Value = serde_json::from_str(&answer.content).unwrap();
        assert_eq!(
            body.pointer(pointer).unwrap_or(&Value::Null),
            &expected,
            "{model}"
        );
        if kind == "openai" {
            assert!(body.get("max_tokens").is_none());
            assert_eq!(body["max_completion_tokens"], 4096);
        }
        if kind == "deepseek" {
            if effort == Some("max") {
                assert_eq!(body["thinking"]["type"], "enabled");
            } else {
                assert!(body.get("reasoning_effort").is_none());
            }
        }
    }
    child.kill().await.unwrap();
}
#[tokio::test]
async fn provider_http_dialects_stream_utf8_and_usage() {
    let (mut child, url) = server("provider-server.mjs", &[]).await;
    for kind in [
        "openai",
        "deepseek",
        "anthropic",
        "gemini",
        "openrouter",
        "custom",
    ] {
        let cfg = config(kind, &url);
        let provider =
            HttpProvider::new(cfg.clone(), "fixture-key-not-a-real-secret".into()).unwrap();
        let streamed = Arc::new(Mutex::new(String::new()));
        let s = streamed.clone();
        let result = provider
            .complete(
                &[Message::new("fixture", "user", "hello".into())],
                &[],
                Arc::new(move |chunk| s.lock().unwrap().push_str(&chunk)),
                CancellationToken::new(),
            )
            .await
            .unwrap();
        assert_eq!(result.content, "Привет, fixture.");
        assert_eq!(*streamed.lock().unwrap(), result.content);
        assert_eq!(result.usage.input_tokens, 10);
        assert_eq!(result.usage.output_tokens, 5);
        assert_eq!(result.usage.estimated_cost, Some(0.00002));
        let mut nonstream = cfg.clone();
        nonstream.capabilities.streaming = false;
        let result = HttpProvider::new(nonstream, "fixture-key".into())
            .unwrap()
            .complete(
                &[Message::new("fixture", "user", "hello".into())],
                &[],
                Arc::new(|_| {}),
                CancellationToken::new(),
            )
            .await
            .unwrap();
        assert_eq!(result.content, "Привет, fixture.");
    }
    assert_eq!(
        list_models(&config("openai", &url), "fixture-key")
            .await
            .unwrap(),
        vec!["fixture-model"]
    );
    child.kill().await.unwrap();
}
#[tokio::test]
async fn deepseek_tool_continuation_round_trips_and_legacy_turns_recover_once() {
    let (mut child, url) = server("provider-server.mjs", &[]).await;
    let mut cfg = config("deepseek", &url);
    cfg.endpoint = format!("{url}/continuation/v1");
    let p = HttpProvider::new(cfg, "fixture".into()).unwrap();
    let mut m = vec![Message::new("s", "user", "List files".into())];
    let tools = crate::tools::schemas();
    let a = p
        .complete(&m, &tools, Arc::new(|_| {}), CancellationToken::new())
        .await
        .unwrap();
    assert_eq!(a.continuation.as_deref(), Some("fixture-opaque-state"));
    assert!(a.content.is_empty());
    let mut reply = Message::new("s", "assistant", a.content);
    reply.continuation = a.continuation;
    reply.tool_calls = a.calls;
    assert!(!json!(reply).to_string().contains("fixture-opaque-state"));
    m.push(reply);
    let mut result = Message::new("s", "tool", "[]".into());
    result.tool_call_id = Some("c".into());
    m.push(result);
    assert_eq!(
        p.complete(&m, &tools, Arc::new(|_| {}), CancellationToken::new())
            .await
            .unwrap()
            .content,
        "Completed tool round"
    );
    m[1].continuation = None;
    assert_eq!(
        p.complete(&m, &tools, Arc::new(|_| {}), CancellationToken::new())
            .await
            .unwrap()
            .content,
        "Recovered legacy context"
    );
    child.kill().await.unwrap();
}
#[tokio::test]
async fn long_deepseek_stream_keeps_content_after_four_megabytes_of_events() {
    let (mut child, url) = server("provider-server.mjs", &[]).await;
    let mut cfg = config("deepseek", &url);
    cfg.endpoint = format!("{url}/long/v1");
    let p = HttpProvider::new(cfg, "fixture-key".into()).unwrap();
    let result = p
        .complete(
            &[Message::new("s", "user", "test".into())],
            &[],
            Arc::new(|_| {}),
            CancellationToken::new(),
        )
        .await
        .unwrap();
    assert_eq!(result.content, "x".repeat(600));
    child.kill().await.unwrap();
}
#[tokio::test]
async fn incomplete_provider_stream_is_not_treated_as_success() {
    let (mut child, url) = server("provider-server.mjs", &[]).await;
    let mut cfg = config("openai", &url);
    cfg.endpoint = format!("{url}/truncated/v1");
    let p = HttpProvider::new(cfg, "fixture-key".into()).unwrap();
    let error = p
        .complete(
            &[Message::new("s", "user", "test".into())],
            &[],
            Arc::new(|_| {}),
            CancellationToken::new(),
        )
        .await
        .unwrap_err();
    assert!(error.contains("before completion"));
    child.kill().await.unwrap();
}
fn mcp_config(transport: &str, url: String) -> ServerConfig {
    ServerConfig {
        id: "fixture".into(),
        name: "Fixture".into(),
        transport: transport.into(),
        command: "node".into(),
        args: vec![fixture("mcp-server.mjs")],
        url,
        env_refs: BTreeMap::new(),
        env: Default::default(),
        builtin: false,
        auto_connect: false,
        working_directory: None,
        use_auth: false,
        enabled: true,
    }
}
#[tokio::test]
async fn bundled_uc_server_negotiates_lists_tools_and_requires_login() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/uc");
    assert!(
        root.join("server.mjs").is_file(),
        "Run npm run prepare:mcp before native tests"
    );
    let dir = tempfile::tempdir().unwrap();
    let mut c = mcp_config("stdio", String::new());
    c.id = "uc-forum".into();
    c.builtin = true;
    c.command = root
        .join(if cfg!(target_os = "windows") {
            "node.exe"
        } else {
            "node"
        })
        .to_string_lossy()
        .into_owned();
    c.args = vec![root.join("server.mjs").to_string_lossy().into_owned()];
    c.env.insert(
        "UC_MCP_DATA_DIR".into(),
        dir.path().to_string_lossy().into_owned(),
    );
    c.env.insert("UC_BROWSER".into(), "off".into());
    c.env.insert("UC_CONNECTOR".into(), "separate".into());
    let manager = McpManager::default();
    let tools = manager.connect(&c).await.unwrap();
    assert_eq!(tools.len(), 10);
    let (first, second) = tokio::join!(manager.connect(&c), manager.connect(&c));
    assert_eq!(first.unwrap().len(), 10);
    assert_eq!(second.unwrap().len(), 10);
    assert_eq!(manager.statuses().await, vec!["uc-forum"]);
    let status = manager
        .call(
            &ToolCall {
                id: id(),
                name: "mcp__uc-forum__uc_status".into(),
                arguments: json!({"refresh":true}),
                provider_data: None,
            },
            &CancellationToken::new(),
        )
        .await
        .unwrap();
    assert!(status.to_string().contains("Session: guest"));
    let download_id = uuid::Uuid::new_v4().to_string();
    let download_dir = dir.path().join("downloads").join(&download_id);
    std::fs::create_dir_all(download_dir.join("files")).unwrap();
    std::fs::write(download_dir.join("files/notes.txt"), "offline notes").unwrap();
    std::fs::write(
        download_dir.join("contents.json"),
        r#"{"archive":true,"files":[{"path":"notes.txt","bytes":13}]}"#,
    )
    .unwrap();
    let saved = manager
        .call(
            &ToolCall {
                id: id(),
                name: "mcp__uc-forum__uc_read_download".into(),
                arguments: json!({"download_id":download_id,"file":"notes.txt"}),
                provider_data: None,
            },
            &CancellationToken::new(),
        )
        .await
        .unwrap();
    assert!(saved.to_string().contains("offline notes"));
    let denied = manager
        .call(
            &ToolCall {
                id: id(),
                name: "mcp__uc-forum__uc_search".into(),
                arguments: json!({"query":"testing"}),
                provider_data: None,
            },
            &CancellationToken::new(),
        )
        .await
        .unwrap_err();
    assert!(denied.contains("UnknownCheats → Connect Chrome"));
    manager.disconnect(&c.id).await;
}
async fn exercise_mcp(c: ServerConfig) {
    let manager = McpManager::default();
    let tools = manager.connect(&c).await.unwrap();
    assert_eq!(tools.len(), 1);
    assert_eq!(tools[0].name, "mcp__fixture__echo");
    let result = manager
        .call(
            &ToolCall {
                id: id(),
                name: tools[0].name.clone(),
                arguments: json!({"text":"roundtrip"}),
                provider_data: None,
            },
            &CancellationToken::new(),
        )
        .await
        .unwrap();
    assert_eq!(result["content"][0]["text"], "roundtrip");
    manager.disconnect("fixture").await;
    assert!(manager.statuses().await.is_empty());
}
#[tokio::test]
async fn mcp_stdio_negotiates_discovers_invokes_and_disconnects() {
    exercise_mcp(mcp_config("stdio", String::new())).await;
}
#[tokio::test]
async fn concurrent_mcp_reconnect_reuses_one_process() {
    let dir = tempfile::tempdir().unwrap();
    let log = dir.path().join("starts.txt");
    let mut config = mcp_config("stdio", String::new());
    config.env.insert(
        "DESYNCED_MCP_START_LOG".into(),
        log.to_string_lossy().into_owned(),
    );
    let manager = McpManager::default();
    let (first, second) = tokio::join!(manager.connect(&config), manager.connect(&config));
    first.unwrap();
    second.unwrap();
    manager.connect(&config).await.unwrap();
    assert_eq!(std::fs::read_to_string(&log).unwrap().lines().count(), 1);
    manager.disconnect(&config.id).await;
    manager.connect(&config).await.unwrap();
    assert_eq!(std::fs::read_to_string(&log).unwrap().lines().count(), 2);
    manager.disconnect(&config.id).await;
}
#[tokio::test]
async fn mcp_streamable_http_roundtrip() {
    let (mut child, url) = server("mcp-server.mjs", &["--http"]).await;
    exercise_mcp(mcp_config("http", url)).await;
    child.kill().await.unwrap();
}
fn runtime(dir: &std::path::Path) -> ToolRuntime {
    ToolRuntime {
        store: Arc::new(Store::open(&dir.join("test.db")).unwrap()),
        root: dir.to_path_buf(),
        session: "fixture".into(),
        sink: Arc::new(|_| {}),
        cancel: CancellationToken::new(),
    }
}
#[tokio::test]
async fn stale_file_version_cannot_overwrite_user_work() {
    let d = tempfile::tempdir().unwrap();
    let rt = runtime(d.path());
    std::fs::write(d.path().join("a.txt"), "first").unwrap();
    let expected = hash(&Some("first".into()));
    std::fs::write(d.path().join("a.txt"), "user edit").unwrap();
    let result = rt
        .execute(&ToolCall {
            id: id(),
            name: "write_file".into(),
            arguments: json!({"path":"a.txt","content":"agent edit","expectedHash":expected}),
            provider_data: None,
        })
        .await;
    assert!(result.unwrap_err().contains("conflict"));
    assert_eq!(
        std::fs::read_to_string(d.path().join("a.txt")).unwrap(),
        "user edit"
    );
}
#[tokio::test]
async fn command_streams_output_and_preserves_failure_exit_code() {
    let d = tempfile::tempdir().unwrap();
    let mut rt = runtime(d.path());
    let captured = Arc::new(Mutex::new(vec![]));
    let capture = captured.clone();
    rt.sink = Arc::new(move |e| capture.lock().unwrap().push(e));
    let output = rt
        .execute(&ToolCall {
            id: id(),
            name: "execute_command".into(),
            arguments: json!({"command":"echo fixture-output; exit 7","timeoutSeconds":5}),
            provider_data: None,
        })
        .await
        .unwrap();
    assert_eq!(output["exitCode"], 7);
    assert_eq!(output["success"], false);
    assert!(output["output"]
        .as_str()
        .unwrap()
        .contains("fixture-output"));
    assert!(captured
        .lock()
        .unwrap()
        .iter()
        .any(|e| e.kind == "terminal"));
}
#[tokio::test]
async fn command_timeout_terminates_promptly() {
    let d = tempfile::tempdir().unwrap();
    let rt = runtime(d.path());
    #[cfg(target_os = "windows")]
    let command = "Start-Sleep -Seconds 30";
    #[cfg(not(target_os = "windows"))]
    let command = "sleep 30";
    let result = tokio::time::timeout(
        std::time::Duration::from_secs(6),
        rt.execute(&ToolCall {
            id: id(),
            name: "execute_command".into(),
            arguments: json!({"command":command,"timeoutSeconds":1}),
            provider_data: None,
        }),
    )
    .await
    .unwrap();
    assert!(result.unwrap_err().contains("timed out"));
}

#[tokio::test]
async fn silent_reasoning_request_can_be_cancelled() {
    let (mut child, url)=server("provider-server.mjs", &[]).await;
    let mut cfg=config("deepseek", &url);cfg.endpoint=format!("{url}/silent/v1");
    let provider=HttpProvider::new(cfg,"fixture-key".into()).unwrap();
    let cancel=CancellationToken::new();let trigger=cancel.clone();
    tokio::spawn(async move {tokio::time::sleep(std::time::Duration::from_millis(100)).await;trigger.cancel();});
    let result=tokio::time::timeout(std::time::Duration::from_secs(5),provider.complete(&[Message::new("s","user","test".into())],&[],Arc::new(|_|{}),cancel)).await.unwrap();
    assert_eq!(result.unwrap_err(),"Cancelled");child.kill().await.unwrap();
}

/// Opt-in only: uses a saved provider's OS credential, never runs in ordinary CI.
/// Sends synthetic text and a no-op tool exchange; no workspace data or tool execution.
#[tokio::test]
#[ignore = "requires explicit DESYNCED_LIVE_PROVIDER_CONFIG and a saved OS credential; makes two billed API calls"]
async fn live_provider_stream_and_tool_continuation() {
    let path = std::env::var("DESYNCED_LIVE_PROVIDER_CONFIG")
        .expect("Set the path to the selected provider config (no API key)");
    let mut config: ProviderConfig = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    config.capabilities.max_output = 512;
    config.capabilities.streaming = true;
    config.capabilities.tools = true;
    let key =
        crate::credentials::get(&config.id).expect("Saved provider credential must be accessible");
    let mut provider = HttpProvider::new(config.clone(), key).unwrap();
    if crate::reasoning::supported(&config, &config.model, "off") {
        provider.reasoning_effort = Some("off".into());
    }
    let tool = ToolSchema {
        name: "echo_probe".into(),
        description: "Return a synthetic test value; this tool has no side effects.".into(),
        input_schema: json!({"type":"object","properties":{"value":{"type":"string"}},"required":["value"],"additionalProperties":false}),
    };
    let mut messages = vec![Message::new("live-probe", "user", "Call echo_probe exactly once with value desynced-probe-ok. After receiving its result, reply with only that value. This is a connection test.".into())];
    let cancel = CancellationToken::new();
    let result = tokio::time::timeout(
        std::time::Duration::from_secs(60),
        provider.complete(
            &messages,
            std::slice::from_ref(&tool),
            Arc::new(|_| {}),
            cancel.clone(),
        ),
    )
    .await
    .expect("Provider probe exceeded 60 seconds")
    .expect("Provider tool request failed");
    assert_eq!(result.calls.len(), 1, "Expected one synthetic tool call");
    assert_eq!(result.calls[0].name, "echo_probe");
    assert_eq!(result.calls[0].arguments["value"], "desynced-probe-ok");
    let mut response = Message::new("live-probe", "assistant", result.content);
    response.tool_calls = result.calls;
    response.continuation = result.continuation;
    let mut tool_result = Message::new(
        "live-probe",
        "tool",
        json!({"value":"desynced-probe-ok"}).to_string(),
    );
    tool_result.tool_call_id = Some(response.tool_calls[0].id.clone());
    messages.extend([response, tool_result]);
    let chunks = Arc::new(Mutex::new(String::new()));
    let sink = chunks.clone();
    let result = tokio::time::timeout(
        std::time::Duration::from_secs(60),
        provider.complete(
            &messages,
            &[tool],
            Arc::new(move |text| sink.lock().unwrap().push_str(&text)),
            cancel,
        ),
    )
    .await
    .expect("Provider continuation exceeded 60 seconds")
    .expect("Provider continuation failed");
    assert!(result.calls.is_empty());
    assert!(result.content.contains("desynced-probe-ok"));
    assert_eq!(*chunks.lock().unwrap(), result.content);
    assert!(result.usage.input_tokens > 0 && result.usage.output_tokens > 0);
    println!(
        "Live {} / {}: streamed tool call, continuation, text deltas and token usage passed",
        config.kind, config.model
    );
}
