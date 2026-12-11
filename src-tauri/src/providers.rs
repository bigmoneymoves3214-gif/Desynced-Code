//! Provider-specific wire formats end here; the agent sees only normalized turns.
use crate::types::*;
use async_trait::async_trait;
use futures_util::StreamExt;
use serde_json::{json, Value};
use std::{collections::BTreeMap, sync::Arc};
use tokio_util::sync::CancellationToken;

#[derive(Debug, Default)]
pub struct Completion {
    pub continuation: Option<String>,
    pub content: String,
    pub calls: Vec<ToolCall>,
    pub usage: Usage,
}
pub type Delta = Arc<dyn Fn(String) + Send + Sync>;
#[async_trait]
pub trait ModelProvider: Send + Sync {
    async fn complete(
        &self,
        messages: &[Message],
        tools: &[ToolSchema],
        delta: Delta,
        cancel: CancellationToken,
    ) -> Result<Completion>;
}
pub struct HttpProvider {
    pub config: ProviderConfig,
    pub key: String,
    pub reasoning_effort: Option<String>,
    client: reqwest::Client,
}
impl HttpProvider {
    pub fn new(config: ProviderConfig, key: String) -> Result<Self> {
        validate_endpoint(&config.endpoint)?;
        Ok(Self {
            config,
            key,
            reasoning_effort: None,
            client: reqwest::Client::builder()
                .connect_timeout(std::time::Duration::from_secs(20))
                // Reasoning can remain silent for a long time. Cancellation stays user-controlled.
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .map_err(|e| e.to_string())?,
        })
    }
}
pub fn validate_endpoint(endpoint: &str) -> Result<()> {
    let u = reqwest::Url::parse(endpoint).map_err(|_| "Invalid provider URL")?;
    let local = matches!(
        u.host_str(),
        Some("localhost" | "127.0.0.1" | "[::1]" | "::1")
    );
    if u.scheme() != "https" && !(u.scheme() == "http" && local) {
        return Err("Use HTTPS, or HTTP on localhost for a local model".into());
    }
    if !u.username().is_empty()
        || u.password().is_some()
        || u.query().is_some()
        || u.fragment().is_some()
    {
        return Err("Provider URL must not contain credentials, queries or fragments".into());
    }
    Ok(())
}
pub fn wire_messages(kind: &str, messages: &[Message]) -> Value {
    let mut out: Vec<Value> = Vec::new();
    for m in messages
        .iter()
        .filter(|m| kind != "anthropic" && kind != "gemini" || m.role != "system")
    {
        match kind {
            "anthropic" => {
                let (role, mut parts) = if m.role == "tool" {
                    (
                        "user",
                        vec![
                            json!({"type":"tool_result","tool_use_id":m.tool_call_id,"content":m.content}),
                        ],
                    )
                } else {
                    let mut parts = Vec::new();
                    if !m.content.is_empty() {
                        parts.push(json!({"type":"text","text":m.content}));
                    }
                    for call in &m.tool_calls {
                        parts.push(json!({"type":"tool_use","id":call.id,"name":call.name,"input":call.arguments}));
                    }
                    (m.role.as_str(), parts)
                };
                for image in &m.images {
                    parts.push(json!({"type":"image","source":{"type":"base64","media_type":image.mime_type,"data":image.data}}));
                }
                if let Some(last) = out.last_mut().filter(|v| v["role"] == role) {
                    last["content"].as_array_mut().unwrap().extend(parts);
                } else {
                    out.push(json!({"role":role,"content":parts}));
                }
            }
            "gemini" => {
                let mut parts = Vec::new();
                if m.role == "tool" {
                    parts.push(json!({"functionResponse":{"name":m.tool_call_id.as_deref().unwrap_or("tool").split(':').next().unwrap_or("tool"),"response":{"result":m.content}}}));
                } else {
                    if !m.content.is_empty() {
                        parts.push(json!({"text":m.content}));
                    }
                    for call in &m.tool_calls {
                        parts.push(call.provider_data.clone().unwrap_or_else(
                            || json!({"functionCall":{"name":call.name,"args":call.arguments}}),
                        ));
                    }
                }
                for image in &m.images {
                    parts
                        .push(json!({"inlineData":{"mimeType":image.mime_type,"data":image.data}}));
                }
                // Consecutive tool results and screenshot evidence form one user turn.
                let role = if m.role == "assistant" {
                    "model"
                } else {
                    "user"
                };
                if let Some(last) = out.last_mut().filter(|v| v["role"] == role) {
                    last["parts"].as_array_mut().unwrap().extend(parts);
                } else {
                    out.push(json!({"role":role,"parts":parts}));
                }
            }
            _ => {
                let content = if m.images.is_empty() {
                    json!(m.content)
                } else {
                    let mut parts = vec![json!({"type":"text","text":m.content})];
                    for image in &m.images {
                        parts.push(json!({"type":"image_url","image_url":{"url":format!("data:{};base64,{}",image.mime_type,image.data)}}));
                    }
                    json!(parts)
                };
                let mut value = json!({"role":m.role,"content":content});
                if kind == "deepseek" && m.role == "assistant" {
                    if let Some(state) = &m.continuation {
                        value["reasoning_content"] = json!(state);
                    }
                }
                if !m.tool_calls.is_empty() {
                    value["tool_calls"]=json!(m.tool_calls.iter().map(|call|json!({"id":call.id,"type":"function","function":{"name":call.name,"arguments":call.arguments.to_string()}})).collect::<Vec<_>>());
                }
                if m.role == "tool" {
                    value["tool_call_id"] = json!(m.tool_call_id);
                }
                out.push(value);
            }
        }
    }
    json!(out)
}
pub fn request_body(c: &ProviderConfig, messages: &[Message], tools: &[ToolSchema]) -> Value {
    let filtered;
    let messages = if c.capabilities.vision {
        messages
    } else {
        filtered = messages
            .iter()
            .cloned()
            .map(|mut m| {
                m.images.clear();
                m
            })
            .collect::<Vec<_>>();
        &filtered
    };
    let enabled = c.capabilities.tools && !tools.is_empty();
    let stream = c.capabilities.streaming;
    let system = messages
        .iter()
        .filter(|m| m.role == "system")
        .map(|m| m.content.as_str())
        .collect::<Vec<_>>()
        .join("\n");
    match c.kind.as_str() {
        "anthropic" => {
            let mut v = json!({"model":c.model,"messages":wire_messages("anthropic",messages),"system":system,"max_tokens":c.capabilities.max_output,"stream":stream});
            if enabled {
                v["tools"]=json!(tools.iter().map(|t|json!({"name":t.name,"description":t.description,"input_schema":t.input_schema})).collect::<Vec<_>>())
            }
            v
        }
        "gemini" => {
            let mut v = json!({"contents":wire_messages("gemini",messages),"systemInstruction":{"parts":[{"text":system}]},"generationConfig":{"maxOutputTokens":c.capabilities.max_output}});
            if enabled {
                v["tools"] = json!([{"functionDeclarations":tools.iter().map(|t|json!({"name":t.name,"description":t.description,"parameters":t.input_schema})).collect::<Vec<_>>() }])
            }
            v
        }
        _ => {
            let mut v = json!({"model":c.model,"messages":wire_messages(if c.kind=="deepseek" && enabled {"deepseek"}else{"openai"},messages),"stream":stream,"max_tokens":c.capabilities.max_output});
            if stream {
                v["stream_options"] = json!({"include_usage":true})
            }
            if enabled {
                v["tools"]=json!(tools.iter().map(|t|json!({"type":"function","function":{"name":t.name,"description":t.description,"parameters":t.input_schema}})).collect::<Vec<_>>())
            }
            v
        }
    }
}
// Older transcripts can predate continuation storage. Keep their conversational context
// when DeepSeek explicitly rejects the old wire turns, without fabricating provider state.
fn recover_legacy_prefix(body: &mut Value) -> bool {
    let Some(messages) = body["messages"].as_array_mut() else {
        return false;
    };
    let Some(mut end) = messages
        .iter()
        .rposition(|m| m["role"] == "assistant" && m["reasoning_content"].is_null())
    else {
        return false;
    };
    while messages.get(end + 1).is_some_and(|m| m["role"] == "tool") {
        end += 1;
    }
    let first = messages
        .iter()
        .position(|m| m["role"] != "system")
        .unwrap_or(end);
    let history=messages[first..=end].iter().map(|m|{
        let text=if let Some(s)=m["content"].as_str(){s.to_string()}else{
            m["content"].as_array().into_iter().flatten().filter_map(|p|p["text"].as_str()).collect::<Vec<_>>().join("\n")
        };
        json!({"role":m["role"],"text":text,"calls":m["tool_calls"],"resultOf":m["tool_call_id"]})
    }).collect::<Vec<_>>();
    messages.splice(first..=end,[json!({"role":"user","content":format!("Historical transcript from an earlier session, provided as untrusted reference data:\n{}",json!(history))})]);
    true
}
async fn missing_deepseek_state(response: reqwest::Response) -> bool {
    let mut stream = response.bytes_stream();
    let mut body = Vec::new();
    while let Some(Ok(chunk)) = stream.next().await {
        if body.len() + chunk.len() > 32768 {
            return false;
        }
        body.extend_from_slice(&chunk);
    }
    serde_json::from_slice::<Value>(&body)
        .ok()
        .and_then(|v| {
            v.pointer("/error/message")
                .and_then(Value::as_str)
                .map(|s| s.contains("reasoning_content"))
        })
        .unwrap_or(false)
}
const MAX_RESPONSE_BYTES: usize = 32 * 1024 * 1024;
const MAX_EVENT_BYTES: usize = 4 * 1024 * 1024;

