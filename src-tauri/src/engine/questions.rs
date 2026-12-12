use super::*;
use tokio::sync::{oneshot, Notify};

impl Engine {
    pub fn answer_question(&self, sid: &str, request: &str, answers: &Value) -> Result<Value> {
        let mut pending = self.questions.lock().map_err(|e| e.to_string())?;
        let question: Value = self
            .store
            .get("chatQuestion", sid)
            .map_err(|_| "This question is no longer pending")?;
        if question["id"] != request {
            return Err("This question is no longer pending".into());
        }
        let value = if answers.is_null() {
            json!({"skipped":true})
        } else {
            let answers = answers
                .as_array()
                .ok_or("Provide one answer per question")?;
            let items = question["questions"].as_array().ok_or("Invalid question")?;
            if answers.len() != items.len() {
                return Err("Provide one answer per question".into());
            }
            let mut response = Vec::new();
            for (item, answer) in items.iter().zip(answers) {
                let answer = answer.as_str().unwrap_or_default().trim();
                if answer.is_empty() || answer.chars().count() > 2000 {
                    return Err("Answers must contain 1–2,000 characters".into());
                }
                response.push(json!({"question":item["prompt"],"answer":answer}));
            }
            json!({"answers":response})
        };
        let tx = pending
            .remove(sid)
            .ok_or("This question is no longer pending")?;
        tx.send(value)
            .map_err(|_| "The agent is no longer waiting for an answer")?;
        Ok(json!(true))
    }

    pub(super) async fn ask_user(
        &self,
        rt: &ToolRuntime,
        arguments: &Value,
        wake: &Notify,
    ) -> Result<Value> {
        let items = arguments["questions"]
            .as_array()
            .ok_or("Missing questions")?;
        for item in items {
            if item["prompt"]
                .as_str()
                .unwrap_or_default()
                .trim()
                .is_empty()
            {
                return Err("Question text cannot be blank".into());
            }
            if let Some(options) = item["options"].as_array() {
                let mut labels = std::collections::HashSet::new();
                for option in options {
                    let label = option["label"].as_str().unwrap_or_default().trim();
                    if label.is_empty() || !labels.insert(label) {
                        return Err("Question options must have distinct nonblank labels".into());
                    }
                }
            }
        }
        let request = json!({"id":id(),"questions":items});
        let (tx, mut rx) = oneshot::channel();
        {
            let mut pending = self.questions.lock().map_err(|e| e.to_string())?;
            let mut session: Session = self.store.get("session", &rt.session)?;
            session.status = "waiting".into();
            self.store.put_batch(vec![
                ("chatQuestion".into(), rt.session.clone(), request),
                ("session".into(), rt.session.clone(), json!(session)),
            ])?;
            pending.insert(rt.session.clone(), tx);
        }
        emit(&rt.sink, &rt.session, "status", json!({"status":"waiting"}));
        self.changed(&rt.session, &rt.sink);
        let result = loop {
            let notified = wake.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            match self.steering_pending(&rt.session) {
                Ok(true) => break Err("Question dismissed because the user steered the run".into()),
                Err(e) => break Err(e),
                Ok(false) => {}
            }
            tokio::select! {
                biased;
                _ = rt.cancel.cancelled() => break Err("Cancelled".into()),
                answer = &mut rx => break answer.map_err(|_| "Question was closed".into()),
                _ = &mut notified => {}
            }
        };
        {
            let mut pending = self.questions.lock().map_err(|e| e.to_string())?;
            pending.remove(&rt.session);
            self.store.delete("chatQuestion", &rt.session)?;
        }
        self.store.status(&rt.session, "running")?;
        self.changed(&rt.session, &rt.sink);
        emit(&rt.sink, &rt.session, "status", json!({"status":"running"}));
        result
    }
}
