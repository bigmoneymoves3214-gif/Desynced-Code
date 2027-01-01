//! A chat is portable history. No project files, runnable jobs or machine configuration.
use crate::{
    engine::{Checkpoint, Engine},
    store::Store,
    types::*,
};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs::File,
    io::Read,
    path::Path,
};

const FORMAT: &str = "desynced.chat";
const VERSION: u32 = 1;
const LIMIT: u64 = 256 * 1024 * 1024;
const LARGE: &str = "This chat exceeds the 256 MiB transfer limit.";
const INVALID: &str = "Invalid or incomplete Desynced chat file.";

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Goal {
    text: String,
    status: String,
    #[serde(default)]
    persistent: bool,
    request_id: Option<String>,
    evidence: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChatFile {
    format: String,
    version: u32,
    title: String,
    project: String,
    model: String,
    reasoning_effort: Option<String>,
    created_at: u64,
    messages: Vec<Message>,
    changes: Vec<Change>,
    checkpoint: Option<Checkpoint>,
    goal: Option<Goal>,
}

impl ChatFile {
    fn capture(engine: &Engine, sid: &str) -> Result<Self> {
        let _guard = engine.scheduler.lock().map_err(|e| e.to_string())?;
        if engine.is_active(sid) {
            return Err("Wait for the agent to finish or stop it before exporting.".into());
        }
        let store = &engine.store;
        let session: Session = store.get("session", sid)?;
        let project: Project = store.get("project", &session.project_id)?;
        let mut messages = store.messages(sid)?;
        for call in messages.iter_mut().flat_map(|m| &mut m.tool_calls) {
            call.provider_data = None;
        }
        let changes = store.query_records::<Change>(
            "SELECT body FROM records WHERE kind='change' AND json_extract(body,'$.sessionId')=?1 AND coalesce(json_extract(body,'$.hiddenFromChat'),0)=0 ORDER BY rowid", sid)?;
        Ok(Self {
            format: FORMAT.into(),
            version: VERSION,
            title: session.title,
            project: project.name,
            model: session.model,
            reasoning_effort: session.reasoning_effort,
            created_at: session.created_at,
            messages,
            changes,
            checkpoint: store.optional("compaction", sid)?,
            goal: store.optional("goal", sid)?,
        })
    }

    fn validate(&self) -> Result<()> {
        if self.format != FORMAT {
            return Err(INVALID.into());
        }
        if self.version != VERSION {
            return Err(format!(
                "Unsupported chat format version {}. Update Desynced on this computer.",
                self.version
            ));
        }
        if self.title.len() > 1024 || self.model.len() > 2048 || self.project.len() > 2048 {
            return Err(INVALID.into());
        }
        let mut ids = HashSet::new();
        for m in &self.messages {
            if !matches!(m.role.as_str(), "user" | "assistant" | "tool")
                || m.id.is_empty()
                || !ids.insert(&m.id)
                || (m.role == "tool") != m.tool_call_id.is_some()
                || (m.role != "assistant" && !m.tool_calls.is_empty())
                || (m.observation && m.role != "user")
                || m.tool_calls
                    .iter()
                    .any(|c| c.id.is_empty() || c.name.is_empty() || !c.arguments.is_object())
                || m.images.iter().any(|img| {
                    !matches!(img.mime_type.as_str(), "image/jpeg" | "image/png")
                        || img
                            .data
                            .bytes()
                            .any(|b| !b.is_ascii_alphanumeric() && !matches!(b, b'/' | b'+' | b'='))
                })
            {
                return Err(INVALID.into());
            }
        }
        let mut changes = HashSet::new();
        if self
            .changes
            .iter()
            .any(|c| c.id.is_empty() || !changes.insert(&c.id) || c.hidden_from_chat)
        {
            return Err(INVALID.into());
        }
        Ok(())
    }

    fn save(&self, path: &Path) -> Result<()> {
        self.validate()?;
        let body = serde_json::to_string(self).map_err(|e| e.to_string())?;
        if body.len() as u64 > LIMIT {
            return Err(LARGE.into());
        }
        crate::tools::atomic_write(path, &body)
    }

    fn load(path: &Path) -> Result<(Self, String)> {
        if !path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("desyncedchat"))
            || !path.is_file()
        {
            return Err("Select a .desyncedchat file.".into());
        }
        let mut bytes = Vec::new();
        File::open(path)
            .map_err(|e| e.to_string())?
            .take(LIMIT + 1)
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
        if bytes.len() as u64 > LIMIT {
            return Err(LARGE.into());
        }
        let chat: Self = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
        chat.validate()?;
        Ok((chat, format!("{:x}", Sha256::digest(&bytes))))
    }

    fn preview(&self, digest: String) -> Value {
        json!({"digest":digest,"title":self.title,"model":self.model,"project":self.project,
            "messages":self.messages.iter().filter(|m|m.role!="tool" && !m.observation).count(),
            "images":self.messages.iter().map(|m|m.images.len()).sum::<usize>(),
            "changes":self.changes.len(),
            "excerpt":self.messages.iter().rev().find(|m|m.role=="user" && !m.observation).map(|m|m.content.chars().take(260).collect::<String>())})
    }

    fn install(mut self, store: &Store, project_id: &str, provider_id: &str) -> Result<Session> {
        let project: Project = store.get("project", project_id)?;
        if !Path::new(&project.path).is_dir() {
            return Err("Choose an available local project folder.".into());
        }
        let provider: ProviderConfig = store.get("provider", provider_id)?;
        let session = Session {
            id: id(),
            title: self.title,
            project_id: project.id,
            provider_id: provider.id.clone(),
            reasoning_effort: self.reasoning_effort.filter(|level| {
                self.model == provider.model
                    && crate::reasoning::supported(&provider, &provider.model, level)
            }),
            model: provider.model,
            created_at: self.created_at,
            status: "idle".into(),
            execution_target: None,
            enabled_skills: vec![],
        };
        let mut changes = HashMap::new();
        for c in &mut self.changes {
            c.session_id = session.id.clone();
            c.status = "imported".into();
            changes.insert(std::mem::replace(&mut c.id, id()), c.id.clone());
        }
        let mut messages = HashMap::new();
        let mut db = store.db.lock().map_err(|e| e.to_string())?;
        let tx = db.transaction().map_err(|e| e.to_string())?;
        let insert = |kind: &str, key: &str, body: String| -> Result<()> {
            tx.execute(
                "INSERT INTO records(kind,id,body) VALUES(?1,?2,?3)",
                params![kind, key, body],
            )
            .map_err(|e| e.to_string())?;
            Ok(())
        };
        let anchor = |kind: &str, key: &str, created_at: u64| -> Result<()> {
            let event = AgentEvent {
                session_id: session.id.clone(),
                kind: kind.into(),
                created_at,
                data: json!({"id":key}),
            };
            tx.execute(
                "INSERT INTO audit(session,body) VALUES (?1,?2)",
                params![session.id, json!(event).to_string()],
            )
            .map_err(|e| e.to_string())?;
            Ok(())
        };
        insert("session", &session.id, json!(session).to_string())?;
        for c in &self.changes {
            insert("change", &c.id, json!(c).to_string())?;
        }
        for m in &mut self.messages {
            m.session_id = session.id.clone();
            messages.insert(std::mem::replace(&mut m.id, id()), m.id.clone());
            for call in &mut m.tool_calls {
                call.provider_data = None;
            }
            if m.role == "tool" {
                for key in remap_changes(m, &changes) {
                    anchor("change", &key, m.created_at)?;
                }
            } else {
                anchor("message", &m.id, m.created_at)?;
            }
            insert(
                "message",
                &m.id,
                serde_json::to_string(m).map_err(|e| e.to_string())?,
            )?;
        }
        if let Some(mut checkpoint) = self.checkpoint {
            if let (Some(through), Some(last)) = (
                messages.get(&checkpoint.through),
                messages.get(&checkpoint.last_message_id),
            ) {
                checkpoint.through = through.clone();
                checkpoint.last_message_id = last.clone();
                insert("compaction", &session.id, json!(checkpoint).to_string())?;
            }
        }
        if let Some(mut goal) = self.goal {
            if !matches!(goal.status.as_str(), "completed" | "blocked") {
                goal.status = "paused".into();
            }
            goal.request_id = goal.request_id.and_then(|key| messages.get(&key).cloned());
            insert("goal", &session.id, json!(goal).to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(session)
    }
}

// Only rewrite structured snapshot references, never quoted message text.
fn remap_changes(m: &mut Message, ids: &HashMap<String, String>) -> Vec<String> {
    let mut linked = vec![];
    let Ok(mut result) = serde_json::from_str::<Value>(&m.content) else {
        return linked;
    };
    let mut replace = |v: &mut Value| {
        if let Some(new) = v.as_str().and_then(|old| ids.get(old)) {
            *v = json!(new);
            linked.push(new.clone());
        }
    };
    if let Some(key) = result.get_mut("changeId") {
        replace(key);
    }
    for field in ["changes", "observedChanges"] {
        if let Some(values) = result.get_mut(field).and_then(Value::as_array_mut) {
            values.iter_mut().for_each(&mut replace);
        }
    }
    if !linked.is_empty() {
        m.content = result.to_string();
    }
    linked
}

fn import(
    store: &Store,
    path: &Path,
    digest: &str,
    project: &str,
    provider: &str,
) -> Result<Session> {
    let (file, actual) = ChatFile::load(path)?;
    if actual != digest {
        return Err("The file changed after preview. Open it again before importing.".into());
    }
    file.install(store, project, provider)
}

#[cfg(feature = "desktop")]
pub async fn action(
    app: tauri::AppHandle,
    engine: std::sync::Arc<Engine>,
    action: String,
    payload: Value,
) -> Result<Value> {
    use tauri_plugin_dialog::DialogExt;
    tokio::task::spawn_blocking(move || {
        let field = |name: &str| {
            payload[name]
                .as_str()
                .ok_or_else(|| format!("Missing {name}"))
        };
        let picker = app
            .dialog()
            .file()
            .add_filter("Desynced chat", &["desyncedchat"]);
        match action.as_str() {
            "chatFile.export" => {
                let sid = field("id")?;
                let s: Session = engine.store.get("session", sid)?;
                let title: String = s
                    .title
                    .chars()
                    .map(|c| {
                        if c.is_alphanumeric() || c == '-' || c == ' ' {
                            c
                        } else {
                            '_'
                        }
                    })
                    .take(48)
                    .collect();
                let Some(file) = picker
                    .set_title("Export chat")
                    .set_file_name(format!("Desynced - {}.desyncedchat", title.trim()))
                    .blocking_save_file()
                else {
                    return Ok(Value::Null);
                };
                let mut path = file.into_path().map_err(|e| e.to_string())?;
                if path.extension().is_none() {
                    path.set_extension("desyncedchat");
                    if path.exists() {
                        return Err(
                            "A chat already exists at that location. Choose another name.".into(),
                        );
                    }
                }
                if !path
                    .extension()
                    .is_some_and(|e| e.eq_ignore_ascii_case("desyncedchat"))
                {
                    return Err("Use the .desyncedchat file extension.".into());
                }
                ChatFile::capture(&engine, sid)?.save(&path)?;
                Ok(json!(true))
            }
            "chatFile.open" => {
                let Some(file) = picker.set_title("Import chat").blocking_pick_file() else {
                    return Ok(Value::Null);
                };
                let path = file.into_path().map_err(|e| e.to_string())?;
                let (chat, digest) = ChatFile::load(&path)?;
                let mut preview = chat.preview(digest);
                preview["path"] = json!(path);
                Ok(preview)
            }
            "chatFile.import" => Ok(json!(import(
                &engine.store,
                Path::new(field("path")?),
                field("digest")?,
                field("projectId")?,
                field("providerId")?
            )?)),
            _ => Err("Unknown chat file operation".into()),
        }
    })
    .await
    .map_err(|_| "Chat transfer failed".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, sync::Arc};

    fn fixture(root: &Path) -> Engine {
        let store = Arc::new(Store::open(Path::new(":memory:")).unwrap());
        store
            .put(
                "project",
                "p",
                &json!({"id":"p","path":root,"name":"Local","createdAt":1}),
            )
            .unwrap();
        store.put("provider","local",&json!({"id":"local","kind":"deepseek","model":"destination-model","endpoint":"https://private.invalid","name":"Local"})).unwrap();
        store.put("session","s",&json!({"id":"s","projectId":"p","providerId":"other","title":"Résumé 🦀","status":"completed","model":"source-model","createdAt":1,"enabledSkills":["computer-use"],"executionTarget":"other-pc"})).unwrap();
        let mut user = Message::new("s", "user", "Review this\r\nα".into());
        user.id = "u".into();
        let mut assistant = Message::new("s", "assistant", "Reading…".into());
        assistant.tool_calls.push(ToolCall {
            id: "call".into(),
            name: "write_file".into(),
            arguments: json!({"path":"notes.txt"}),
            provider_data: Some(json!({"private":"opaque-state"})),
        });
        let mut tool = Message::new(
            "s",
            "tool",
            json!({"changeId":"c","changes":["c"],"observedChanges":["c"]}).to_string(),
        );
        tool.tool_call_id = Some("call".into());
        let mut answer = Message::new("s", "assistant", "Complete".into());
        answer.id = "a".into();
        answer.usage.input_tokens = 150;
        answer.images.push(ImageAttachment {
            mime_type: "image/png".into(),
            data: "YWJj".into(),
            width: 1,
            height: 1,
        });
        for m in [user, assistant, tool, answer] {
            store.put("message", &m.id, &m).unwrap();
        }
        store
            .put(
                "providerContinuation",
                "a",
                &json!({"value":"private-state"}),
            )
            .unwrap();
        store
            .put("chatQueue", "s", &json!([{"text":"never-send"}]))
            .unwrap();
        store.put("change","c",&json!({"id":"c","sessionId":"s","path":"notes.txt","before":"before","after":"after","status":"pending","createdAt":1})).unwrap();
        store
            .put(
                "goal",
                "s",
                &json!({"text":"review","persistent":true,"requestId":"u","status":"active"}),
            )
            .unwrap();
        store.put("compaction","s",&json!({"summary":"Earlier","through":"u","lastMessageId":"a","beforeTokens":100,"afterTokens":12,"createdAt":1})).unwrap();
        Engine::new(store)
    }
    #[test]
    fn transfer_twice_remaps_ids_and_keeps_changes_inert() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let path = root.join("résumé.desyncedchat");
        let source = fixture(root);
        let file = ChatFile::capture(&source, "s").unwrap();
        file.save(&path).unwrap();
        let raw = fs::read_to_string(&path).unwrap();
        for excluded in [
            "never-send",
            "private-state",
            "opaque-state",
            "other-pc",
            "computer-use",
            "private.invalid",
            root.to_str().unwrap(),
        ] {
            assert!(!raw.contains(excluded));
        }
        let (file, digest) = ChatFile::load(&path).unwrap();
        assert_eq!(file.preview(digest.clone())["messages"], 3);
        let engine = fixture(root);
        let store = &engine.store;
        fs::write(root.join("notes.txt"), "after").unwrap();
        let session = import(store, &path, &digest, "p", "local").unwrap();
        let other = import(store, &path, &digest, "p", "local").unwrap();
        assert_ne!(session.id, other.id);
        assert_eq!(session.status, "idle");
        assert!(session.enabled_skills.is_empty() && session.execution_target.is_none());
        assert_eq!(session.title, "Résumé 🦀");
        assert_eq!(session.model, "destination-model");
        let sid = &session.id;
        let m = store.messages(sid).unwrap();
        assert_eq!(m.len(), 4);
        assert_eq!(m[0].content, "Review this\r\nα");
        assert_ne!(m[0].id, store.messages(&other.id).unwrap()[0].id);
        assert_eq!(
            m[1].tool_calls[0].id,
            m[2].tool_call_id.as_ref().unwrap().as_str()
        );
        assert_eq!(m[3].usage.input_tokens, 150);
        assert_eq!(m[3].images[0].data, "YWJj");
        let result: Value = serde_json::from_str(&m[2].content).unwrap();
        assert_eq!(result["changeId"], result["changes"][0]);
        assert_eq!(result["changeId"], result["observedChanges"][0]);
        let c: Change = store
            .get("change", result["changeId"].as_str().unwrap())
            .unwrap();
        assert_ne!(c.id, "c");
        assert_eq!(c.session_id, session.id);
        assert_eq!(c.status, "imported");
        assert!(crate::tools::review_change(store, root, &c.id, false).is_err());
        let controls = store.control_snapshot(sid).unwrap();
        assert_eq!(controls["goal"]["status"], "paused");
        assert_eq!(controls["goal"]["requestId"], m[0].id);
        assert_eq!(controls["compaction"]["through"], m[0].id);
        assert_eq!(controls["compaction"]["lastMessageId"], m[3].id);
        assert_eq!(controls["queue"], json!([]));
        let plan = crate::history::action(&engine, sid, &m[0].id, "preview", "", true).unwrap();
        assert_eq!(plan["paths"], json!([]));
        crate::history::action(
            &engine,
            sid,
            &m[0].id,
            "revert",
            plan["token"].as_str().unwrap(),
            true,
        )
        .unwrap();
        assert!(store.messages(sid).unwrap().is_empty());
        assert_eq!(store.messages(&other.id).unwrap().len(), 4);
        assert_eq!(fs::read_to_string(root.join("notes.txt")).unwrap(), "after");
    }

    #[test]
    fn reject_changed_invalid_or_unsupported_files_and_roll_back_failed_insert() {
        let dir = tempfile::tempdir().unwrap();
        let engine = fixture(dir.path());
        let store = &engine.store;
        let path = dir.path().join("transfer.desyncedchat");
        let file = ChatFile::capture(&engine, "s").unwrap();
        file.save(&path).unwrap();
        let (_, digest) = ChatFile::load(&path).unwrap();
        let mut edited = json!(file);
        edited["title"] = json!("Changed");
        fs::write(&path, edited.to_string()).unwrap();
        assert!(import(store, &path, &digest, "p", "local")
            .unwrap_err()
            .contains("changed"));
        for (pointer, value) in [
            ("/version", json!(999)),
            ("/messages/0/role", json!("system")),
            ("/messages/1/id", json!("u")),
            ("/messages/3/images/0/mimeType", json!("text/html")),
        ] {
            let mut bad = json!(file);
            *bad.pointer_mut(pointer).unwrap() = value;
            fs::write(&path, bad.to_string()).unwrap();
            assert!(ChatFile::load(&path).is_err());
        }
        fs::write(&path, "{").unwrap();
        assert!(ChatFile::load(&path).is_err());
        store.db.lock().unwrap().execute_batch("CREATE TRIGGER reject_message BEFORE INSERT ON records WHEN NEW.kind='message' BEGIN SELECT RAISE(ABORT,'fixture'); END;").unwrap();
        assert!(file.install(store, "p", "local").is_err());
        assert_eq!(store.list::<Session>("session").unwrap().len(), 1);
        assert_eq!(store.list::<Change>("change").unwrap().len(), 1);
    }
}