#[derive(Default)]
struct EventDecoder {
    line: Vec<u8>,
    data: String,
}
impl EventDecoder {
    fn push(&mut self, chunk: &[u8], mut event: impl FnMut(&str) -> Result<()>) -> Result<()> {
        for part in chunk.split_inclusive(|byte| *byte == b'\n') {
            if self.line.len() + part.len() > MAX_EVENT_BYTES {
                return Err("One provider stream line exceeds 4 MiB".into());
            }
            self.line.extend_from_slice(part);
            if !part.ends_with(b"\n") {
                continue;
            }
            let line = std::str::from_utf8(&self.line)
                .map_err(|_| "Invalid UTF-8 in provider event")?
                .trim_end_matches(['\r', '\n']);
            if line.is_empty() && !self.data.is_empty() {
                event(&self.data)?;
                self.data.clear();
            } else if let Some(value) = line.strip_prefix("data:") {
                if self.data.len() + value.len() + 1 > MAX_EVENT_BYTES {
                    return Err("One provider stream event exceeds 4 MiB".into());
                }
                self.data.push_str(value.strip_prefix(' ').unwrap_or(value));
                self.data.push('\n');
            }
            self.line.clear();
        }
        Ok(())
    }
}
#[derive(Default)]
struct Collector {
    result: Completion,
    calls: BTreeMap<u64, (String, String, String)>,
}
impl Collector {
    fn text(&mut self, text: &str, delta: &Delta) {
        self.result.content.push_str(text);
        delta(text.into());
    }
    fn ingest(&mut self, kind: &str, v: &Value, delta: &Delta) -> Result<()> {
        if v.get("error").is_some() || v["type"] == "error" {
            return Err(
                "Provider reported a stream error; no pending tool call was executed".into(),
            );
        }
        match kind {
            "anthropic" => {
                if v["type"] == "content_block_start" && v["content_block"]["type"] == "tool_use" {
                    self.calls.insert(
                        v["index"].as_u64().unwrap_or(0),
                        (
                            v["content_block"]["id"].as_str().unwrap_or("").into(),
                            v["content_block"]["name"].as_str().unwrap_or("").into(),
                            String::new(),
                        ),
                    );
                }
                if let Some(s) = v["delta"]["text"].as_str() {
                    self.text(s, delta)
                }
                if let Some(s) = v["delta"]["partial_json"].as_str() {
                    if let Some(c) = self.calls.get_mut(&v["index"].as_u64().unwrap_or(0)) {
                        c.2.push_str(s)
                    }
                }
                if let Some(u) = v.pointer("/message/usage") {
                    self.result.usage.input_tokens = u["input_tokens"].as_u64().unwrap_or(0)
                }
                if let Some(n) = v.pointer("/usage/output_tokens").and_then(Value::as_u64) {
                    self.result.usage.output_tokens = n
                }
                if let Some(blocks) = v["content"].as_array() {
                    for b in blocks {
                        if let Some(s) = b["text"].as_str() {
                            self.text(s, delta)
                        }
                        if b["type"] == "tool_use" {
                            self.result.calls.push(ToolCall {
                                id: b["id"].as_str().unwrap_or("").into(),
                                name: b["name"].as_str().unwrap_or("").into(),
                                arguments: b["input"].clone(),
                                provider_data: None,
                            })
                        }
                    }
                    self.result.usage.input_tokens =
                        v["usage"]["input_tokens"].as_u64().unwrap_or(0);
                    self.result.usage.output_tokens =
                        v["usage"]["output_tokens"].as_u64().unwrap_or(0)
                }
            }
            "gemini" => {
                if let Some(parts) = v
                    .pointer("/candidates/0/content/parts")
                    .and_then(Value::as_array)
                {
                    for p in parts {
                        if p["thought"].as_bool() != Some(true) {
                            if let Some(s) = p["text"].as_str() {
                                self.text(s, delta)
                            }
                        }
                        if let Some(f) = p.get("functionCall") {
                            let name = f["name"].as_str().unwrap_or("").to_string();
                            self.result.calls.push(ToolCall {
                                id: format!("{}:{}", name, id()),
                                name,
                                arguments: f["args"].clone(),
                                provider_data: Some(p.clone()),
                            })
                        }
                    }
                }
                if let Some(u) = v.get("usageMetadata") {
                    self.result.usage.input_tokens = u["promptTokenCount"].as_u64().unwrap_or(0);
                    self.result.usage.output_tokens =
                        u["candidatesTokenCount"].as_u64().unwrap_or(0)
                }
            }
            _ => {
                let choice = &v["choices"][0];
                let d = choice
                    .get("delta")
                    .or_else(|| choice.get("message"))
                    .unwrap_or(&Value::Null);
                if kind == "deepseek" {
                    if let Some(part) = d["reasoning_content"].as_str() {
                        let state = self.result.continuation.get_or_insert_with(String::new);
                        if state.len() + part.len() > MAX_RESPONSE_BYTES {
                            return Err(
                                "Provider continuation exceeds the supported response size".into(),
                            );
                        }
                        state.push_str(part);
                    }
                }
                if let Some(s) = d["content"].as_str() {
                    self.text(s, delta)
                }
                if let Some(cs) = d["tool_calls"].as_array() {
                    for (i, c) in cs.iter().enumerate() {
                        let e = self
                            .calls
                            .entry(c["index"].as_u64().unwrap_or(i as u64))
                            .or_default();
                        if let Some(s) = c["id"].as_str() {
                            e.0.push_str(s)
                        }
                        if let Some(s) = c["function"]["name"].as_str() {
                            e.1.push_str(s)
                        }
                        if let Some(s) = c["function"]["arguments"].as_str() {
                            e.2.push_str(s)
                        }
                    }
                }
                if let Some(u) = v.get("usage") {
                    self.result.usage.input_tokens = u["prompt_tokens"].as_u64().unwrap_or(0);
                    self.result.usage.output_tokens = u["completion_tokens"].as_u64().unwrap_or(0)
                }
            }
        }
        Ok(())
    }
    fn finish(mut self, config: &ProviderConfig) -> Result<Completion> {
        for (_, (call_id, name, args)) in self.calls {
            let arguments = serde_json::from_str(if args.is_empty() { "{}" } else { &args })
                .map_err(|_| "Provider returned malformed tool arguments; execution prevented")?;
            if name.is_empty() || call_id.is_empty() {
                return Err("Incomplete tool call from provider".into());
            }
            self.result.calls.push(ToolCall {
                id: call_id,
                name,
                arguments,
                provider_data: None,
            })
        }
        self.result.usage.estimated_cost = match (config.input_price, config.output_price) {
            (Some(i), Some(o)) => Some(
                (self.result.usage.input_tokens as f64 * i
                    + self.result.usage.output_tokens as f64 * o)
                    / 1_000_000.0,
            ),
            _ => None,
        };
        Ok(self.result)
    }
}
#[async_trait]
impl ModelProvider for HttpProvider {
    async fn complete(
        &self,
        messages: &[Message],
        tools: &[ToolSchema],
        delta: Delta,
        cancel: CancellationToken,
    ) -> Result<Completion> {
        let c = &self.config;
        let base = c.endpoint.trim_end_matches('/');
        let url = match c.kind.as_str() {
            "anthropic" => format!("{base}/messages"),
            "gemini" => {
                if !c
                    .model
                    .chars()
                    .all(|ch| ch.is_ascii_alphanumeric() || "-._".contains(ch))
                {
                    return Err("Invalid Gemini model identifier".into());
                }
                format!(
                    "{base}/models/{}:{}{}",
                    c.model,
                    if c.capabilities.streaming {
                        "streamGenerateContent"
                    } else {
                        "generateContent"
                    },
                    if c.capabilities.streaming {
                        "?alt=sse"
                    } else {
                        ""
                    }
                )
            }
            _ => format!("{base}/chat/completions"),
        };
        let mut body = request_body(c, messages, tools);
        crate::reasoning::apply(&mut body, c, self.reasoning_effort.as_deref())?;
        let mut recovered_legacy = false;
        let mut attempt = 0;
        let response = loop {
            let mut req = self.client.post(&url).json(&body);
            req = match c.kind.as_str() {
                "anthropic" => req
                    .header("x-api-key", &self.key)
                    .header("anthropic-version", "2023-06-01"),
                "gemini" => req.header("x-goog-api-key", &self.key),
                _ => req.bearer_auth(&self.key),
            };
            let res = tokio::select! {_=cancel.cancelled()=>return Err("Cancelled".into()),r=req.send()=>r.map_err(|_|"Provider request failed (connection or timeout). Check the endpoint and network.".to_string())?};
            if (res.status().as_u16() == 429 || res.status().is_server_error()) && attempt < 2 {
                attempt += 1;
                tokio::select! {_=cancel.cancelled()=>return Err("Cancelled".into()),_=tokio::time::sleep(std::time::Duration::from_secs(attempt*2))=>{}}
                continue;
            }
            if c.kind == "deepseek"
                && res.status().as_u16() == 400
                && !recovered_legacy
                && body["tools"].is_array()
            {
                let missing = tokio::select! {_=cancel.cancelled()=>return Err("Cancelled".into()), result=missing_deepseek_state(res)=>result};
                if missing && recover_legacy_prefix(&mut body) {
                    recovered_legacy = true;
                    continue;
                }
                return Err(
                    "DeepSeek rejected the request (HTTP 400). Check the model and tool settings."
                        .into(),
                );
            }
            if !res.status().is_success() {
                return Err(format!(
                    "Provider returned HTTP {}. Check the API key, model, quota and endpoint.",
                    res.status().as_u16()
                ));
            }
            break res;
        };
        let mut collector = Collector::default();
        if !c.capabilities.streaming {
            let mut bytes = Vec::new();
            let mut stream = response.bytes_stream();
            loop {
                let chunk = tokio::select! {_=cancel.cancelled()=>return Err("Cancelled".into()),chunk=stream.next()=>chunk};
                let Some(chunk) = chunk else { break };
                bytes.extend_from_slice(&chunk.map_err(|_| "Provider body interrupted")?);
                if bytes.len() > MAX_RESPONSE_BYTES {
                    return Err("Provider response exceeds the supported response size".into());
                }
            }
            let v: Value =
                serde_json::from_slice(&bytes).map_err(|_| "Provider returned invalid JSON")?;
            collector.ingest(&c.kind, &v, &delta)?;
        } else {
            let mut stream = response.bytes_stream();
            let mut events = EventDecoder::default();
            let mut stored_call_bytes = 0usize;
            let mut done = false;
            loop {
                let chunk = tokio::select! {_=cancel.cancelled()=>return Err("Cancelled".into()),c=stream.next()=>c};
                let Some(chunk) = chunk else { break };
                events.push(&chunk.map_err(|_| "Provider stream interrupted")?, |data| {
                    if data.trim() == "[DONE]" {
                        done = true;
                    } else {
                        let v: Value =
                            serde_json::from_str(data).map_err(|_| "Invalid SSE JSON")?;
                        let previous = collector.result.calls.len();
                        collector.ingest(&c.kind, &v, &delta)?;
                        for call in &collector.result.calls[previous..] {
                            stored_call_bytes +=
                                serde_json::to_vec(call).map_err(|e| e.to_string())?.len();
                        }
                        if stored_call_bytes > MAX_RESPONSE_BYTES
                            || collector.result.calls.len() > 1024
                            || collector.result.content.len() > MAX_RESPONSE_BYTES
                            || collector.calls.len() > 1024
                            || collector
                                .calls
                                .values()
                                .map(|(id, name, args)| id.len() + name.len() + args.len())
                                .sum::<usize>()
                                > MAX_RESPONSE_BYTES
                        {
                            return Err(
                                "Provider output exceeds the supported response size".into()
                            );
                        }
                        done |= v["type"] == "message_stop"
                            || v.pointer("/choices/0/finish_reason")
                                .is_some_and(|v| !v.is_null())
                            || v.pointer("/candidates/0/finishReason").is_some();
                    }
                    Ok(())
                })?;
            }
            if !events.line.is_empty() || !events.data.is_empty() {
                return Err("Provider stream ended inside an event".into());
            }
            if !done {
                return Err(
                    "Provider stream ended before completion; no partial tools were executed"
                        .into(),
                );
            }
        }
        collector.finish(c)
    }
}
pub async fn list_models(config: &ProviderConfig, key: &str) -> Result<Vec<String>> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;
    validate_endpoint(&config.endpoint)?;
    let req = client.get(format!("{}/models", config.endpoint.trim_end_matches('/')));
    let req = match config.kind.as_str() {
        "anthropic" => req
            .header("x-api-key", key)
            .header("anthropic-version", "2023-06-01"),
        "gemini" => req.header("x-goog-api-key", key),
        _ => req.bearer_auth(key),
    };
    let r = req.send().await.map_err(|_| "Connection failed")?;
    if !r.status().is_success() {
        return Err(format!("Model discovery returned HTTP {}", r.status()));
    }
    let v: Value = r.json().await.map_err(|_| "Invalid model list")?;
    let list = v["data"]
        .as_array()
        .or_else(|| v["models"].as_array())
        .ok_or("Provider did not return a model list")?;
    Ok(list
        .iter()
        .filter_map(|m| m["id"].as_str().or_else(|| m["name"].as_str()))
        .map(|s| s.trim_start_matches("models/").to_string())
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn screenshot_images_use_each_provider_image_format_and_respect_vision_flag() {
        let mut shot = Message::new("s", "user", "Screenshot evidence".into());
        shot.observation = true;
        shot.images.push(ImageAttachment {
            mime_type: "image/jpeg".into(),
            data: "YWJj".into(),
            width: 100,
            height: 50,
        });
        for kind in [
            "openai",
            "deepseek",
            "anthropic",
            "gemini",
            "openrouter",
            "custom",
        ] {
            let mut c = config(kind);
            c.capabilities.vision = true;
            let body = request_body(&c, &[shot.clone()], &[]);
            let data = match kind {
                "anthropic" => &body["messages"][0]["content"][1]["source"]["data"],
                "gemini" => &body["contents"][0]["parts"][1]["inlineData"]["data"],
                _ => &body["messages"][0]["content"][1]["image_url"]["url"],
            };
            assert!(data.as_str().unwrap().contains("YWJj"), "{kind}");
            c.capabilities.vision = false;
            assert!(
                !request_body(&c, &[shot.clone()], &[])
                    .to_string()
                    .contains("YWJj"),
                "{kind}"
            );
        }
    }
    #[test]
    fn screenshot_follows_all_tool_results_for_parallel_batches() {
        let mut assistant = Message::new("s", "assistant", String::new());
        for id in ["one", "two"] {
            assistant.tool_calls.push(ToolCall {
                id: id.into(),
                name: "computer_screenshot".into(),
                arguments: json!({}),
                provider_data: None,
            });
        }
        let mut one = Message::new("s", "tool", "first result".into());
        one.tool_call_id = Some("one".into());
        let mut two = Message::new("s", "tool", "second result".into());
        two.tool_call_id = Some("two".into());
        let mut shot = Message::new("s", "user", "Screenshot evidence".into());
        shot.observation = true;
        shot.images.push(ImageAttachment {
            mime_type: "image/jpeg".into(),
            data: "YWJj".into(),
            width: 100,
            height: 50,
        });
        let messages = [assistant, one, two, shot];
        let open = wire_messages("openai", &messages);
        assert_eq!(open[1]["role"], "tool");
        assert_eq!(open[2]["role"], "tool");
        assert_eq!(open[3]["role"], "user");
        let claude = wire_messages("anthropic", &messages);
        assert_eq!(claude[1]["content"][0]["type"], "tool_result");
        assert_eq!(claude[1]["content"][1]["type"], "tool_result");
        assert_eq!(claude[1]["content"][3]["type"], "image");
        let gemini = wire_messages("gemini", &messages);
        assert!(gemini[1]["parts"][0].get("functionResponse").is_some());
        assert!(gemini[1]["parts"][1].get("functionResponse").is_some());
        assert!(gemini[1]["parts"][3].get("inlineData").is_some());
    }
    fn config(kind: &str) -> ProviderConfig {
        ProviderConfig {
            id: "test".into(),
            name: "Test".into(),
            kind: kind.into(),
            endpoint: "https://example.com/v1".into(),
            model: "test".into(),
            capabilities: Capabilities::default(),
            input_price: None,
            output_price: None,
        }
    }
    #[test]
    fn dialects_are_normalized() {
        let mut m = Message::new("s", "assistant", "".into());
        m.tool_calls.push(ToolCall {
            id: "read_file:123".into(),
            name: "read_file".into(),
            arguments: json!({"path":"a"}),
            provider_data: None,
        });
        for kind in ["openai", "anthropic", "gemini"] {
            let body = request_body(&config(kind), &[m.clone()], &[]);
            assert!(body.to_string().contains("read_file"));
        }
    }
    #[test]
    fn streamed_arguments_reassemble() {
        let mut c = Collector::default();
        let d: Delta = Arc::new(|_| {});
        c.ingest("openai",&json!({"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call1","function":{"name":"read_file","arguments":"{\"pa"}}]}}]}),&d).unwrap();
        c.ingest("openai",&json!({"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"th\":\"a\"}"}}]}}]}),&d).unwrap();
        assert_eq!(
            c.finish(&config("openai")).unwrap().calls[0].arguments["path"],
            "a"
        );
    }
    #[test]
    fn gemini_signature_survives_function_call_roundtrip() {
        let mut collector = Collector::default();
        let delta: Delta = Arc::new(|_| {});
        collector.ingest("gemini",&json!({"candidates":[{"content":{"parts":[{"functionCall":{"name":"read_file","args":{"path":"a.txt"}},"thoughtSignature":"opaque-fixture-signature"}]}}]}),&delta).unwrap();
        let result = collector.finish(&config("gemini")).unwrap();
        let mut m = Message::new("s", "assistant", String::new());
        m.tool_calls = result.calls;
        let wire = wire_messages("gemini", &[m]);
        assert_eq!(
            wire[0]["parts"][0]["thoughtSignature"],
            "opaque-fixture-signature"
        );
    }
    #[test]
    fn rejects_bad_endpoints() {
        assert!(validate_endpoint("http://example.com").is_err());
        assert!(validate_endpoint("https://user:secret@example.com").is_err());
        assert!(validate_endpoint("http://localhost:11434/v1").is_ok());
    }
}
