use super::*;
use serde::{Deserialize, Serialize};
use tokio::sync::Notify;

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Queued {
    pub id: String,
    pub prompt: String,
    #[serde(default)]
    pub steer: bool,
    #[serde(default)]
    pub persistent: bool,
}

pub(super) struct ActiveRun {
    pub root: PathBuf,
    pub cancel: CancellationToken,
    pub wake: Arc<Notify>,
}

impl Engine {
    pub(crate) fn set_effort(&self, id: &str, value: &Value) -> Result<Session> {
        let _guard = self.scheduler.lock().map_err(|e| e.to_string())?;
        if self.is_active(id) {
            return Err("Change effort after this run finishes".into());
        }
        let mut session: Session = self.store.get("session", id)?;
        let provider: ProviderConfig = self.store.get("provider", &session.provider_id)?;
        session.reasoning_effort = crate::reasoning::selection(&provider, &session.model, value)?;
        self.store.put("session", id, &session)?;
        Ok(session)
    }

    fn queue(&self, session: &str) -> Result<Vec<Queued>> {
        Ok(self
            .store
            .optional("chatQueue", session)?
            .unwrap_or_default())
    }
    pub fn chat_controls(&self, session: &str) -> Result<Value> {
        let _: Session = self.store.get("session", session)?;
        let snapshot = self.store.control_snapshot(session)?;
        let queue: Vec<Queued> =
            serde_json::from_value(snapshot["queue"].clone()).map_err(|e| e.to_string())?;
        let c = &snapshot["compaction"];
        Ok(
            json!({"revision":snapshot["revision"], "question":snapshot["question"], "queue":queue.iter().map(|q|json!({
                "id":q.id,"text":q.prompt.chars().take(240).collect::<String>(),"steering":q.steer
            })).collect::<Vec<_>>(), "goal":snapshot["goal"], "compaction":if c.is_null() { Value::Null } else {
                json!({"lastMessageId":c["lastMessageId"],"beforeTokens":c["beforeTokens"],"afterTokens":c["afterTokens"],"createdAt":c["createdAt"]})
            }}),
        )
    }
    pub(super) fn steering_pending(&self, session: &str) -> Result<bool> {
        Ok(self.queue(session)?.iter().any(|q| q.steer))
    }

    pub(super) fn changed(&self, session: &str, sink: &EventSink) {
        if let Ok(v) = self.chat_controls(session) {
            emit(sink, session, "chatControls", v);
        }
    }
    #[cfg(test)]
    pub fn start(self: &Arc<Self>, session: String, prompt: String, sink: EventSink) -> Result<()> {
        self.start_prompt(session, prompt, sink, false)
    }

