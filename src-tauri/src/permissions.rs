use crate::types::*;
use serde_json::{json, Value};
use std::{collections::HashMap, sync::Mutex};
use tokio::sync::oneshot;
use tokio_util::sync::CancellationToken;
#[derive(Default)]
pub struct Approvals {
    pending: Mutex<HashMap<String, (Value, oneshot::Sender<bool>)>>,
}
impl Approvals {
    pub async fn request(
        &self,
        session: &str,
        tool: &str,
        args: &Value,
        sink: &EventSink,
        cancel: &CancellationToken,
    ) -> Result<()> {
        let request_id = id();
        let (tx, rx) = oneshot::channel();
        self.pending.lock().map_err(|e| e.to_string())?.insert(
            request_id.clone(),
            (
                json!({"id":request_id,"sessionId":session,"tool":tool,"arguments":args}),
                tx,
            ),
        );
        emit(
            sink,
            session,
            "approval",
            json!({"id":request_id,"tool":tool,"arguments":args}),
        );
        let decision = tokio::select! {_=cancel.cancelled()=>false,r=rx=>r.unwrap_or(false),_=tokio::time::sleep(std::time::Duration::from_secs(600))=>false};
        self.pending
            .lock()
            .map_err(|e| e.to_string())?
            .remove(&request_id);
        emit(
            sink,
            session,
            "approvalResolved",
            json!({"id":request_id,"approved":decision}),
        );
        if decision {
            Ok(())
        } else {
            Err("Operation not approved or approval expired".into())
        }
    }
    pub fn resolve(&self, id: &str, approved: bool) -> Result<()> {
        let (_, tx) = self
            .pending
            .lock()
            .map_err(|e| e.to_string())?
            .remove(id)
            .ok_or("Approval is no longer pending")?;
        tx.send(approved)
            .map_err(|_| "Agent is no longer waiting".into())
    }
    pub fn list(&self) -> Result<Vec<Value>> {
        Ok(self
            .pending
            .lock()
            .map_err(|e| e.to_string())?
            .values()
            .map(|(v, _)| v.clone())
            .collect())
    }
}
pub fn needs_approval(tool: &str, mode: &str) -> bool {
    if mode == "bypass" {
        return false;
    }
    match tool {
        "repository_map" | "code_symbols" | "report_goal" | "request_user_input"
        | "update_plan"
        | "list_directory"
        | "read_file"
        | "search_files"
        | "search_contents"
        | "file_metadata"
        | "git_status"
        | "git_history"
        | "inspect_binary"
        | "read_binary_hex"
        | "extract_binary_strings" => false,
        "write_file" | "rename_file" => mode != "trusted",
        _ => true,
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sensitive_operations_always_ask() {
        for mode in ["ask", "automatic", "trusted"] {
            assert!(needs_approval("execute_command", mode));
            assert!(needs_approval("delete_file", mode));
            assert!(needs_approval("mcp__server__tool", mode));
        }
        assert!(!needs_approval("read_file", "ask"));
        assert!(needs_approval("write_file", "ask"));
        assert!(!needs_approval("write_file", "trusted"));
    }
    #[test]
    fn bypass_does_not_prompt_for_registered_operations() {
        for tool in [
            "write_file",
            "delete_file",
            "execute_command",
            "mcp__server__tool",
            "vm_execute",
            "vm_stop",
        ] {
            assert!(!needs_approval(tool, "bypass"));
            assert!(needs_approval(tool, "ask"));
        }
    }
    #[tokio::test]
    async fn cancellation_removes_approval() {
        let a = std::sync::Arc::new(Approvals::default());
        let c = CancellationToken::new();
        let c2 = c.clone();
        let a2 = a.clone();
        let sink: EventSink = std::sync::Arc::new(|_| {});
        let handle =
            tokio::spawn(
                async move { a2.request("s", "write_file", &json!({}), &sink, &c2).await },
            );
        tokio::task::yield_now().await;
        c.cancel();
        assert!(handle.await.unwrap().is_err());
        assert!(a.pending.lock().unwrap().is_empty());
    }
}
