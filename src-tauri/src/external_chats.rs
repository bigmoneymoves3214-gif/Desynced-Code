//! Local, read-only transcript discovery. Imported copies contain ordinary visible history only.
use crate::{store::Store, types::*};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs::{File, Metadata},
    io::{BufRead, BufReader, Read, Seek, SeekFrom},
    path::{Component, Path, PathBuf},
    sync::Mutex,
    time::UNIX_EPOCH,
};
const CACHE: &str = "externalChatCache";
const MAX_FILES: usize = 2000;
const MAX_ENTRIES: usize = 20_000;
const MAX_FILE: u64 = 64 * 1024 * 1024;
const MAX_SCAN: u64 = 256 * 1024 * 1024;
const MAX_LINE: usize = 2 * 1024 * 1024;
const MAX_RECORDS: usize = 100_000;
const MAX_MESSAGES: usize = 4000;
const MAX_TEXT: usize = 8 * 1024 * 1024;
static MUTATIONS: Mutex<()> = Mutex::new(());
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalChat {
    pub id: String,
    pub source: String,
    pub title: String,
    pub cwd: Option<String>,
    pub modified_at: u64,
    pub message_count: usize,
    pub imported_session_id: Option<String>,
    pub warnings: Vec<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
struct Fingerprint {
    size: u64,
    modified_ns: u64,
    created_ns: u64,
}
#[derive(Clone, Serialize, Deserialize)]
struct Cached {
    #[serde(default)]
    source_id: Option<String>,
    chat: ExternalChat,
    path: PathBuf,
    fingerprint: Fingerprint,
}
#[derive(Clone)]
struct Root {
    source: String,
    path: PathBuf,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Visible {
    role: String,
    content: String,
    created_at: u64,
}
#[derive(Clone)]
struct Entry {
    message: Visible,
    id: Option<String>,
    turn: Option<String>,
    representation: u8,
    line: usize,
}
struct Parsed {
    messages: Vec<Visible>,
    title: Option<String>,
    cwd: Option<String>,
    source_id: Option<String>,
    warnings: Vec<String>,
    partial: bool,
    hidden: bool,
    bytes: u64,
}
fn warn(warnings: &mut Vec<String>, message: &str) {
    if warnings.len() < 30 && !warnings.iter().any(|w| w == message) {
        warnings.push(message.into());
    }
}
fn clean_title(text: &str) -> String {
    text.chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(100)
        .collect()
}
fn field(value: &Value, key: &str, max: usize) -> Option<String> {
    value[key]
        .as_str()
        .filter(|s| !s.is_empty() && s.len() <= max)
        .map(str::to_string)
}
fn timestamp(value: &Value) -> u64 {
    value.as_u64().unwrap_or_else(|| {
        value
            .as_str()
            .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
            .map(|d| d.timestamp().max(0) as u64)
            .unwrap_or(0)
    })
}
fn fp(metadata: &Metadata) -> Fingerprint {
    let nanos = |time: std::io::Result<std::time::SystemTime>| {
        time.ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_nanos().min(u128::from(u64::MAX)) as u64)
            .unwrap_or(0)
    };
    Fingerprint {
        size: metadata.len(),
        modified_ns: nanos(metadata.modified()),
        created_ns: nanos(metadata.created()),
    }
}
fn is_link(metadata: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes() & 0x400 != 0 {
            return true;
        }
    }
    metadata.file_type().is_symlink()
}
fn validate_chain(path: &Path) -> Result<()> {
    if !path.is_absolute()
        || path
            .components()
            .any(|c| matches!(c, Component::ParentDir | Component::CurDir))
    {
        return Err("Chat source must be an absolute normalized local path".into());
    }
    let mut current = PathBuf::new();
    for part in path.components() {
        current.push(part.as_os_str());
        if matches!(part, Component::Prefix(_)) {
            continue;
        }
        let m = std::fs::symlink_metadata(&current).map_err(|_| "Chat source is unavailable")?;
        if is_link(&m) {
            return Err("Linked or reparse-point chat sources are not followed".into());
        }
    }
    Ok(())
}
fn roots() -> (Vec<Root>, Vec<String>) {
    let mut out = Vec::new();
    let mut errors = Vec::new();
    let home =
        std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from);
    for (source, variable, default, suffixes) in [
        (
            "codex",
            "CODEX_HOME",
            ".codex",
            vec!["sessions", "archived_sessions"],
        ),
        ("claude", "CLAUDE_CONFIG_DIR", ".claude", vec!["projects"]),
    ] {
        let base = std::env::var_os(variable)
            .map(PathBuf::from)
            .or_else(|| home.as_ref().map(|h| h.join(default)));
        let Some(base) = base else {
            errors.push(format!("{source}: home directory was not available"));
            continue;
        };
        for suffix in suffixes {
            let path = base.join(suffix);
            if !path.exists() {
                continue;
            }
            if let Err(e) = validate_chain(&path) {
                errors.push(format!("{source}: {e}"));
                continue;
            }
            if !path.is_dir() {
                errors.push(format!("{source}: session source is not a directory"));
                continue;
            }
            out.push(Root {
                source: source.into(),
                path,
            });
        }
    }
    (out, errors)
}
fn allowed_path(path: &Path, source: &str, roots: &[Root]) -> Result<()> {
    if !roots
        .iter()
        .any(|r| r.source == source && path.starts_with(&r.path))
    {
        return Err("Chat source is outside the configured local history directories".into());
    }
    if path.extension().and_then(|s| s.to_str()) != Some("jsonl") {
        return Err("Unsupported chat source extension".into());
    }
    validate_chain(path)?;
    let metadata =
        std::fs::symlink_metadata(path).map_err(|_| "Original chat file is unavailable")?;
    if !metadata.is_file() || is_link(&metadata) {
        return Err("Only regular, non-linked chat files are supported".into());
    }
    Ok(())
}
fn open_source(path: &Path) -> Result<File> {
    #[cfg(unix)]
    {
        use std::{
            ffi::CString,
            os::{
                fd::{AsRawFd, FromRawFd},
                unix::ffi::OsStrExt,
            },
        };
        let mut file = File::open("/").map_err(|e| e.to_string())?;
        let names = path
            .components()
            .filter_map(|part| {
                if let Component::Normal(name) = part {
                    Some(name)
                } else {
                    None
                }
            })
            .collect::<Vec<_>>();
        for (i, name) in names.iter().enumerate() {
            let name = CString::new(name.as_bytes()).map_err(|_| "Invalid source path")?;
            let flags = libc::O_RDONLY
                | libc::O_CLOEXEC
                | libc::O_NOFOLLOW
                | if i + 1 == names.len() {
                    libc::O_NONBLOCK
                } else {
                    libc::O_DIRECTORY
                };
            let fd = unsafe { libc::openat(file.as_raw_fd(), name.as_ptr(), flags) };
            if fd < 0 {
                return Err("Could not open an unlinked regular chat source".into());
            }
            file = unsafe { File::from_raw_fd(fd) };
        }
        if !file.metadata().map_err(|e| e.to_string())?.is_file() {
            return Err("Chat source is not a regular file".into());
        }
        Ok(file)
    }
    #[cfg(not(unix))]
    {
        let mut options = std::fs::OpenOptions::new();
        options.read(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            options.custom_flags(0x00200000);
        }
        let file = options
            .open(path)
            .map_err(|_| "Could not open original chat")?;
        let meta = file
            .metadata()
            .map_err(|_| "Could not inspect chat source")?;
        if !meta.is_file() || is_link(&meta) {
            return Err("Chat source is not a regular non-linked file".into());
        }
        Ok(file)
    }
}
fn content(value: &Value, case_sensitive_text: bool) -> String {
    if let Some(text) = value.as_str() {
        return text.into();
    }
    value
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|v| {
                    let kind = v["type"].as_str().unwrap_or("");
                    if kind == "text"
                        || kind == "input_text"
                        || kind == "output_text"
                        || case_sensitive_text && kind == "Text"
                    {
                        v["text"].as_str()
                    } else {
                        None
                    }
                })
                .collect::<Vec<_>>()
                .join("\n")
        })
        .unwrap_or_default()
}
fn visible(role: &str, text: String, time: u64) -> Option<Visible> {
    if !matches!(role, "user" | "assistant") || text.trim().is_empty() {
        None
    } else {
        Some(Visible {
            role: role.into(),
            content: text,
            created_at: time,
        })
    }
}
fn push(entries: &mut Vec<Entry>, incoming: Entry) {
    if let Some(id) = incoming.id.as_ref() {
        if let Some(index) = entries
            .iter()
            .position(|e| e.id.as_ref() == Some(id) && e.message.role == incoming.message.role)
        {
            let line = entries[index].line;
            entries[index] = incoming;
            entries[index].line = line;
            return;
        }
    }
    if let Some(last) = entries.last_mut() {
        let same_turn = match (&last.turn, &incoming.turn) {
            (Some(a), Some(b)) => a == b,
            _ => true,
        };
        if last.representation != incoming.representation
            && last.message.role == incoming.message.role
            && last.message.content == incoming.message.content
            && same_turn
            && incoming.line.saturating_sub(last.line) <= 8
        {
            if incoming.representation > last.representation {
                *last = incoming;
            }
            return;
        }
    }
    entries.push(incoming);
}
#[derive(Default)]
struct History {
    entries: Vec<Entry>,
    turns: Vec<(String, usize)>,
    current: Option<String>,
}
impl History {
    fn begin(&mut self, key: String) {
        if self.current.as_ref() != Some(&key) {
            self.turns.push((key.clone(), self.entries.len()));
            self.current = Some(key);
        }
    }
    fn add(&mut self, mut entry: Entry) {
        let duplicate = entry.id.as_ref().and_then(|id| {
            self.entries
                .iter()
                .find(|e| e.id.as_ref() == Some(id) && e.message.role == entry.message.role)
        });
        if let Some(old) = duplicate {
            entry.turn = old.turn.clone();
            push(&mut self.entries, entry);
            return;
        }
        let paired = self.entries.last().is_some_and(|e| {
            e.representation != entry.representation
                && e.message.role == entry.message.role
                && e.message.content == entry.message.content
                && entry.line.saturating_sub(e.line) <= 8
        });
        if let Some(turn) = entry.turn.clone() {
            self.begin(turn);
        } else if self.current.is_none()
            || entry.message.role == "user"
                && !paired
                && self
                    .entries
                    .iter()
                    .any(|e| e.message.role == "user" && e.turn == self.current)
        {
            self.begin(format!("line-{}", entry.line));
        }
        entry.turn = entry.turn.or_else(|| self.current.clone());
        push(&mut self.entries, entry);
    }
    fn rollback(&mut self, n: usize) {
        if n == 0 {
            return;
        }
        let keep = self.turns.len().saturating_sub(n);
        if let Some((_, start)) = self.turns.get(keep) {
            self.entries.truncate(*start);
        } else if self.turns.is_empty() {
            self.entries.clear();
        }
        self.turns.truncate(keep);
        self.current = self.turns.last().map(|t| t.0.clone());
    }
}
fn display_allowed(value: &Value) -> bool {
    if value["moderation"].is_null() && value["moderated"].as_bool() != Some(true) {
        return true;
    }
    let display = &value["moderation"]["display"];
    display["version"].as_u64() == Some(1) && display["mode"].as_str() == Some("show")
}
fn restrict_answer(history: &mut History, id: Option<&str>) {
    let old = std::mem::take(&mut history.entries);
    let mut removed = Vec::new();
    for (i, entry) in old.into_iter().enumerate() {
        if entry.message.role == "assistant" && id.is_none_or(|id| entry.id.as_deref() == Some(id))
        {
            removed.push(i);
        } else {
            history.entries.push(entry);
        }
    }
    for (_, start) in &mut history.turns {
        *start = start.saturating_sub(removed.partition_point(|index| *index < *start));
    }
}
struct Codex {
    events: History,
    responses: History,
    had_events: bool,
    first_meta: bool,
    cwd: Option<String>,
    id: Option<String>,
    warnings: Vec<String>,
    hidden: bool,
    unsupported: bool,
}
impl Codex {
    fn new() -> Self {
        Self {
            events: History::default(),
            responses: History::default(),
            had_events: false,
            first_meta: false,
            cwd: None,
            id: None,
            warnings: vec![],
            hidden: false,
            unsupported: false,
        }
    }
    fn read(&mut self, v: &Value, line: usize) {
        let ty = v["type"].as_str().unwrap_or("");
        let p = &v["payload"];
        let time = timestamp(&v["timestamp"]);
        if ty == "session_meta" && !self.first_meta {
            self.first_meta = true;
            self.cwd = field(p, "cwd", 4096);
            self.id = field(p, "id", 256);
            self.hidden = p["source"].as_str().is_some_and(|v| {
                matches!(v, "subagent" | "sub_agent" | "agentworker" | "internal")
            }) || p["source"].get("subagent").is_some()
                || p["source"].get("internal").is_some()
                || p["thread_source"].as_str().is_some_and(|v| {
                    matches!(v, "subagent" | "memory_consolidation" | "guardian_review")
                });
            if !p["history_mode"].is_null()
                && !matches!(p["history_mode"].as_str(), Some("legacy" | "paginated"))
            {
                self.unsupported = true;
                warn(
                    &mut self.warnings,
                    "Unsupported Codex history mode; preview is partial and import is unavailable.",
                );
            }
            if [
                "history_base",
                "forked_from_ordinal_exclusive",
                "subagent_history_start_ordinal",
            ]
            .iter()
            .any(|k| !p[*k].is_null())
            {
                warn(&mut self.warnings,"This rollout references inherited/fork history; only messages stored in this file can be copied.");
            }
        }
        if ty == "compacted" {
            warn(&mut self.warnings,"Compaction instructions and replacement model context are excluded; visible messages are retained.");
            return;
        }
        if ty == "event_msg" {
            let kind = p["type"].as_str().unwrap_or("");
            if matches!(kind, "task_started" | "turn_started") {
                if let Some(turn) = field(p, "turn_id", 256) {
                    self.events.begin(turn.clone());
                    self.responses.begin(turn);
                }
                return;
            }
            if kind == "thread_rolled_back" {
                let n = p["num_turns"].as_u64().unwrap_or(0).min(usize::MAX as u64) as usize;
                self.events.rollback(n);
                self.responses.rollback(n);
                warn(
                    &mut self.warnings,
                    "Stored rolled-back turns were excluded from this transcript.",
                );
                return;
            }
            let candidate = if kind == "item_completed" {
                let item = &p["item"];
                let role = match item["type"].as_str() {
                    Some("UserMessage") => "user",
                    Some("AgentMessage") => "assistant",
                    _ => return,
                };
                self.had_events = true;
                self.responses = History::default();
                if role == "assistant" && !display_allowed(item) {
                    restrict_answer(&mut self.events, field(item, "id", 256).as_deref());
                    warn(&mut self.warnings,"Display-restricted assistant output was excluded from the saved chat projection.");
                    return;
                }
                visible(role, content(&item["content"], true), time).map(|message| Entry {
                    message,
                    id: field(item, "id", 256),
                    turn: field(p, "turn_id", 256),
                    representation: 2,
                    line,
                })
            } else if matches!(kind, "user_message" | "agent_message") {
                let role = if kind == "user_message" {
                    "user"
                } else {
                    "assistant"
                };
                self.had_events = true;
                self.responses = History::default();
                if role == "assistant" && !display_allowed(p) {
                    let id = field(p, "id", 256).or_else(|| field(p, "message_id", 256));
                    restrict_answer(&mut self.events, id.as_deref());
                    warn(&mut self.warnings,"Display-restricted assistant output was excluded from the saved chat projection.");
                    return;
                }
                visible(role, p["message"].as_str().unwrap_or("").into(), time).map(|message| {
                    Entry {
                        message,
                        id: field(p, "id", 256).or_else(|| field(p, "message_id", 256)),
                        turn: field(p, "turn_id", 256),
                        representation: 1,
                        line,
                    }
                })
            } else {
                None
            };
            if let Some(candidate) = candidate {
                self.had_events = true;
                self.responses = History::default();
                self.events.add(candidate);
            }
        } else if ty == "response_item" && p["type"] == "message" && !self.had_events {
            let role = p["role"].as_str().unwrap_or("");
            if !matches!(role, "user" | "assistant") {
                return;
            }
            let text = content(&p["content"], false);
            if role == "user" && is_scaffold(&text) {
                return;
            }
            if let Some(message) = visible(role, text, time) {
                self.responses.add(Entry {
                    message,
                    id: field(p, "id", 256),
                    turn: None,
                    representation: 0,
                    line,
                });
            }
        }
    }
    fn finish(
        mut self,
    ) -> (
        Vec<Visible>,
        Option<String>,
        Option<String>,
        Vec<String>,
        bool,
        bool,
    ) {
        let entries = if self.unsupported {
            Vec::new()
        } else if self.had_events {
            self.events.entries
        } else {
            if !self.responses.entries.is_empty() {
                warn(&mut self.warnings,"Legacy response-item text fallback was used; execution state and injected instruction scaffolding are not restored.");
            }
            self.responses.entries
        };
        (
            entries.into_iter().map(|e| e.message).collect(),
            self.cwd,
            self.id,
            self.warnings,
            self.hidden,
            self.unsupported,
        )
    }
}
fn is_scaffold(text: &str) -> bool {
    let text = text.trim_start();
    [
        "<environment_context>",
        "<user_instructions>",
        "# AGENTS.md instructions",
        "<permissions instructions>",
        "<system>",
        "<developer>",
    ]
    .iter()
    .any(|prefix| text.starts_with(prefix))
}
struct ClaudeNode {
    value: Value,
    line: usize,
}
fn claude_excluded(v: &Value, retracted: &HashSet<String>) -> bool {
    v["isMeta"].as_bool() == Some(true)
        || v["isSidechain"].as_bool() == Some(true)
        || v["isCompactSummary"].as_bool() == Some(true)
        || v["neutralizedByFork"].as_bool() == Some(true)
        || v["queueTranscriptOnly"].as_bool() == Some(true)
        || v["isVisibleInTranscriptOnly"].as_bool() == Some(true)
        || v["teamName"].as_str().is_some_and(|s| !s.is_empty())
        || v["uuid"].as_str().is_some_and(|s| retracted.contains(s))
}
fn claude_visible(v: &Value, retracted: &HashSet<String>) -> Option<Visible> {
    if claude_excluded(v, retracted) {
        return None;
    }
    let role = v["type"].as_str().unwrap_or("");
    if !matches!(role, "user" | "assistant") {
        return None;
    }
    let text = content(&v["message"]["content"], false);
    if role == "user" && is_scaffold(&text) {
        return None;
    }
    visible(role, text, timestamp(&v["timestamp"]))
}
type ClaudeProjection = (
    Vec<Visible>,
    Option<String>,
    Option<String>,
    Option<String>,
    Vec<String>,
);
fn claude_finish(
    nodes: HashMap<String, ClaudeNode>,
    loose: Vec<(usize, Value)>,
    mut warnings: Vec<String>,
) -> ClaudeProjection {
    let mut ordered = nodes
        .iter()
        .map(|(id, node)| (id.clone(), node))
        .collect::<Vec<_>>();
    ordered.sort_by_key(|(_, n)| n.line);
    let mut retracted = HashSet::new();
    let mut cwd = None;
    let mut session_id = None;
    let mut title = None;
    let mut ai_title = None;
    let mut metadata = ordered
        .iter()
        .map(|(_, n)| (n.line, &n.value))
        .chain(loose.iter().map(|(line, v)| (*line, v)))
        .collect::<Vec<_>>();
    metadata.sort_by_key(|(line, _)| *line);
    for (_, v) in metadata {
        if cwd.is_none() {
            cwd = field(v, "cwd", 4096);
        }
        if session_id.is_none() {
            session_id = field(v, "sessionId", 256);
        }
        if let Some(ids) = v["retractedMessageUuids"].as_array() {
            for id in ids.iter().filter_map(Value::as_str) {
                if id.len() <= 256 {
                    retracted.insert(id.into());
                }
            }
            warn(
                &mut warnings,
                "Retracted Claude records were excluded from the visible transcript.",
            );
        }
        if v["neutralizedByFork"].as_bool() == Some(true) {
            warn(
                &mut warnings,
                "Fork-neutralized Claude records were excluded.",
            );
        }
        if v["isCompactSummary"].as_bool() == Some(true) {
            warn(
                &mut warnings,
                "Generated compact summaries and cross-compaction logical links are excluded.",
            );
        }
        if let Some(t) = field(v, "customTitle", 2000) {
            title = Some(clean_title(&t));
        }
        if let Some(t) = field(v, "aiTitle", 2000) {
            ai_title = Some(clean_title(&t));
        }
    }
    if nodes.is_empty() {
        warn(
            &mut warnings,
            "No branch UUIDs were present; visible record order was used.",
        );
        return (
            loose
                .iter()
                .filter_map(|(_, v)| claude_visible(v, &retracted))
                .collect(),
            cwd,
            session_id,
            title.or(ai_title),
            warnings,
        );
    }
    let parents = nodes
        .values()
        .filter_map(|n| n.value["parentUuid"].as_str())
        .collect::<HashSet<_>>();
    let mut terminals = ordered
        .iter()
        .filter(|(id, _)| !parents.contains(id.as_str()))
        .collect::<Vec<_>>();
    terminals.sort_by_key(|(_, n)| std::cmp::Reverse(n.line));
    let mut candidates = Vec::new();
    for (leaf, _) in terminals {
        let mut key = Some(leaf.as_str());
        let mut seen = HashSet::new();
        while let Some(id) = key {
            if !seen.insert(id) {
                break;
            }
            let Some(node) = nodes.get(id) else { break };
            if matches!(node.value["type"].as_str(), Some("user" | "assistant")) {
                if !claude_excluded(&node.value, &retracted) {
                    candidates.push((node.line, id.to_string()));
                }
                break;
            }
            key = node.value["parentUuid"].as_str();
        }
    }
    let chosen = candidates
        .into_iter()
        .max_by_key(|(line, _)| *line)
        .map(|(_, id)| id);
    if chosen.is_none() && !nodes.is_empty() {
        warn(
            &mut warnings,
            "No valid acyclic main-chat branch could be projected; import is unavailable.",
        );
    }
    let mut chain = HashSet::new();
    let mut current = chosen.as_deref();
    while let Some(key) = current {
        if !chain.insert(key.to_string()) {
            warn(
                &mut warnings,
                "A cyclic branch link was detected; traversal stopped.",
            );
            break;
        }
        let Some(node) = nodes.get(key) else {
            warn(&mut warnings,"A parent chat record was unavailable; only the supported local branch can be copied.");
            break;
        };
        current = node.value["parentUuid"].as_str();
    }
    let response_ids = chain
        .iter()
        .filter_map(|key| nodes.get(key))
        .filter(|n| n.value["type"] == "assistant")
        .filter_map(|n| n.value["message"]["id"].as_str())
        .collect::<HashSet<_>>();
    let messages = ordered
        .into_iter()
        .filter(|(id, n)| {
            chain.contains(id)
                || n.value["type"] == "assistant"
                    && n.value["message"]["id"]
                        .as_str()
                        .is_some_and(|id| response_ids.contains(id))
        })
        .filter_map(|(_, n)| claude_visible(&n.value, &retracted))
        .collect();
    (messages, cwd, session_id, title.or(ai_title), warnings)
}
struct Line {
    bytes: Vec<u8>,
    oversized: bool,
    read: u64,
}
fn line(reader: &mut impl BufRead) -> Result<Option<Line>> {
    let mut out = Vec::new();
    let mut oversized = false;
    let mut read = 0u64;
    loop {
        let chunk = reader.fill_buf().map_err(|_| "Could not read local chat")?;
        if chunk.is_empty() {
            return Ok(if read == 0 {
                None
            } else {
                Some(Line {
                    bytes: out,
                    oversized,
                    read,
                })
            });
        }
        let newline = chunk.iter().position(|b| *b == b'\n');
        let count = newline.map(|n| n + 1).unwrap_or(chunk.len());
        if !oversized {
            let remaining = MAX_LINE.saturating_sub(out.len());
            out.extend_from_slice(&chunk[..count.min(remaining)]);
            if count > remaining {
                oversized = true;
                out.truncate(4096);
            }
        }
        read += count as u64;
        reader.consume(count);
        if newline.is_some() {
            return Ok(Some(Line {
                bytes: out,
                oversized,
                read,
            }));
        }
    }
}
fn compact_claude(v: &Value) -> Value {
    let role = v["type"].as_str().unwrap_or("");
    let text = if matches!(role, "user" | "assistant") && !claude_excluded(v, &HashSet::new()) {
        content(&v["message"]["content"], false)
    } else {
        String::new()
    };
    let mut compact = json!({"type":role,"uuid":v["uuid"],"parentUuid":v["parentUuid"],"sessionId":v["sessionId"],"cwd":v["cwd"],"timestamp":v["timestamp"],"message":{"id":v["message"]["id"],"content":text}});
    for flag in [
        "isMeta",
        "isSidechain",
        "isCompactSummary",
        "neutralizedByFork",
        "queueTranscriptOnly",
        "isVisibleInTranscriptOnly",
        "teamName",
        "customTitle",
        "aiTitle",
        "retractedMessageUuids",
    ] {
        if let Some(value) = v.get(flag) {
            compact[flag] = value.clone();
        }
    }
    compact
}
fn parse(path: &Path, source: &str) -> Result<(Parsed, Fingerprint)> {
    let mut file = open_source(path)?;
    let before = fp(&file
        .metadata()
        .map_err(|_| "Could not inspect original chat")?);
    let mut parsed = Parsed {
        messages: vec![],
        title: None,
        cwd: None,
        source_id: None,
        warnings: vec![],
        partial: false,
        hidden: false,
        bytes: 0,
    };
    if before.size > MAX_FILE {
        parsed.partial = true;
        warn(&mut parsed.warnings,"Only the first 64 MiB of this large rollout is scanned. The preview may omit later messages; a complete import is unavailable.");
    }
    let mut codex = Codex::new();
    let mut nodes: HashMap<String, ClaudeNode> = HashMap::new();
    let mut loose = Vec::new();
    let mut text_bytes = 0usize;
    let mut skipped_responses = false;
    let mut skipped_other = false;
    {
        let mut reader = BufReader::new(file.by_ref().take(before.size.min(MAX_FILE)));
        for index in 0..MAX_RECORDS {
            let Some(record) = line(&mut reader)? else {
                break;
            };
            parsed.bytes += record.read;
            if record.oversized {
                let prefix = String::from_utf8_lossy(&record.bytes)
                    .chars()
                    .filter(|c| !c.is_ascii_whitespace())
                    .collect::<String>();
                if source == "codex"
                    && prefix.starts_with("{\"timestamp\"")
                    && prefix.contains("\"type\":\"response_item\"")
                {
                    skipped_responses = true;
                } else {
                    skipped_other = true;
                }
                warn(&mut parsed.warnings,"Records above the 2 MiB per-line limit were skipped without allocating their payloads.");
                continue;
            }
            if record.bytes.iter().all(u8::is_ascii_whitespace) {
                continue;
            }
            let Ok(v) = serde_json::from_slice::<Value>(&record.bytes) else {
                parsed.partial = true;
                warn(&mut parsed.warnings,"Malformed or incomplete JSONL records were omitted; a complete import is unavailable.");
                continue;
            };
            if source == "codex" {
                codex.read(&v, index);
                let count = codex
                    .events
                    .entries
                    .len()
                    .max(codex.responses.entries.len());
                if count > MAX_MESSAGES
                    || matches!(v["type"].as_str(), Some("event_msg" | "response_item"))
                        && (codex
                            .events
                            .entries
                            .iter()
                            .map(|e| e.message.content.len())
                            .sum::<usize>()
                            + codex
                                .responses
                                .entries
                                .iter()
                                .map(|e| e.message.content.len())
                                .sum::<usize>())
                            > MAX_TEXT * 2
                {
                    parsed.partial = true;
                    warn(
                        &mut parsed.warnings,
                        "Conversation exceeds the 4,000-message / 8 MiB visible-text import limit.",
                    );
                    break;
                }
            } else {
                if v["type"] == "content-replacement" {
                    parsed.partial = true;
                    warn(&mut parsed.warnings,"Claude content-replacement mutations are unsupported; raw transcript text is not shown or imported.");
                }
                if v["isCompactSummary"].as_bool() == Some(true) {
                    warn(&mut parsed.warnings,"Generated compact summaries and cross-compaction logical links are excluded.");
                }
                if v["retractedMessageUuids"]
                    .as_array()
                    .is_some_and(|a| a.len() > MAX_MESSAGES * 2)
                {
                    parsed.partial = true;
                    warn(
                        &mut parsed.warnings,
                        "A retraction list exceeds the supported limit; import is unavailable.",
                    );
                    break;
                }
                let compact = compact_claude(&v);
                let len = compact["message"]["content"]
                    .as_str()
                    .map(str::len)
                    .unwrap_or(0);
                if let Some(uuid) = field(&compact, "uuid", 256) {
                    if let Some(old) = nodes.get(&uuid) {
                        text_bytes = text_bytes.saturating_sub(
                            old.value["message"]["content"]
                                .as_str()
                                .map(str::len)
                                .unwrap_or(0),
                        );
                    }
                    text_bytes += len;
                    nodes.insert(
                        uuid,
                        ClaudeNode {
                            value: compact,
                            line: index,
                        },
                    );
                } else {
                    text_bytes += len;
                    loose.push((index, compact));
                }
                if text_bytes > MAX_TEXT || nodes.len() + loose.len() > MAX_RECORDS {
                    parsed.partial = true;
                    warn(
                        &mut parsed.warnings,
                        "Conversation exceeds the supported visible-text/record limit.",
                    );
                    break;
                }
            }
            if index + 1 == MAX_RECORDS {
                parsed.partial = true;
                warn(
                    &mut parsed.warnings,
                    "The 100,000-record scan limit was reached; import is unavailable.",
                );
            }
        }
    }
    let after = fp(&file
        .metadata()
        .map_err(|_| "Original chat became unavailable")?);
    if before != after {
        return Err(
            "Chat changed while being scanned; refresh after its current write finishes".into(),
        );
    }
    if source == "codex" {
        let canonical = codex.had_events;
        let (messages, cwd, id, warnings, hidden, unsupported) = codex.finish();
        parsed.partial |= unsupported;
        parsed.messages = messages;
        parsed.cwd = cwd;
        parsed.source_id = id;
        parsed.hidden = hidden;
        for warning in warnings {
            warn(&mut parsed.warnings, &warning);
        }
        if skipped_other || skipped_responses && !canonical {
            parsed.partial = true;
            warn(
                &mut parsed.warnings,
                "Oversized authoritative records may contain visible text; import is unavailable.",
            );
        }
    } else {
        let (messages, cwd, id, title, warnings) = claude_finish(nodes, loose, vec![]);
        parsed.messages = if parsed
            .warnings
            .iter()
            .any(|w| w.contains("content-replacement"))
        {
            vec![]
        } else {
            messages
        };
        parsed.cwd = cwd;
        parsed.source_id = id;
        parsed.title = title;
        for warning in warnings {
            warn(&mut parsed.warnings, &warning);
        }
        if parsed.warnings.iter().any(|w| {
            w.contains("cyclic branch")
                || w.contains("No valid acyclic")
                || w.contains("parent chat record was unavailable")
        }) {
            parsed.partial = true;
        }
        if skipped_other {
            parsed.partial = true;
            warn(
                &mut parsed.warnings,
                "Oversized branch records prevent a complete Claude transcript import.",
            );
        }
    }
    if parsed.messages.len() > MAX_MESSAGES
        || parsed
            .messages
            .iter()
            .map(|m| m.content.len())
            .sum::<usize>()
            > MAX_TEXT
    {
        parsed.partial = true;
        warn(
            &mut parsed.warnings,
            "Conversation exceeds the 4,000-message / 8 MiB visible-text import limit.",
        );
    }
    parsed.messages.truncate(MAX_MESSAGES);
    if parsed.title.is_none() {
        parsed.title = parsed
            .messages
            .iter()
            .find(|m| m.role == "user")
            .map(|m| clean_title(&m.content));
    }
    Ok((parsed, after))
}
fn source_id(source: &str, identity: &str) -> String {
    format!(
        "external-{source}-{}",
        &format!("{:x}", Sha256::digest(identity.as_bytes()))[..32]
    )
}
fn codex_titles(roots: &[Root], errors: &mut Vec<String>) -> HashMap<String, String> {
    let mut titles = HashMap::new();
    let mut seen = HashSet::new();
    for root in roots.iter().filter(|r| r.source == "codex") {
        let Some(base) = root.path.parent() else {
            continue;
        };
        let path = base.join("session_index.jsonl");
        if !seen.insert(path.clone()) || !path.exists() {
            continue;
        }
        let Ok(()) = validate_chain(&path) else {
            errors.push("Codex: linked title indexes are not followed".into());
            continue;
        };
        let Ok(mut file) = open_source(&path) else {
            errors.push("Codex: title index could not be read".into());
            continue;
        };
        let size = file.metadata().map(|m| m.len()).unwrap_or(0);
        let start = size.saturating_sub(4 * 1024 * 1024);
        let mut partial_line = false;
        if start > 0 {
            let mut previous = [0u8; 1];
            if file.seek(SeekFrom::Start(start - 1)).is_err()
                || file.read_exact(&mut previous).is_err()
            {
                continue;
            }
            partial_line = previous[0] != b'\n';
            errors.push(
                "Codex title index uses its latest 4 MiB; older names may use first-prompt titles."
                    .into(),
            );
        }
        if file.seek(SeekFrom::Start(start)).is_err() {
            continue;
        }
        let mut reader = BufReader::new(file.take(4 * 1024 * 1024));
        if partial_line {
            let _ = line(&mut reader);
        }
        for _ in 0..100_000 {
            let Ok(Some(record)) = line(&mut reader) else {
                break;
            };
            if record.oversized {
                continue;
            }
            let Ok(value) = serde_json::from_slice::<Value>(&record.bytes) else {
                continue;
            };
            if let (Some(id), Some(title)) =
                (field(&value, "id", 256), field(&value, "thread_name", 2000))
            {
                titles.insert(id, clean_title(&title));
            }
        }
    }
    titles
}
fn valid_import(store: &Store, chat: &ExternalChat) -> Option<String> {
    let id = chat.imported_session_id.clone().or_else(|| {
        store
            .get::<Value>("externalChatCopy", &chat.id)
            .ok()
            .and_then(|v| v["sessionId"].as_str().map(str::to_string))
    });
    id.filter(|id| store.get::<Session>("session", id).is_ok())
}
fn scan_roots(store: &Store, roots: &[Root], mut errors: Vec<String>) -> Result<Value> {
    let cached = store.list::<Cached>(CACHE)?;
    let by_path = cached
        .iter()
        .map(|c| (c.path.clone(), c))
        .collect::<HashMap<_, _>>();
    let mut files = Vec::new();
    let mut entries = 0;
    let mut limited = false;
    let mut uncertain = false;
    for root in roots {
        if let Err(e) = validate_chain(&root.path) {
            errors.push(format!("{}: {e}", root.source));
            uncertain = true;
            continue;
        }
        let walker = walkdir::WalkDir::new(&root.path)
            .follow_links(false)
            .max_depth(10)
            .max_open(8)
            .into_iter()
            .filter_entry(|e| {
                !e.file_type().is_symlink()
                    && std::fs::symlink_metadata(e.path()).is_ok_and(|m| !is_link(&m))
                    && !(root.source == "claude"
                        && e.file_name()
                            .to_str()
                            .is_some_and(|n| n == "subagents" || n.starts_with("agent-")))
            });
        for entry in walker {
            entries += 1;
            if entries > MAX_ENTRIES || files.len() >= MAX_FILES {
                limited = true;
                break;
            }
            let Ok(entry) = entry else {
                uncertain = true;
                if errors.len() < 30 {
                    errors.push(format!(
                        "{}: a history directory could not be read",
                        root.source
                    ));
                }
                continue;
            };
            if !entry.file_type().is_file()
                || entry.path().extension().and_then(|s| s.to_str()) != Some("jsonl")
            {
                continue;
            }
            let Ok(metadata) = std::fs::symlink_metadata(entry.path()) else {
                uncertain = true;
                continue;
            };
            if is_link(&metadata) {
                continue;
            }
            files.push((
                root.source.clone(),
                entry.path().to_path_buf(),
                fp(&metadata),
            ));
        }
    }
    files.sort_by(|a, b| {
        b.2.modified_ns
            .cmp(&a.2.modified_ns)
            .then_with(|| a.1.cmp(&b.1))
    });
    let titles = codex_titles(roots, &mut errors);
    let mut changed = 0;
    let mut unchanged = 0;
    let mut bytes: u64 = 0;
    let mut found = 0;
    let mut present = HashSet::new();
    for (source, path, fingerprint) in files {
        present.insert(path.clone());
        if let Some(c) = by_path.get(&path).filter(|c| c.fingerprint == fingerprint) {
            unchanged += 1;
            found += 1;
            let mut update = (**c).clone();
            update.chat.imported_session_id = valid_import(store, &update.chat);
            if let Some(title) = update
                .source_id
                .as_ref()
                .and_then(|id| titles.get(id))
                .filter(|_| source == "codex")
            {
                update.chat.title = title.clone();
            }
            if update.chat.imported_session_id != c.chat.imported_session_id
                || update.chat.title != c.chat.title
            {
                store.put(CACHE, &update.chat.id, &update)?;
            }
            continue;
        }
        if bytes.saturating_add(fingerprint.size.min(MAX_FILE)) > MAX_SCAN {
            limited = true;
            continue;
        }
        bytes += fingerprint.size.min(MAX_FILE);
        if let Err(e) = allowed_path(&path, &source, roots) {
            if errors.len() < 30 {
                errors.push(format!("{source}: {e}"));
            }
            continue;
        }
        let parsed = match parse(&path, &source) {
            Ok(v) => v,
            Err(e) => {
                if errors.len() < 30 {
                    errors.push(format!(
                        "{source}: {}: {e}",
                        path.file_name().unwrap_or_default().to_string_lossy()
                    ));
                }
                continue;
            }
        };
        let (parsed, fingerprint) = parsed;
        if parsed.hidden || parsed.messages.is_empty() && !parsed.partial {
            if let Some(old) = by_path.get(&path) {
                if store
                    .get::<Cached>(CACHE, &old.chat.id)
                    .is_ok_and(|current| current.path == path)
                {
                    store.delete(CACHE, &old.chat.id)?;
                }
            }
            continue;
        }
        let identity = parsed
            .source_id
            .as_deref()
            .map(str::to_string)
            .unwrap_or_else(|| path.to_string_lossy().into_owned());
        let id = source_id(&source, &identity);
        if let Some(old) = by_path.get(&path).filter(|old| old.chat.id != id) {
            if store
                .get::<Cached>(CACHE, &old.chat.id)
                .is_ok_and(|current| current.path == path)
            {
                store.delete(CACHE, &old.chat.id)?;
            }
        }
        let previous = store.get::<Cached>(CACHE, &id).ok();
        if previous.as_ref().is_some_and(|old| {
            old.path != path
                && (old.fingerprint.modified_ns > fingerprint.modified_ns
                    || old.fingerprint.modified_ns == fingerprint.modified_ns && old.path <= path)
                && allowed_path(&old.path, &old.chat.source, roots).is_ok()
        }) {
            continue;
        }
        let title = titles
            .get(parsed.source_id.as_deref().unwrap_or(""))
            .filter(|_| source == "codex")
            .cloned()
            .or(parsed.title)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| {
                format!(
                    "{} chat",
                    if source == "codex" {
                        "Codex"
                    } else {
                        "Claude Code"
                    }
                )
            });
        let imported = previous
            .as_ref()
            .and_then(|c| c.chat.imported_session_id.clone());
        let mut chat = ExternalChat {
            id: id.clone(),
            source,
            title,
            cwd: parsed.cwd,
            modified_at: fingerprint.modified_ns / 1_000_000_000,
            message_count: parsed.messages.len(),
            imported_session_id: imported,
            warnings: parsed.warnings,
        };
        // The durable source-to-copy link survives cache eviction and source moves.
        chat.imported_session_id = valid_import(store, &chat);
        store.put(
            CACHE,
            &id,
            &Cached {
                source_id: parsed.source_id.clone(),
                chat,
                path,
                fingerprint,
            },
        )?;
        changed += 1;
        found += 1;
    }
    // Delete stale source metadata only when the bounded walk was complete. Copies stay intact.
    if !limited && !uncertain {
        for old in cached {
            if !present.contains(&old.path)
                && roots
                    .iter()
                    .any(|r| old.chat.source == r.source && old.path.starts_with(&r.path))
                && store
                    .get::<Cached>(CACHE, &old.chat.id)
                    .is_ok_and(|current| current.path == old.path)
            {
                store.delete(CACHE, &old.chat.id)?;
            }
        }
    }
    if limited {
        errors.push("History discovery reached a file/entry/byte budget; another refresh can index more unchanged-skipped files.".into());
    }
    store.put("setting", "externalChatErrors", &errors)?;
    Ok(
        json!({"found":found,"changed":changed,"unchanged":unchanged,"scannedBytes":bytes,"limited":limited,"incomplete":uncertain,"errors":errors}),
    )
}
pub fn scan(store: &Store) -> Result<Value> {
    let _guard = MUTATIONS
        .lock()
        .map_err(|_| "Chat import lock unavailable")?;
    let (roots, errors) = roots();
    scan_roots(store, &roots, errors)
}
pub fn list(store: &Store) -> Result<Vec<ExternalChat>> {
    let (roots, _) = roots();
    let mut chats = Vec::new();
    for cached in store.list::<Cached>(CACHE)? {
        if allowed_path(&cached.path, &cached.chat.source, &roots).is_err() {
            continue;
        }
        let mut chat = cached.chat;
        chat.imported_session_id = valid_import(store, &chat);
        chats.push(chat);
    }
    chats.sort_by(|a, b| {
        b.modified_at
            .cmp(&a.modified_at)
            .then_with(|| a.id.cmp(&b.id))
    });
    chats.truncate(MAX_FILES);
    Ok(chats)
}
fn preview_roots(store: &Store, id: &str, roots: &[Root]) -> Result<Value> {
    let cached: Cached = store.get(CACHE, id)?;
    allowed_path(&cached.path, &cached.chat.source, roots)?;
    let (parsed, fingerprint) = parse(&cached.path, &cached.chat.source)?;
    if cached.source_id.is_some() && cached.source_id != parsed.source_id {
        return Err(
            "Original source identity changed; refresh local chats before continuing".into(),
        );
    }
    if parsed.hidden {
        return Err("This source is an internal worker/sidechain, not a user chat".into());
    }
    let mut chat = cached.chat;
    chat.message_count = parsed.messages.len();
    chat.modified_at = fingerprint.modified_ns / 1_000_000_000;
    chat.imported_session_id = valid_import(store, &chat);
    let mut messages = Vec::new();
    let mut bytes = 0;
    let mut limited = parsed.partial;
    for message in parsed.messages.iter().rev().take(100) {
        if bytes + message.content.len() > 1024 * 1024 {
            limited = true;
            break;
        }
        bytes += message.content.len();
        messages.push(message.clone());
    }
    if messages.len() < parsed.messages.len() {
        limited = true;
    }
    messages.reverse();
    let mut warnings = parsed.warnings;
    if limited {
        warn(&mut warnings,"Preview is bounded to the latest supported 100 messages / 1 MiB; it may show only part of the transcript.");
    }
    Ok(
        json!({"chat":chat,"messages":messages,"warnings":warnings,"truncated":limited,"importable":!parsed.partial&&!parsed.messages.is_empty()}),
    )
}
pub fn preview(store: &Store, id: &str) -> Result<Value> {
    let (roots, _) = roots();
    preview_roots(store, id, &roots)
}
fn import_roots(
    store: &Store,
    id: &str,
    project_id: &str,
    provider_id: &str,
    roots: &[Root],
) -> Result<Session> {
    let _: Project = store.get("project", project_id)?;
    let provider: ProviderConfig = store.get("provider", provider_id)?;
    let mut cached: Cached = store.get(CACHE, id)?;
    if let Some(existing) = valid_import(store, &cached.chat) {
        return store.get("session", &existing);
    }
    allowed_path(&cached.path, &cached.chat.source, roots)?;
    let (parsed, fingerprint) = parse(&cached.path, &cached.chat.source)?;
    if cached.source_id.is_some() && cached.source_id != parsed.source_id {
        return Err(
            "Original source identity changed; refresh local chats before importing".into(),
        );
    }
    if parsed.hidden {
        return Err("Internal worker and sidechain histories are not imported".into());
    }
    if parsed.partial {
        return Err("This source exceeds supported limits or contains an incomplete/unsupported branch. Review the preview warnings; a complete import is unavailable.".into());
    }
    if parsed.messages.is_empty() {
        return Err("No supported visible user/assistant messages were found".into());
    }
    let session = Session {
        reasoning_effort: None,
        id: crate::types::id(),
        project_id: project_id.into(),
        title: cached.chat.title.clone(),
        provider_id: provider.id,
        model: provider.model,
        status: "idle".into(),
        created_at: now(),
        execution_target: None,
        enabled_skills: vec![],
    };
    let mut records = Vec::new();
    cached.chat.message_count = parsed.messages.len();
    cached.chat.modified_at = fingerprint.modified_ns / 1_000_000_000;
    cached.chat.cwd = parsed.cwd.clone();
    cached.chat.warnings = parsed.warnings.clone();
    for visible in parsed.messages {
        let mut message = Message::new(&session.id, &visible.role, visible.content);
        if message.role == "assistant" {
            let (provider, name) = if cached.chat.source == "claude" {
                ("anthropic", "Claude Code")
            } else {
                ("openai", "Codex")
            };
            message.author = Some(crate::types::ResponseAuthor {
                provider: provider.into(),
                model: name.into(),
            });
        }
        message.created_at = if visible.created_at == 0 {
            now()
        } else {
            visible.created_at
        };
        records.push((
            "message".into(),
            message.id.clone(),
            serde_json::to_value(message).map_err(|e| e.to_string())?,
        ));
    }
    cached.chat.imported_session_id = Some(session.id.clone());
    cached.fingerprint = fingerprint;
    records.push((
        "externalChatCopy".into(),
        cached.chat.id.clone(),
        json!({"sessionId":session.id}),
    ));
    records.push((
        "session".into(),
        session.id.clone(),
        serde_json::to_value(&session).map_err(|e| e.to_string())?,
    ));
    records.push((
        CACHE.into(),
        cached.chat.id.clone(),
        serde_json::to_value(cached).map_err(|e| e.to_string())?,
    ));
    store.put_batch(records)?;
    Ok(session)
}
pub fn import(store: &Store, id: &str, project_id: &str, provider_id: &str) -> Result<Session> {
    let _guard = MUTATIONS
        .lock()
        .map_err(|_| "Chat import lock unavailable")?;
    let (roots, _) = roots();
    import_roots(store, id, project_id, provider_id, &roots)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn write(path: &Path, records: &[Value]) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        let text = records
            .iter()
            .map(Value::to_string)
            .collect::<Vec<_>>()
            .join("\n")
            + "\n";
        std::fs::write(path, text).unwrap();
    }
    fn meta(id: &str) -> Value {
        json!({"type":"session_meta","payload":{"id":id,"cwd":"C:\\work\\project","source":"cli","history_mode":"paginated"}})
    }
    fn item(role: &str, id: &str, turn: &str, text: &str) -> Value {
        json!({"type":"event_msg","timestamp":"2026-12-09T20:00:00Z","payload":{"type":"item_completed","turn_id":turn,"item":{"type":if role=="user"{"UserMessage"}else{"AgentMessage"},"id":id,"content":[{"type":if role=="user"{"text"}else{"Text"},"text":text}]}}})
    }
    fn legacy(role: &str, text: &str) -> Value {
        json!({"type":"event_msg","payload":{"type":if role=="user"{"user_message"}else{"agent_message"},"message":text}})
    }
    fn response(role: &str, text: &str) -> Value {
        json!({"type":"response_item","payload":{"type":"message","role":role,"content":[{"type":if role=="user"{"input_text"}else{"output_text"},"text":text}]}})
    }
    fn claude(role: &str, id: &str, parent: Option<&str>, text: &str) -> Value {
        json!({"type":role,"uuid":id,"parentUuid":parent,"sessionId":"claude-main","cwd":"C:\\claude","message":{"id":format!("api-{id}"),"role":role,"content":[{"type":"text","text":text}]}})
    }
    fn fixture() -> (tempfile::TempDir, Store, Vec<Root>, PathBuf, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().canonicalize().unwrap();
        let roots = vec![
            Root {
                source: "codex".into(),
                path: base.join("codex/sessions"),
            },
            Root {
                source: "codex".into(),
                path: base.join("codex/archived_sessions"),
            },
            Root {
                source: "claude".into(),
                path: base.join("claude/projects"),
            },
        ];
        for root in &roots {
            std::fs::create_dir_all(&root.path).unwrap();
        }
        let source = roots[0].path.join("2026/12/09/chat.jsonl");
        let cl = roots[2].path.join("project/main.jsonl");
        let store = Store::open(&base.join("app.sqlite")).unwrap();
        (dir, store, roots, source, cl)
    }
    fn cached(store: &Store) -> Cached {
        store.list::<Cached>(CACHE).unwrap().remove(0)
    }
    fn destination(store: &Store) {
        store
            .put(
                "project",
                "project",
                &Project {
                    id: "project".into(),
                    name: "Chosen project".into(),
                    path: "C:\\chosen".into(),
                    created_at: now(),
                },
            )
            .unwrap();
        store
            .put(
                "provider",
                "provider",
                &ProviderConfig {
                    id: "provider".into(),
                    name: "Chosen provider".into(),
                    kind: "openai".into(),
                    endpoint: "https://example.invalid/v1".into(),
                    model: "configured-model".into(),
                    capabilities: Capabilities::default(),
                    input_price: None,
                    output_price: None,
                },
            )
            .unwrap();
    }
    #[test]
    fn codex_mixed_event_versions_deduplicate_representations_not_real_repeats() {
        let (_dir, _store, _roots, path, _) = fixture();
        write(
            &path,
            &[
                meta("first-id"),
                legacy("user", "old prompt"),
                legacy("assistant", "old reply"),
                item("user", "new-u", "new-turn", "same"),
                legacy("user", "same"),
                response("developer", "private developer instructions"),
                response("assistant", "duplicate response snapshot"),
                item("assistant", "new-a", "new-turn", "new reply"),
                item("user", "repeat-u", "later-turn", "same"),
                json!({"type":"session_meta","payload":{"id":"ancestor-id","cwd":"wrong-parent"}}),
            ],
        );
        let (p, _) = parse(&path, "codex").unwrap();
        assert_eq!(p.source_id.as_deref(), Some("first-id"));
        assert_eq!(p.cwd.as_deref(), Some("C:\\work\\project"));
        assert_eq!(
            p.messages
                .iter()
                .map(|m| m.content.as_str())
                .collect::<Vec<_>>(),
            vec!["old prompt", "old reply", "same", "new reply", "same"]
        );
    }
    #[test]
    fn codex_rollback_cannot_be_confused_by_response_context_or_resurrect_hidden_answers() {
        let (_dir, _store, _roots, path, _) = fixture();
        let mut hidden = item("assistant", "answer", "turn", "do not reveal");
        hidden["payload"]["item"]["moderation"] = json!({"display":{"version":1,"mode":"hide"}});
        write(
            &path,
            &[
                meta("rollback"),
                json!({"type":"event_msg","payload":{"type":"task_started","turn_id":"turn"}}),
                item("user", "prompt", "turn", "undo me"),
                response("user", "injected response context 1"),
                response("user", "injected response context 2"),
                item("assistant", "answer", "turn", "do not reveal"),
                hidden,
                json!({"type":"event_msg","payload":{"type":"thread_rolled_back","num_turns":1}}),
            ],
        );
        let (p, _) = parse(&path, "codex").unwrap();
        assert!(p.messages.is_empty());
        assert!(!p.warnings.is_empty());
        write(
            &path,
            &[
                meta("hide"),
                item("user", "u", "t", "visible"),
                item("assistant", "a", "t", "hidden original"),
                {
                    let mut v = item("assistant", "a", "t", "hidden updated");
                    v["payload"]["item"]["moderation"] =
                        json!({"display":{"version":1,"mode":"block"}});
                    v
                },
                response("assistant", "hidden fallback"),
            ],
        );
        let (p, _) = parse(&path, "codex").unwrap();
        assert_eq!(p.messages.len(), 1);
        assert_eq!(p.messages[0].content, "visible");
    }
    #[test]
    fn legacy_rollback_and_response_fallback_filter_injected_scaffolding() {
        let (_dir, _store, _roots, path, _) = fixture();
        write(
            &path,
            &[
                legacy("user", "first"),
                legacy("assistant", "one"),
                legacy("user", "second"),
                legacy("assistant", "two"),
                json!({"type":"event_msg","payload":{"type":"thread_rolled_back","num_turns":1}}),
            ],
        );
        assert_eq!(
            parse(&path, "codex")
                .unwrap()
                .0
                .messages
                .iter()
                .map(|m| m.content.as_str())
                .collect::<Vec<_>>(),
            vec!["first", "one"]
        );
        write(
            &path,
            &[
                response("developer", "secret"),
                response("user", "<environment_context>private</environment_context>"),
                response("user", "authored prompt"),
                response("assistant", "visible reply"),
                json!({"type":"response_item","payload":{"type":"function_call_output","output":"private result"}}),
            ],
        );
        let (p, _) = parse(&path, "codex").unwrap();
        assert_eq!(p.messages.len(), 2);
        assert_eq!(p.messages[0].content, "authored prompt");
    }
    #[test]
    fn claude_projection_uses_latest_main_message_leaf_not_progress_or_sidechain_terminal() {
        let (_dir, _store, _roots, _, path) = fixture();
        let mut progress = json!({"type":"progress","uuid":"p","parentUuid":"a1","data":{"tool_result":"do not copy"}});
        progress["sessionId"] = json!("claude-main");
        let mut side = claude("assistant", "side", Some("a1"), "sidechain hidden");
        side["isSidechain"] = json!(true);
        write(
            &path,
            &[
                claude("user", "u1", None, "same"),
                claude("assistant", "a1", Some("u1"), "first reply"),
                claude("user", "u2", Some("a1"), "same"),
                claude("assistant", "a2", Some("u2"), "partial"),
                claude("assistant", "a2", Some("u2"), "final reply"),
                progress,
                side,
            ],
        );
        let (p, _) = parse(&path, "claude").unwrap();
        assert_eq!(
            p.messages
                .iter()
                .map(|m| m.content.as_str())
                .collect::<Vec<_>>(),
            vec!["same", "first reply", "same", "final reply"]
        );
    }
    #[test]
    fn claude_retractions_sibling_text_and_metadata_never_import_tools_or_hidden_context() {
        let (_dir, _store, _roots, _, path) = fixture();
        let mut sibling1 = claude("assistant", "a1", Some("u"), "first block");
        sibling1["message"]["id"] = json!("shared-api");
        let mut sibling2 = claude("assistant", "a2", Some("u"), "second block");
        sibling2["message"]["id"] = json!("shared-api");
        let mut meta = claude("user", "meta", Some("a2"), "system-looking injected text");
        meta["isMeta"] = json!(true);
        let hidden = claude("assistant", "hidden", Some("u"), "retracted text");
        write(
            &path,
            &[
                claude("user", "u", None, "visible"),
                hidden,
                sibling1,
                sibling2,
                meta,
                json!({"type":"metadata","retractedMessageUuids":["hidden"]}),
                json!({"type":"custom-title","customTitle":"First title","sessionId":"claude-main"}),
                json!({"type":"custom-title","customTitle":"Last title","sessionId":"claude-main"}),
            ],
        );
        let (p, _) = parse(&path, "claude").unwrap();
        assert_eq!(p.title.as_deref(), Some("Last title"));
        assert_eq!(
            p.messages
                .iter()
                .map(|m| m.content.as_str())
                .collect::<Vec<_>>(),
            vec!["visible", "first block", "second block"]
        );
    }
    #[test]
    fn unsupported_modes_internal_sources_and_content_mutations_are_not_guessed() {
        let (_dir, store, roots, code, cl) = fixture();
        let mut internal = meta("internal");
        internal["payload"]["source"] = json!({"internal":"guardian"});
        write(
            &code,
            &[internal, item("user", "u", "t", "internal private context")],
        );
        scan_roots(&store, &roots, vec![]).unwrap();
        assert!(store.list::<Cached>(CACHE).unwrap().is_empty());
        let mut future = meta("future");
        future["payload"]["history_mode"] = json!("future-mode");
        write(
            &code,
            &[future, item("user", "u", "t", "not a guessed projection")],
        );
        scan_roots(&store, &roots, vec![]).unwrap();
        let c = cached(&store);
        let preview = preview_roots(&store, &c.chat.id, &roots).unwrap();
        assert_eq!(preview["importable"], false);
        assert!(preview["messages"].as_array().unwrap().is_empty());
        write(
            &cl,
            &[
                claude("user", "u", None, "obsolete private text"),
                json!({"type":"content-replacement","replacements":[]}),
            ],
        );
        let (p, _) = parse(&cl, "claude").unwrap();
        assert!(p.partial);
        assert!(p.messages.is_empty());
    }
    #[test]
    fn cached_discovery_import_and_archive_move_preserve_an_idempotent_atomic_copy() {
        let (_dir, store, roots, path, _) = fixture();
        destination(&store);
        write(
            &path,
            &[
                meta("stable"),
                item("user", "u", "t", "first"),
                item("assistant", "a", "t", "reply"),
            ],
        );
        let original = std::fs::read(&path).unwrap();
        assert_eq!(scan_roots(&store, &roots, vec![]).unwrap()["changed"], 1);
        assert_eq!(scan_roots(&store, &roots, vec![]).unwrap()["unchanged"], 1);
        let c = cached(&store);
        assert!(import_roots(&store, &c.chat.id, "missing", "provider", &roots).is_err());
        let imported = import_roots(&store, &c.chat.id, "project", "provider", &roots).unwrap();
        assert_eq!(imported.status, "idle");
        assert!(imported.execution_target.is_none() && imported.enabled_skills.is_empty());
        assert_eq!(store.messages(&imported.id).unwrap().len(), 2);
        assert!(store
            .messages(&imported.id)
            .unwrap()
            .iter()
            .all(|m| m.tool_calls.is_empty()
                && m.images.is_empty()
                && matches!(m.role.as_str(), "user" | "assistant")));
        assert_eq!(std::fs::read(&path).unwrap(), original);
        let archive = roots[1].path.join("moved.jsonl");
        std::fs::rename(&path, &archive).unwrap();
        scan_roots(&store, &roots, vec![]).unwrap();
        let moved = cached(&store);
        assert_eq!(moved.chat.id, c.chat.id);
        assert_eq!(
            moved.chat.imported_session_id.as_deref(),
            Some(imported.id.as_str())
        );
        assert_eq!(
            import_roots(&store, &c.chat.id, "project", "provider", &roots)
                .unwrap()
                .id,
            imported.id
        );
        assert_eq!(store.list::<Session>("session").unwrap().len(), 1);
        store.delete(CACHE, &c.chat.id).unwrap();
        scan_roots(&store, &roots, vec![]).unwrap();
        assert_eq!(
            cached(&store).chat.imported_session_id.as_deref(),
            Some(imported.id.as_str())
        );
    }
    #[test]
    fn cache_identity_replacements_hidden_transitions_and_index_only_renames_are_safe() {
        let (_dir, store, roots, path, _) = fixture();
        write(&path, &[meta("original"), item("user", "u", "t", "prompt")]);
        scan_roots(&store, &roots, vec![]).unwrap();
        let old = cached(&store);
        write(
            &roots[0].path.parent().unwrap().join("session_index.jsonl"),
            &[
                json!({"id":"original","thread_name":"Earlier"}),
                json!({"id":"original","thread_name":"Renamed"}),
            ],
        );
        scan_roots(&store, &roots, vec![]).unwrap();
        assert_eq!(cached(&store).chat.title, "Renamed");
        write(
            &path,
            &[meta("replacement"), item("user", "u", "t", "new prompt")],
        );
        assert!(preview_roots(&store, &old.chat.id, &roots).is_err());
        scan_roots(&store, &roots, vec![]).unwrap();
        assert_eq!(store.list::<Cached>(CACHE).unwrap().len(), 1);
        assert_ne!(cached(&store).chat.id, old.chat.id);
        let mut hidden = meta("replacement");
        hidden["payload"]["source"] = json!({"subagent":{"thread_spawn":{}}});
        write(&path, &[hidden, item("user", "u", "t", "worker")]);
        scan_roots(&store, &roots, vec![]).unwrap();
        assert!(store.list::<Cached>(CACHE).unwrap().is_empty());
    }
    #[test]
    fn limits_skip_oversized_response_payloads_and_reject_incomplete_branch_imports() {
        let (_dir, store, roots, path, cl) = fixture();
        destination(&store);
        let mut text = meta("bounded").to_string()
            + "\n"
            + &item("user", "u", "t", "visible").to_string()
            + "\n";
        // Native rollout envelopes put their type before the potentially huge payload.
        // Only that bounded, identifiable prefix can safely classify a skipped line.
        let payload = json!({"type":"function_call_output","output":"x".repeat(MAX_LINE+1)});
        text += &format!(
            "{{\"timestamp\":\"2026-12-09T20:00:00Z\",\"type\":\"response_item\",\"payload\":{payload}}}"
        );
        text.push('\n');
        text += &item("assistant", "a", "t", "after huge tool result").to_string();
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, text).unwrap();
        let (p, _) = parse(&path, "codex").unwrap();
        assert_eq!(p.messages.len(), 2);
        assert!(!p.partial);
        // An equally large record with its type beyond the retained prefix must
        // remain incomplete, even if an unbounded JSON parser could classify it.
        write(
            &path,
            &[
                meta("bounded"),
                item("user", "u", "t", "visible"),
                json!({"timestamp":"2026-12-09T20:00:00Z","type":"response_item","payload":payload}),
                item("assistant", "a", "t", "after huge tool result"),
            ],
        );
        let (unknown, _) = parse(&path, "codex").unwrap();
        assert!(unknown.partial);
        scan_roots(&store, &roots, vec![]).unwrap();
        let c = cached(&store);
        assert_eq!(
            preview_roots(&store, &c.chat.id, &roots).unwrap()["importable"],
            false
        );
        assert!(import_roots(&store, &c.chat.id, "project", "provider", &roots).is_err());
        write(
            &cl,
            &[claude("user", "u", Some("missing-parent"), "visible")],
        );
        let (p, _) = parse(&cl, "claude").unwrap();
        assert!(p.partial);
        scan_roots(&store, &roots, vec![]).unwrap();
        let c = store
            .list::<Cached>(CACHE)
            .unwrap()
            .into_iter()
            .find(|c| c.chat.source == "claude")
            .unwrap();
        assert!(import_roots(&store, &c.chat.id, "project", "provider", &roots).is_err());
        let sparse = roots[0].path.join("large.jsonl");
        let f = std::fs::File::create(&sparse).unwrap();
        f.set_len(MAX_FILE + 1).unwrap();
        let (p, _) = parse(&sparse, "codex").unwrap();
        assert!(p.partial);
    }
    #[cfg(unix)]
    #[test]
    fn linked_sources_and_paths_outside_configured_roots_are_rejected() {
        let (dir, store, roots, path, _) = fixture();
        write(&path, &[meta("safe"), item("user", "u", "t", "hello")]);
        scan_roots(&store, &roots, vec![]).unwrap();
        let c = cached(&store);
        let elsewhere = dir.path().canonicalize().unwrap().join("other.jsonl");
        write(
            &elsewhere,
            &[meta("other"), item("user", "u", "t", "outside")],
        );
        std::fs::remove_file(&path).unwrap();
        std::os::unix::fs::symlink(&elsewhere, &path).unwrap();
        assert!(preview_roots(&store, &c.chat.id, &roots).is_err());
        assert!(allowed_path(&elsewhere, "codex", &roots).is_err());
    }
}

#[cfg(test)]
#[path = "external_chats_regression_tests.rs"]
mod regression_tests;