    pub fn start_prompt(
        self: &Arc<Self>,
        session: String,
        prompt: String,
        sink: EventSink,
        persistent: bool,
    ) -> Result<()> {
        if prompt.trim().is_empty() || prompt.len() > 200_000 {
            return Err("Request must contain 1–200,000 bytes".into());
        }
        let _guard = self.scheduler.lock().map_err(|e| e.to_string())?;
        let mut queue = self.queue(&session)?;
        if self.is_active(&session) || !queue.is_empty() {
            let _: Session = self.store.get("session", &session)?;
            if queue.len() >= 20 {
                return Err("This chat already has 20 queued messages".into());
            }
            queue.push(Queued {
                id: id(),
                prompt,
                steer: false,
                persistent,
            });
            self.store.put("chatQueue", &session, &queue)?;
            self.changed(&session, &sink);
            if self.is_active(&session) {
                return Ok(());
            }
            return self.next_locked(&session, sink);
        }
        self.start_locked(session, prompt, sink, None, persistent)
    }
    pub fn queue_action(
        self: &Arc<Self>,
        sid: &str,
        item: &str,
        action: &str,
        sink: EventSink,
    ) -> Result<Value> {
        let _guard = self.scheduler.lock().map_err(|e| e.to_string())?;
        let mut queue = self.queue(sid)?;
        if !matches!(action, "remove" | "steer") {
            return Err("Unknown queue action".into());
        }
        let Some(index) = queue.iter().position(|q| q.id == item) else {
            // A consumed/removed item is already resolved, including delayed UI clicks.
            return self.chat_controls(sid);
        };
        match action {
            "remove" => {
                queue.remove(index);
            }
            "steer" => {
                let mut entry = queue.remove(index);
                entry.steer = true;
                queue.insert(0, entry);
            }
            _ => return Err("Unknown queue action".into()),
        }
        self.store.put("chatQueue", sid, &queue)?;
        self.changed(sid, &sink);
        if action == "steer" {
            let wake = self
                .active
                .lock()
                .map_err(|e| e.to_string())?
                .get(sid)
                .map(|r| r.wake.clone());
            if let Some(wake) = wake {
                wake.notify_one()
            } else {
                self.next_locked(sid, sink)?
            }
        }
        self.chat_controls(sid)
    }
    pub(super) fn next_locked(self: &Arc<Self>, sid: &str, sink: EventSink) -> Result<()> {
        let mut queue = self.queue(sid)?;
        if !queue.is_empty() {
            let entry = queue.remove(0);
            self.start_locked(
                sid.into(),
                entry.prompt,
                sink.clone(),
                Some(queue),
                entry.persistent,
            )?;
            self.changed(sid, &sink);
        }
        Ok(())
    }
    pub(super) fn take_steering(
        &self,
        rt: &ToolRuntime,
        messages: &mut Vec<Message>,
    ) -> Result<()> {
        let _guard = self.scheduler.lock().map_err(|e| e.to_string())?;
        let mut queue = self.queue(&rt.session)?;
        let mut added = Vec::new();
        let mut goal = None;
        queue.retain(|entry| {
            if entry.steer {
                let message = Message::new(&rt.session, "user", entry.prompt.clone());
                if entry.persistent && goal.is_none() {
                    goal = Some(persistent_goal(&message));
                }
                added.push(message);
                false
            } else {
                true
            }
        });
        if added.is_empty() {
            return Ok(());
        }
        let mut records = vec![("chatQueue".into(), rt.session.clone(), json!(queue))];
        if let Some(goal) = goal {
            records.push(("goal".into(), rt.session.clone(), goal));
        }
        for m in &added {
            records.push(("message".into(), m.id.clone(), json!(m)))
        }
        self.store.put_batch(records)?;
        for m in added {
            emit(&rt.sink, &rt.session, "message", json!(m));
            messages.push(m);
        }
        self.changed(&rt.session, &rt.sink);
        Ok(())
    }
    pub(super) fn finished(
        self: &Arc<Self>,
        sid: &str,
        status: &str,
        sink: EventSink,
        audit: &EventSink,
    ) {
        let Ok(_guard) = self.scheduler.lock() else {
            return;
        };
        let _ = self.store.status(sid, status);
        if status != "completed" {
            if let Ok(Some(mut goal)) = self.store.optional::<Value>("goal", sid) {
                if goal["status"] == "active" {
                    goal["status"] = json!("paused");
                    let _ = self.store.put("goal", sid, &goal);
                    self.changed(sid, audit);
                }
            }
        }
        if let Ok(mut runs) = self.active.lock() {
            runs.remove(sid);
        }
        if let Ok(mut leases) = self.vm_leases.lock() {
            leases.retain(|_, owner| owner != sid);
        }
        emit(audit, sid, "status", json!({"status":status}));
        if status == "completed" {
            if let Err(e) = self.next_locked(sid, sink) {
                emit(
                    audit,
                    sid,
                    "error",
                    json!({"message":format!("Queued message is waiting: {e}")}),
                );
            }
        }
    }
    pub fn goal_action(
        self: &Arc<Self>,
        sid: &str,
        action: &str,
        text: &str,
        sink: EventSink,
    ) -> Result<Value> {
        let _guard = self.scheduler.lock().map_err(|e| e.to_string())?;
        let _: Session = self.store.get("session", sid)?;
        let old = self.store.optional::<Value>("goal", sid)?;
        let mut goal = old.clone().unwrap_or(Value::Null);
        match action {
            "set" if !text.trim().is_empty() && text.len() <= 8000 => {
                goal = json!({"text":text.trim(),"status":"active"})
            }
            "pause" if goal["status"] == "active" => goal["status"] = json!("paused"),
            "resume" if !goal.is_null() => goal["status"] = json!("active"),
            "clear" => {
                self.store.delete("goal", sid)?;
                self.changed(sid, &sink);
                return self.chat_controls(sid);
            }
            _ => {
                return Err(
                    "Use /goal <objective>, /goal pause, /goal resume or /goal clear".into(),
                )
            }
        }
        self.store.put("goal", sid, &goal)?;
        if action != "pause" {
            if let Some(wake) = self
                .active
                .lock()
                .map_err(|e| e.to_string())?
                .get(sid)
                .map(|r| r.wake.clone())
            {
                wake.notify_one();
            }
        }
        if action == "pause" && self.is_active(sid) {
            self.cancel(sid)?;
        }
        if action != "pause" && !self.is_active(sid) {
            if let Err(e) = self.start_locked(
                sid.into(),
                if goal["persistent"] == true {
                    "Resume the persistent task and verify the remaining work.".into()
                } else {
                    format!(
                        "Work toward the chat goal: {}",
                        goal["text"].as_str().unwrap_or("")
                    )
                },
                sink.clone(),
                None,
                false,
            ) {
                if let Some(value) = old {
                    self.store.put("goal", sid, &value)?
                } else {
                    self.store.delete("goal", sid)?
                }
                return Err(e);
            }
        }
        self.changed(sid, &sink);
        self.chat_controls(sid)
    }
}

