use crate::types::*;
use rusqlite::{params, Connection};
use serde::{de::DeserializeOwned, Serialize};
use std::{path::Path, sync::Mutex};

pub struct Store {
    pub(crate) db: Mutex<Connection>,
}
pub fn migrate_legacy(old: &Path, new: &Path) -> Result<()> {
    if new.exists() || !old.is_file() {
        return Ok(());
    }
    let source = Connection::open(old).map_err(|e| e.to_string())?;
    source
        .execute("VACUUM INTO ?1", [new.to_string_lossy().as_ref()])
        .map_err(|e| format!("Could not migrate the existing workspace database: {e}"))?;
    Ok(())
}
impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        let db = Connection::open(path).map_err(|e| e.to_string())?;
        db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS records (kind TEXT NOT NULL,id TEXT NOT NULL,body TEXT NOT NULL,PRIMARY KEY(kind,id));
 CREATE INDEX IF NOT EXISTS message_session ON records(json_extract(body,'$.sessionId')) WHERE kind='message';
 CREATE TABLE IF NOT EXISTS chat_control_versions (session TEXT PRIMARY KEY, version INTEGER NOT NULL);
 CREATE TRIGGER IF NOT EXISTS controls_insert AFTER INSERT ON records WHEN NEW.kind IN ('chatQueue','goal','compaction') BEGIN
 INSERT INTO chat_control_versions VALUES(NEW.id,1) ON CONFLICT(session) DO UPDATE SET version=version+1; END;
 CREATE TRIGGER IF NOT EXISTS controls_update AFTER UPDATE ON records WHEN NEW.kind IN ('chatQueue','goal','compaction') BEGIN
 INSERT INTO chat_control_versions VALUES(NEW.id,1) ON CONFLICT(session) DO UPDATE SET version=version+1; END;
 CREATE TRIGGER IF NOT EXISTS controls_delete AFTER DELETE ON records WHEN OLD.kind IN ('chatQueue','goal','compaction') BEGIN
 INSERT INTO chat_control_versions VALUES(OLD.id,1) ON CONFLICT(session) DO UPDATE SET version=version+1; END;
 CREATE TRIGGER IF NOT EXISTS question_insert AFTER INSERT ON records WHEN NEW.kind='chatQuestion' BEGIN
 INSERT INTO chat_control_versions VALUES(NEW.id,1) ON CONFLICT(session) DO UPDATE SET version=version+1; END;
 CREATE TRIGGER IF NOT EXISTS question_delete AFTER DELETE ON records WHEN OLD.kind='chatQuestion' BEGIN
 INSERT INTO chat_control_versions VALUES(OLD.id,1) ON CONFLICT(session) DO UPDATE SET version=version+1; END;
 CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY,session TEXT,body TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS audit_session ON audit(session,id);
 CREATE VIRTUAL TABLE IF NOT EXISTS knowledge USING fts5(title,body,source,version);").map_err(|e|e.to_string())?;
        // A running process cannot survive an application restart. Keep history, clear stale states.
        db.execute("DELETE FROM records WHERE kind='chatQuestion'", []).map_err(|e| e.to_string())?;
        let store = Self { db: Mutex::new(db) };
        for mut session in store.list::<Session>("session")? {
            if matches!(
                session.status.as_str(),
                "running" | "approval" | "compacting" | "waiting"
            ) {
                if let Some(mut goal) = store.optional::<serde_json::Value>("goal", &session.id)? {
                    if goal["status"] == "active" {
                        goal["status"] = "paused".into();
                        store.put("goal", &session.id, &goal)?;
                    }
                }
                session.status = "interrupted".into();
                store.put("session", &session.id, &session)?;
            }
        }
        Ok(store)
    }
    /// One SQL snapshot keeps the payload and its persisted ordering token consistent.
    pub fn control_snapshot(&self, session: &str) -> Result<serde_json::Value> {
        let db = self.db.lock().map_err(|e| e.to_string())?;
        let body: String = db.query_row(
            "SELECT json_object('revision',coalesce((SELECT version FROM chat_control_versions WHERE session=?1),0),
            'queue',json(coalesce((SELECT body FROM records WHERE kind='chatQueue' AND id=?1),'[]')),
            'goal',json((SELECT body FROM records WHERE kind='goal' AND id=?1)),
            'question',json((SELECT body FROM records WHERE kind='chatQuestion' AND id=?1)),
            'compaction',json((SELECT body FROM records WHERE kind='compaction' AND id=?1)))",
            [session], |row| row.get(0),
        ).map_err(|e| e.to_string())?;
        serde_json::from_str(&body).map_err(|e| e.to_string())
    }
    pub fn put<T: Serialize>(&self, kind: &str, id: &str, value: &T) -> Result<()> {
        let body = serde_json::to_string(value).map_err(|e| e.to_string())?;
        self.db
            .lock()
            .map_err(|e| e.to_string())?
            .execute(
                "INSERT OR REPLACE INTO records VALUES (?1,?2,?3)",
                params![kind, id, body],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    /// Commit an imported conversation and its source link as one unit.
    pub fn put_batch(&self, records: Vec<(String, String, serde_json::Value)>) -> Result<()> {
        let mut db = self.db.lock().map_err(|e| e.to_string())?;
        let tx = db.transaction().map_err(|e| e.to_string())?;
        for (kind, id, value) in records {
            tx.execute(
                "INSERT OR REPLACE INTO records VALUES (?1,?2,?3)",
                params![
                    kind,
                    id,
                    serde_json::to_string(&value).map_err(|e| e.to_string())?
                ],
            )
            .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())
    }
    pub fn list<T: DeserializeOwned>(&self, kind: &str) -> Result<Vec<T>> {
        self.query_records("SELECT body FROM records WHERE kind=?1 ORDER BY rowid", kind)
    }
    pub(crate) fn query_records<T: DeserializeOwned>(&self, sql: &str, key: &str) -> Result<Vec<T>> {
        let db = self.db.lock().map_err(|e| e.to_string())?;
        let mut stmt = db.prepare(sql).map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([key], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        rows.map(|r| {
            serde_json::from_str(&r.map_err(|e| e.to_string())?).map_err(|e| e.to_string())
        })
        .collect()
    }
    pub fn optional<T: DeserializeOwned>(&self, kind: &str, id: &str) -> Result<Option<T>> {
        use rusqlite::OptionalExtension;
        let db = self.db.lock().map_err(|e| e.to_string())?;
        let body: Option<String> = db
            .query_row(
                "SELECT body FROM records WHERE kind=?1 AND id=?2",
                params![kind, id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        body.map(|b| serde_json::from_str(&b).map_err(|e| e.to_string()))
            .transpose()
    }
    pub fn get<T: DeserializeOwned>(&self, kind: &str, id: &str) -> Result<T> {
        let db = self.db.lock().map_err(|e| e.to_string())?;
        let body: String = db
            .query_row(
                "SELECT body FROM records WHERE kind=?1 AND id=?2",
                params![kind, id],
                |r| r.get(0),
            )
            .map_err(|_| format!("{kind} not found"))?;
        serde_json::from_str(&body).map_err(|e| e.to_string())
    }
    pub fn delete(&self, kind: &str, id: &str) -> Result<()> {
        self.db
            .lock()
            .map_err(|e| e.to_string())?
            .execute(
                "DELETE FROM records WHERE kind=?1 AND id=?2",
                params![kind, id],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    pub fn messages(&self, session: &str) -> Result<Vec<Message>> {
        // Use message_session before deserializing potentially large tool logs.
        self.query_records(
            "SELECT body FROM records WHERE kind='message' AND json_extract(body,'$.sessionId')=?1 ORDER BY rowid",
            session,
        )
    }
    /// Bounded phone transcript, including activity but excluding images and provider state.
    pub fn dispatch_messages(&self, session: &str) -> Result<Vec<serde_json::Value>> {
        let db = self.db.lock().map_err(|e| e.to_string())?;
        let mut query = db.prepare("SELECT json_object('id',id,'role',json_extract(body,'$.role'),'content',CASE WHEN kind='message' AND json_extract(body,'$.role')='tool' AND length(json_extract(body,'$.content'))>12000 THEN (json_object('preview',substr(json_extract(body,'$.content'),1,12000),'truncated',1) || '') ELSE substr(json_extract(body,'$.content'),1,100000) END,
            'toolCallId',json_extract(body,'$.toolCallId'),'observation',json_extract(body,'$.observation'),
            'toolCalls',json(coalesce((SELECT json_group_array(json_object('id',json_extract(value,'$.id'),'name',json_extract(value,'$.name'),
                'arguments',json(CASE WHEN length(json_extract(value,'$.arguments'))>12000 THEN json_object('preview',substr(json_extract(value,'$.arguments'),1,12000)) ELSE coalesce(json_extract(value,'$.arguments'),'{}') END))) FROM json_each(body,'$.toolCalls')),'[]')), 'createdAt',json_extract(body,'$.createdAt'),'author',json_extract(body,'$.author'),
            'usage',json_object(
                'inputTokens',coalesce(json_extract(body,'$.usage.inputTokens'),0),
                'outputTokens',coalesce(json_extract(body,'$.usage.outputTokens'),0),
                'estimatedCost',json_extract(body,'$.usage.estimatedCost')
            )) FROM records WHERE kind='message'  AND json_extract(body,'$.sessionId')=?1 AND json_extract(body,'$.role') IN ('user','assistant','tool') ORDER BY rowid DESC LIMIT 60").map_err(|e|e.to_string())?;
        let rows = query
            .query_map([session], |row| row.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        let mut messages: Vec<serde_json::Value> = rows
            .map(|row| {
                serde_json::from_str(&row.map_err(|e| e.to_string())?).map_err(|e| e.to_string())
            })
            .collect::<Result<_>>()?;
        messages.reverse();
        Ok(messages)
    }
    /// Project only the activity fields displayed on paired devices.
    pub fn dispatch_activity(&self, session: &str) -> Result<Vec<AgentEvent>> {
        let db = self.db.lock().map_err(|e| e.to_string())?;
        let mut stmt = db
            .prepare(
                "SELECT json_extract(body,'$.kind'), json_extract(body,'$.createdAt'),
                json_extract(body,'$.data.name'), json_extract(body,'$.data.iteration'),
                json_extract(body,'$.data.path'), json_extract(body,'$.data.status'), json_extract(body,'$.data.id'), json_extract(body,'$.data.task')
            FROM audit WHERE session=?1 AND json_extract(body,'$.kind') IN
                ('iteration','status','toolStart','toolEnd','change','knowledge','subagent')
            ORDER BY id DESC LIMIT 35",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([session], |row| {
                let kind: String = row.get(0)?;
                let data = match kind.as_str() {
                    "toolStart" => serde_json::json!({"name":row.get::<_,Option<String>>(2)?}),
                    "subagent"=>serde_json::json!({"id":row.get::<_,Option<String>>(6)?,"task":row.get::<_,Option<String>>(7)?,"status":row.get::<_,Option<String>>(5)?}),
                    "iteration" => serde_json::json!({"iteration":row.get::<_,Option<u64>>(3)?}),
                    "change" => serde_json::json!({"path":row.get::<_,Option<String>>(4)?}),
                    "status" => serde_json::json!({"status":row.get::<_,Option<String>>(5)?}),
                    _ => serde_json::json!({}),
                };
                Ok(AgentEvent {
                    session_id: session.to_owned(),
                    created_at: row.get(1)?,
                    kind,
                    data,
                })
            })
            .map_err(|e| e.to_string())?;
        let mut events = rows
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|e| e.to_string())?;
        events.reverse();
        Ok(events)
    }
    pub fn status(&self, session: &str, status: &str) -> Result<()> {
        let mut s: Session = self.get("session", session)?;
        s.status = status.into();
        self.put("session", session, &s)
    }
    pub fn audit(&self, event: &AgentEvent) -> Result<()> {
        self.db
            .lock()
            .map_err(|e| e.to_string())?
            .execute(
                "INSERT INTO audit(session,body) VALUES (?1,?2)",
                params![
                    event.session_id,
                    serde_json::to_string(event).map_err(|e| e.to_string())?
                ],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    pub fn events(&self, session: &str) -> Result<Vec<AgentEvent>> {
        self.query_records("SELECT body FROM audit WHERE session=?1 ORDER BY id", session)
    }
    pub fn recent_events(&self, session: &str) -> Result<Vec<AgentEvent>> {
        // The desktop merges only the last 500 events with live updates.
        let mut events = self.query_records(
            "SELECT body FROM audit WHERE session=?1 ORDER BY id DESC LIMIT 500",
            session,
        )?;
        events.reverse();
        Ok(events)
    }
    pub fn index(&self, title: &str, body: &str, source: &str, version: &str) -> Result<()> {
        let mut db = self.db.lock().map_err(|e| e.to_string())?;
        let tx = db.transaction().map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM knowledge WHERE source=?1", [source])
            .map_err(|e| e.to_string())?;
        for chunk in knowledge_chunks(body) {
            tx.execute(
                "INSERT INTO knowledge(title,body,source,version) VALUES (?1,?2,?3,?4)",
                params![title, chunk, source, version],
            )
            .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())
    }
    pub fn retrieve(&self, query: &str) -> Result<Vec<serde_json::Value>> {
        let words: Vec<_> = query
            .split(|c: char| !c.is_alphanumeric())
            .filter(|s| s.len() > 2)
            .take(16)
            .map(|s| format!("\"{}\"", s))
            .collect();
        if words.is_empty() {
            return Ok(vec![]);
        }
        let db = self.db.lock().map_err(|e| e.to_string())?;
        let mut stmt=db.prepare("SELECT title,substr(body,1,8000),source,version FROM knowledge WHERE knowledge MATCH ?1 ORDER BY bm25(knowledge) LIMIT 4").map_err(|e|e.to_string())?;
        let rows=stmt.query_map([words.join(" OR ")],|r|Ok(serde_json::json!({"title":r.get::<_,String>(0)?,"body":r.get::<_,String>(1)?,"source":r.get::<_,String>(2)?,"version":r.get::<_,String>(3)?}))).map_err(|e|e.to_string())?;
        rows.map(|r| r.map_err(|e| e.to_string())).collect()
    }
}
fn knowledge_chunks(body: &str) -> Vec<String> {
    let mut chunks = Vec::new();
    let mut current = String::new();
    for paragraph in body.split("\n\n") {
        if current.len() + paragraph.len() > 6000 && !current.is_empty() {
            chunks.push(std::mem::take(&mut current));
        }
        for ch in paragraph.chars() {
            if current.len() + ch.len_utf8() > 6000 {
                chunks.push(std::mem::take(&mut current));
            }
            current.push(ch);
        }
        current.push_str("\n\n");
    }
    if !current.trim().is_empty() {
        chunks.push(current);
    }
    chunks
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn desktop_history_loads_only_this_chat_and_its_recent_activity() {
        let store = Store::open(Path::new(":memory:")).unwrap();
        for text in ["first", "second"] {
            let m = Message::new("s", "user", text.into());
            store.put("message", &m.id, &m).unwrap();
        }
        // A different chat's incompatible record should never be decoded.
        store.put("message", "other", &serde_json::json!({"sessionId":"other"})).unwrap();
        let messages = store.messages("s").unwrap();
        assert_eq!(messages.len(), 2);
        assert_eq!(messages[0].content, "first");
        assert_eq!(messages[1].content, "second");
        for i in 0..505 {
            store.audit(&AgentEvent {
                session_id: "s".into(),
                kind: "iteration".into(),
                data: serde_json::Value::Null,
                created_at: i,
            }).unwrap();
        }
        let recent = store.recent_events("s").unwrap();
        assert_eq!(recent.len(), 500);
        assert_eq!(recent[0].created_at, 5);
        assert_eq!(recent[499].created_at, 504);
        assert_eq!(store.events("s").unwrap().len(), 505);
    }
    #[test]
    fn rebrand_migrates_database_without_overwriting_existing_data() {
        let d = tempfile::tempdir().unwrap();
        let old = d.path().join("old.db");
        let new = d.path().join("new.db");
        let s = Store::open(&old).unwrap();
        s.put("setting", "value", &"legacy").unwrap();
        migrate_legacy(&old, &new).unwrap();
        let target = Store::open(&new).unwrap();
        assert_eq!(target.get::<String>("setting", "value").unwrap(), "legacy");
        target.put("setting", "value", &"new work").unwrap();
        migrate_legacy(&old, &new).unwrap();
        assert_eq!(
            target.get::<String>("setting", "value").unwrap(),
            "new work"
        );
        assert!(old.exists());
    }
    #[test]
    fn retrieves_relevant_late_document_chunk() {
        let dir = tempfile::tempdir().unwrap();
        let s = Store::open(&dir.path().join("test.db")).unwrap();
        let body = format!(
            "{}\n\nCritical EPROCESS evidence is here.",
            "irrelevant paragraph ".repeat(1000)
        );
        s.index("Research", &body, "fixture:long", "2").unwrap();
        let r = s.retrieve("EPROCESS").unwrap();
        assert_eq!(r.len(), 1);
        assert!(r[0]["body"].as_str().unwrap().contains("Critical EPROCESS"));
        assert_eq!(r[0]["version"], "2");
    }
    #[test]
    fn persistence_and_retrieval() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test.db");
        let s = Store::open(&path).unwrap();
        s.put("setting", "name", &"Desynced").unwrap();
        s.index(
            "PE analysis",
            "Inspect PE sections and imports",
            "builtin:pe",
            "1",
        )
        .unwrap();
        assert_eq!(s.retrieve("PE imports").unwrap().len(), 1);
        drop(s);
        assert_eq!(
            Store::open(&path)
                .unwrap()
                .get::<String>("setting", "name")
                .unwrap(),
            "Desynced"
        );
    }
    #[test]
    fn imported_record_batches_roll_back_on_failure() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("batch.db")).unwrap();
        store.db.lock().unwrap().execute_batch("CREATE TRIGGER reject_test_import BEFORE INSERT ON records WHEN NEW.id='reject' BEGIN SELECT RAISE(ABORT,'test rejection'); END;").unwrap();
        let batch = vec![
            (
                "message".into(),
                "first".into(),
                serde_json::json!({"content":"first"}),
            ),
            (
                "message".into(),
                "reject".into(),
                serde_json::json!({"content":"second"}),
            ),
        ];
        assert!(store.put_batch(batch).is_err());
        assert!(store
            .list::<serde_json::Value>("message")
            .unwrap()
            .is_empty());
    }
    #[test]
    fn controls_remain_ordered_across_deletes_batches_and_restart() {
        use serde_json::json;
        let d = tempfile::tempdir().unwrap();
        let path = d.path().join("controls.db");
        let store = Store::open(&path).unwrap();
        assert_eq!(store.control_snapshot("s").unwrap()["revision"], 0);
        store.put("chatQueue", "s", &json!([{"id":"q"}])).unwrap();
        let queued = store.control_snapshot("s").unwrap();
        store
            .put_batch(vec![
                ("chatQueue".into(), "s".into(), json!([])),
                ("goal".into(), "s".into(), json!({"text":"Task"})),
            ])
            .unwrap();
        let consumed = store.control_snapshot("s").unwrap();
        assert!(consumed["revision"].as_u64().unwrap() > queued["revision"].as_u64().unwrap());
        assert_eq!(consumed["queue"], json!([]));
        store.delete("goal", "s").unwrap();
        let cleared = store.control_snapshot("s").unwrap();
        assert!(cleared["revision"].as_u64().unwrap() > consumed["revision"].as_u64().unwrap());
        assert!(cleared["goal"].is_null());
        drop(store);
        assert_eq!(
            Store::open(&path).unwrap().control_snapshot("s").unwrap(),
            cleared
        );
    }
    #[test]
    fn phone_activity_preserves_tool_links_and_bounds_output_without_provider_state() {
        use serde_json::json;
        let d = tempfile::tempdir().unwrap();
        let store = Store::open(&d.path().join("phone.db")).unwrap();
        let mut m = Message::new("s", "assistant", "Running tests".into());
        m.tool_calls.push(ToolCall {
            id: "call".into(),
            name: "execute_command".into(),
            arguments: json!({"command":"npm test"}),
            provider_data: Some(json!("private-provider-signature")),
        });
        store.put("message", &m.id, &m).unwrap();
        let mut result = Message::new("s", "tool", json!({"stdout":"a".repeat(50000)}).to_string());
        result.tool_call_id = Some("call".into());
        store.put("message", &result.id, &result).unwrap();
        let phone = store.dispatch_messages("s").unwrap();
        assert_eq!(phone.len(), 2);
        assert_eq!(phone[0]["toolCalls"][0]["arguments"]["command"], "npm test");
        assert_eq!(phone[1]["toolCallId"], "call");
        let output: serde_json::Value =
            serde_json::from_str(phone[1]["content"].as_str().unwrap()).unwrap();
        assert_eq!(output["truncated"], 1);
        assert!(output["preview"].as_str().unwrap().len() <= 12000);
        assert!(!json!(phone)
            .to_string()
            .contains("private-provider-signature"));
    }
}
