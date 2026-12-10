//! Message boundaries use SQLite audit sequence numbers, never second-resolution timestamps.
use crate::{engine::Engine, store::Store, tools, types::*};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, path::Path};

#[derive(Clone, Serialize, Deserialize)]
struct FileUndo {
    current: Option<String>,
    target: Option<String>,
}
#[derive(Serialize, Deserialize)]
struct RestoreJournal {
    token: String,
    files: BTreeMap<String, FileUndo>,
}

impl Store {
    fn timeline(&self, sid: &str, message: &str) -> Result<(Option<i64>, Vec<String>)> {
        use rusqlite::OptionalExtension;
        let db = self.db.lock().map_err(|e| e.to_string())?;
        let anchor=db.query_row("SELECT id FROM audit WHERE session=?1 AND json_extract(body,'$.kind')='message' AND json_extract(body,'$.data.id')=?2 ORDER BY id LIMIT 1",params![sid,message],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
        let mut query=db.prepare("SELECT json_extract(body,'$.data.id') FROM audit WHERE session=?1 AND id>?2 AND json_extract(body,'$.kind')='change' ORDER BY id").map_err(|e|e.to_string())?;
        let changes = query
            .query_map(params![sid, anchor.unwrap_or(0)], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|e| e.to_string())?;
        Ok((anchor, changes))
    }
    fn fork_messages(&self, s: &Session, messages: &[Message]) -> Result<()> {
        let mut db = self.db.lock().map_err(|e| e.to_string())?;
        let mut sql = || -> rusqlite::Result<()> {
            let tx = db.transaction()?;
            tx.execute(
                "INSERT INTO records VALUES ('session',?1,?2)",
                params![s.id, json!(s).to_string()],
            )?;
            for original in messages {
                let mut copy = original.clone();
                copy.id = id();
                copy.session_id = s.id.clone();
                tx.execute(
                    "INSERT INTO records VALUES ('message',?1,?2)",
                    params![copy.id, json!(copy).to_string()],
                )?;
                tx.execute("INSERT INTO records SELECT 'providerContinuation',?1,body FROM records WHERE kind='providerContinuation' AND id=?2",params![copy.id,original.id])?;
                if matches!(copy.role.as_str(), "user" | "assistant") {
                    let anchor = AgentEvent {
                        session_id: s.id.clone(),
                        kind: "message".into(),
                        created_at: copy.created_at,
                        data: json!({"id":copy.id}),
                    };
                    tx.execute(
                        "INSERT INTO audit(session,body) VALUES (?1,?2)",
                        params![s.id, json!(anchor).to_string()],
                    )?;
                }
            }
            tx.commit()
        };
        sql().map_err(|e| e.to_string())
    }
    fn truncate_history(
        &self,
        s: &Session,
        tail: &[Message],
        anchor: Option<i64>,
        undone: &[String],
    ) -> Result<()> {
        let mut db = self.db.lock().map_err(|e| e.to_string())?;
        let mut sql = || -> rusqlite::Result<()> {
            let tx = db.transaction()?;
            for m in tail {
                tx.execute(
                    "DELETE FROM records WHERE kind IN ('message','providerContinuation') AND id=?1",
                    [&m.id],
                )?;
            }
            tx.execute("UPDATE records SET body=json_set(body,'$.hiddenFromChat',json('true')) WHERE kind='change' AND id IN (SELECT json_extract(body,'$.data.id') FROM audit WHERE session=?1 AND id>?2 AND json_extract(body,'$.kind')='change')",params![s.id,anchor.unwrap_or(0)])?;
            for id in undone {
                tx.execute("UPDATE records SET body=json_set(body,'$.status','reverted') WHERE kind='change' AND id=?1",[id])?;
            }
            tx.execute(
                "DELETE FROM audit WHERE session=?1 AND id>?2",
                params![s.id, anchor.unwrap_or(0)],
            )?;
            tx.execute(
                "DELETE FROM records WHERE id=?1 AND kind IN ('goal','chatQueue','plan','compaction')",
                [&s.id],
            )?;
            tx.execute(
                "DELETE FROM records WHERE id=?1 AND kind='historyRestore'",
                [&s.project_id],
            )?;
            tx.execute("UPDATE records SET body=json_set(body,'$.status','idle') WHERE kind='session' AND id=?1",[&s.id])?;
            tx.commit()
        };
        sql().map_err(|e| e.to_string())
    }
}
pub fn action(
    engine: &Engine,
    sid: &str,
    message: &str,
    mode: &str,
    confirmation: &str,
    files: bool,
) -> Result<Value> {
    let _guard = engine.scheduler.lock().map_err(|e| e.to_string())?;
    let store = &engine.store;
    let mut session: Session = store.get("session", sid)?;
    let messages = store.messages(sid)?;
    let index = messages
        .iter()
        .position(|m| {
            m.id == message && matches!(m.role.as_str(), "user" | "assistant") && !m.observation
        })
        .ok_or("Message not found")?;
    if mode == "branch" {
        session.id = id();
        session.title = format!(
            "Branch · {}",
            session.title.chars().take(100).collect::<String>()
        );
        session.status = "idle".into();
        session.created_at = now();
        store.fork_messages(&session, &messages[..=index])?;
        return Ok(json!(session));
    }
    if !matches!(mode, "preview" | "revert") {
        return Err("Unknown history action".into());
    }
    if engine.is_active(sid) {
        return Err("Wait for this chat to finish before reverting".into());
    }
    let (anchor, ids) = store.timeline(sid, message)?;
    let mut changes = Vec::new();
    let mut plan: BTreeMap<String, FileUndo> = BTreeMap::new();
    let mut warning = None;
    for key in ids {
        if changes.contains(&key) {
            continue;
        }
        let c: Change = store.get("change", &key)?;
        if c.session_id != sid || !matches!(c.status.as_str(), "pending" | "accepted") {
            continue;
        }
        if let Some(file) = plan.get_mut(&c.path) {
            if file.current != c.before {
                warning = Some(format!("{} was edited between agent changes.", c.path));
            }
            file.current = c.after;
        } else {
            plan.insert(
                c.path,
                FileUndo {
                    target: c.before,
                    current: c.after,
                },
            );
        }
        changes.push(key);
    }
    if anchor.is_none() && !plan.is_empty() {
        warning = Some("This older message has no recorded file checkpoint.".into())
    }
    let tail = &messages[index..];
    let token = format!(
        "{:x}",
        Sha256::digest(
            serde_json::to_vec(&json!([
                sid,
                message,
                tail.iter().map(|m| &m.id).collect::<Vec<_>>(),
                changes
            ]))
            .map_err(|e| e.to_string())?
        )
    );
    if mode == "preview" {
        return Ok(
            json!({"token":token,"messages":tail.iter().filter(|m|m.role!="tool").count(),"paths":plan.keys().collect::<Vec<_>>(),"warning":warning}),
        );
    }
    if token != confirmation {
        return Err("The chat changed. Review the updated restore point.".into());
    }
    let journal = store.optional::<RestoreJournal>("historyRestore", &session.project_id)?;
    if journal.as_ref().is_some_and(|j| j.token != token || !files) {
        return Err("Finish the pending file restore at its original message first.".into());
    }
    if files {
        if let Some(reason) = warning {
            return Err(reason);
        }
        let project: Project = store.get("project", &session.project_id)?;
        let root = Path::new(&project.path);
        if engine.workspace_busy(root)? {
            return Err("An agent is working in this folder.".into());
        }
        let resuming = journal.is_some();
        if let Some(j) = journal {
            plan = j.files;
        }
        for (name, f) in &plan {
            let path = tools::scoped_path(root, name)?;
            let actual = tools::content(&path)?;
            if actual != f.current && !(resuming && actual == f.target) {
                return Err(format!(
                    "{name} has newer edits. No files were changed by this attempt."
                ));
            }
        }
        store.put(
            "historyRestore",
            &session.project_id,
            &RestoreJournal {
                token: token.clone(),
                files: plan.clone(),
            },
        )?;
        for (name, f) in &plan {
            let path = tools::scoped_path(root, name)?;
            let actual = tools::content(&path)?;
            if actual == f.target {
                continue;
            }
            if actual != f.current {
                return Err(format!("{name} changed during restore. Resolve the conflict and retry this restore point."));
            }
            match &f.target {
                Some(text) => tools::atomic_write(&path, text)?,
                None => std::fs::remove_file(path).map_err(|e| e.to_string())?,
            }
        }
    }
    store.truncate_history(
        &session,
        tail,
        anchor.map(|id| id - 1),
        if files { &changes } else { &[] },
    )?;
    Ok(json!({"draft":messages[index].content}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    #[test]
    fn fork_and_revert_use_message_boundaries_and_preserve_other_edits() {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::open(&dir.path().join("db.sqlite")).unwrap());
        let engine = Engine::new(store.clone());
        let session = Session {
            reasoning_effort: None,
            id: "s".into(),
            title: "Original".into(),
            project_id: "p".into(),
            provider_id: "prov".into(),
            model: "test".into(),
            status: "idle".into(),
            created_at: 1,
            execution_target: None,
            enabled_skills: vec![],
        };
        store
            .put(
                "project",
                "p",
                &Project {
                    id: "p".into(),
                    name: "project".into(),
                    path: dir.path().to_str().unwrap().into(),
                    created_at: 1,
                },
            )
            .unwrap();
        store.put("session", "s", &session).unwrap();
        let add = |kind: &str, data: Value| {
            store
                .audit(&AgentEvent {
                    session_id: "s".into(),
                    kind: kind.into(),
                    data,
                    created_at: 1,
                })
                .unwrap()
        };
        let m = Message::new("s", "user", "keep".into());
        store.put("message", &m.id, &m).unwrap();
        add("message", json!(m));
        for (path, text) in [("one", "first"), ("one", "second"), ("two", "last")] {
            let c = tools::change_file(&store, "s", dir.path(), path, Some(text.into())).unwrap();
            add("change", json!(c));
        }
        let end = Message::new("s", "assistant", "later".into());
        store.put("message", &end.id, &end).unwrap();
        add("message", json!(end));
        let branch = action(&engine, "s", &m.id, "branch", "", false).unwrap();
        let fork = store.messages(branch["id"].as_str().unwrap()).unwrap();
        assert_eq!(fork.len(), 1);
        assert_ne!(fork[0].id, m.id);
        store
            .put("compaction", "s", &json!({"summary":"old checkpoint"}))
            .unwrap();
        let preview = action(&engine, "s", &m.id, "preview", "", false).unwrap();
        assert_eq!(preview["messages"], 2);
        assert_eq!(preview["paths"], json!(["one", "two"]));
        let token = preview["token"].as_str().unwrap();
        std::fs::write(dir.path().join("two"), "my edits").unwrap();
        assert!(action(&engine, "s", &m.id, "revert", token, true).is_err());
        assert_eq!(
            std::fs::read_to_string(dir.path().join("one")).unwrap(),
            "second"
        );
        assert_eq!(store.messages("s").unwrap().len(), 2);
        std::fs::write(dir.path().join("two"), "last").unwrap();
        assert!(action(&engine, "s", &m.id, "revert", "stale", true).is_err());
        let reverted = action(&engine, "s", &m.id, "revert", token, true).unwrap();
        assert_eq!(reverted["draft"], "keep");
        assert!(!dir.path().join("one").exists() && !dir.path().join("two").exists());
        assert!(store.messages("s").unwrap().is_empty());
        assert!(store
            .optional::<Value>("compaction", "s")
            .unwrap()
            .is_none());
        assert_eq!(
            store
                .messages(branch["id"].as_str().unwrap())
                .unwrap()
                .len(),
            1
        );
    }
}