pub(super) fn persistent_goal(message: &Message) -> Value {
    json!({"text":message.content.chars().take(1000).collect::<String>(),
        "requestId":message.id,"status":"active","persistent":true})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn followups_wait_and_only_steered_messages_enter_the_running_context() {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::open(&dir.path().join("db")).unwrap());
        let e = Arc::new(Engine::new(store.clone()));
        let s = Session {
            reasoning_effort: None,
            id: "s".into(),
            project_id: "p".into(),
            provider_id: "x".into(),
            model: "test".into(),
            title: "Queue".into(),
            status: "running".into(),
            created_at: 0,
            execution_target: None,
            enabled_skills: vec![],
        };
        store.put("session", "s", &s).unwrap();
        let cancel = CancellationToken::new();
        e.active.lock().unwrap().insert(
            "s".into(),
            ActiveRun {
                root: dir.path().into(),
                wake: Default::default(),
                cancel: cancel.clone(),
            },
        );
        let sink: EventSink = Arc::new(|_| ());
        for text in ["next", "urgent", "drop"] {
            e.start("s".into(), text.into(), sink.clone()).unwrap();
        }
        assert!(store.messages("s").unwrap().is_empty());
        let q = e.queue("s").unwrap();
        e.queue_action("s", &q[2].id, "remove", sink.clone())
            .unwrap();
        e.queue_action("s", &q[1].id, "steer", sink.clone())
            .unwrap();
        let rt = ToolRuntime {
            root: dir.path().into(),
            store: store.clone(),
            session: "s".into(),
            sink,
            cancel: cancel.clone(),
        };
        let mut messages = Vec::new();
        e.take_steering(&rt, &mut messages).unwrap();
        e.take_steering(&rt, &mut messages).unwrap();
        assert!(!cancel.is_cancelled());
        assert_eq!(messages.len(), 1);
        assert_eq!(messages[0].content, "urgent");
        assert_eq!(e.queue("s").unwrap()[0].prompt, "next");
        assert_eq!(Engine::new(store).queue("s").unwrap().len(), 1);
    }
}
