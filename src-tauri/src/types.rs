use serde::{Deserialize, Serialize};
use serde_json::Value;
pub type Result<T> = std::result::Result<T, String>;
pub fn id() -> String {
    uuid::Uuid::new_v4().to_string()
}
pub fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub name: String,
    pub path: String,
    pub created_at: u64,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: String,
    pub project_id: String,
    pub title: String,
    pub provider_id: String,
    pub model: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reasoning_effort: Option<String>,
    pub status: String,
    pub created_at: u64,
    #[serde(default)]
    pub execution_target: Option<String>,
    #[serde(default)]
    pub enabled_skills: Vec<String>,
}
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub estimated_cost: Option<f64>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    pub arguments: Value,
    /// Opaque provider state (e.g. Gemini thought signatures), never instructions.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider_data: Option<Value>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageAttachment {
    pub mime_type: String,
    pub data: String,
    pub width: u32,
    pub height: u32,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    pub id: String,
    pub session_id: String,
    pub role: String,
    pub content: String,
    #[serde(default)]
    pub tool_calls: Vec<ToolCall>,
    pub tool_call_id: Option<String>,
    pub created_at: u64,
    #[serde(default)]
    pub usage: Usage,
    #[serde(default)]
    pub images: Vec<ImageAttachment>,
    #[serde(default)]
    pub observation: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub author: Option<ResponseAuthor>,
    /// Hydrated only for the originating provider. Never serialized into UI or audit messages.
    #[serde(skip)]
    pub continuation: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResponseAuthor {
    pub provider: String,
    pub model: String,
}

impl Message {
    pub fn new(session: &str, role: &str, content: String) -> Self {
        Self {
            id: id(),
            session_id: session.into(),
            role: role.into(),
            content,
            tool_calls: vec![],
            tool_call_id: None,
            created_at: now(),
            usage: Usage::default(),
            images: Vec::new(),
            observation: false,
            author: None,
            continuation: None,
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Capabilities {
    pub tools: bool,
    pub streaming: bool,
    pub vision: bool,
    pub structured_output: bool,
    pub reasoning: bool,
    pub context_window: u64,
    pub max_output: u64,
    pub source: String,
}
impl Default for Capabilities {
    fn default() -> Self {
        Self {
            tools: true,
            streaming: true,
            vision: false,
            structured_output: false,
            reasoning: false,
            context_window: 32000,
            max_output: 4096,
            source: "User configuration; verify against model documentation".into(),
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderConfig {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub endpoint: String,
    pub model: String,
    #[serde(default)]
    pub capabilities: Capabilities,
    pub input_price: Option<f64>,
    pub output_price: Option<f64>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolSchema {
    pub name: String,
    pub description: String,
    pub input_schema: Value,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    #[serde(default)]
    pub hidden_from_chat: bool,
    pub id: String,
    pub session_id: String,
    pub path: String,
    pub before: Option<String>,
    pub after: Option<String>,
    pub status: String,
    pub created_at: u64,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentEvent {
    pub session_id: String,
    pub kind: String,
    pub data: Value,
    pub created_at: u64,
}
pub type EventSink = std::sync::Arc<dyn Fn(AgentEvent) + Send + Sync>;
pub fn emit(sink: &EventSink, session: &str, kind: &str, data: Value) {
    sink(AgentEvent {
        session_id: session.into(),
        kind: kind.into(),
        data,
        created_at: now(),
    });
}
