use super::*;

const THREAD_ID: &str = "00000000-0000-4000-8000-000000000099";
const TIME: &str = "2026-12-09T12:00:00Z";

fn fixture(source: &str, records: Vec<Value>) -> Parsed {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join(format!("{source}-regression.jsonl"));
    let mut jsonl = String::new();
    for record in records {
        jsonl.push_str(&serde_json::to_string(&record).unwrap());
        jsonl.push('\n');
    }
    std::fs::write(&path, jsonl).unwrap();
    // macOS temporary directories may themselves be reached through /var.
    // Give the parser the physical path required by its non-link source policy.
    let path = path.canonicalize().unwrap();
    parse(&path, source).unwrap().0
}

fn transcript(parsed: &Parsed) -> Vec<(&str, &str)> {
    parsed
        .messages
        .iter()
        .map(|message| (message.role.as_str(), message.content.as_str()))
        .collect()
}

fn codex_meta(source: Value) -> Value {
    json!({
        "timestamp": TIME,
        "type": "session_meta",
        "payload": {
            "id": THREAD_ID,
            "source": source,
            "history_mode": "paginated"
        }
    })
}

fn codex_event(payload: Value) -> Value {
    json!({"timestamp": TIME, "type": "event_msg", "payload": payload})
}

fn codex_item(turn: &str, id: &str, role: &str, text: &str) -> Value {
    let (kind, content_kind) = match role {
        "user" => ("UserMessage", "text"),
        "assistant" => ("AgentMessage", "Text"),
        _ => panic!("Unsupported fixture role"),
    };
    codex_event(json!({
        "type": "item_completed",
        "thread_id": THREAD_ID,
        "turn_id": turn,
        "completed_at_ms": 1796817600000u64,
        "item": {
            "type": kind,
            "id": id,
            "content": [{"type": content_kind, "text": text}]
        }
    }))
}

fn codex_response(role: &str, text: &str) -> Value {
    json!({
        "timestamp": TIME,
        "type": "response_item",
        "payload": {
            "type": "message",
            "role": role,
            "content": [{"type": "input_text", "text": text}]
        }
    })
}

fn uuid(number: u64) -> String {
    format!("00000000-0000-4000-8000-{number:012}")
}

fn claude_record(kind: &str, id: u64, parent: Option<u64>, text: &str) -> Value {
    json!({
        "type": kind,
        "uuid": uuid(id),
        "parentUuid": parent.map(uuid),
        "sessionId": THREAD_ID,
        "timestamp": TIME,
        "message": {
            "id": format!("response-{id}"),
            "role": kind,
            "content": [{"type": "text", "text": text}]
        }
    })
}

fn main_claude_branch() -> Vec<Value> {
    vec![
        claude_record("user", 1, None, "Original question"),
        claude_record("assistant", 2, Some(1), "Original answer"),
        claude_record("user", 3, Some(2), "Current question"),
        claude_record("assistant", 4, Some(3), "Current answer"),
    ]
}

#[test]
fn response_fallback_cannot_split_a_canonical_turn_before_rollback() {
    let parsed = fixture(
        "codex",
        vec![
            codex_meta(json!("vscode")),
            codex_event(json!({"type": "task_started", "turn_id": "keep"})),
            codex_item("keep", "u1", "user", "Keep this question"),
            codex_item("keep", "a1", "assistant", "Keep this answer"),
            codex_event(json!({"type": "task_complete", "turn_id": "keep"})),
            codex_event(json!({"type": "task_started", "turn_id": "undo"})),
            codex_item("undo", "u2", "user", "Undone question"),
            // Model-input records can contain more user-role messages than the
            // visible UI turn. They must not create canonical turn boundaries.
            codex_response("user", "Undone question"),
            codex_response("user", "Additional runtime input"),
            codex_item("undo", "a2", "assistant", "Undone answer"),
            codex_event(json!({"type": "task_complete", "turn_id": "undo"})),
            codex_event(json!({"type": "thread_rolled_back", "num_turns": 1})),
        ],
    );
    assert_eq!(
        transcript(&parsed),
        vec![
            ("user", "Keep this question"),
            ("assistant", "Keep this answer")
        ]
    );
    assert!(!parsed.partial);
}

#[test]
fn late_claude_progress_does_not_select_an_older_conversation_leaf() {
    let mut records = main_claude_branch();
    records.push(claude_record("progress", 5, Some(2), "Late tool progress"));
    let parsed = fixture("claude", records);
    assert_eq!(
        transcript(&parsed),
        vec![
            ("user", "Original question"),
            ("assistant", "Original answer"),
            ("user", "Current question"),
            ("assistant", "Current answer")
        ]
    );
    assert!(!parsed.partial);
}

#[test]
fn late_claude_sidechain_does_not_promote_its_old_main_ancestor() {
    let mut records = main_claude_branch();
    let mut worker = claude_record("assistant", 5, Some(2), "Private worker answer");
    worker["isSidechain"] = json!(true);
    records.push(worker);
    let parsed = fixture("claude", records);
    assert_eq!(
        transcript(&parsed),
        vec![
            ("user", "Original question"),
            ("assistant", "Original answer"),
            ("user", "Current question"),
            ("assistant", "Current answer")
        ]
    );
    assert!(!parsed.partial);
}

#[test]
fn cyclic_claude_history_is_explicitly_incomplete() {
    let parsed = fixture(
        "claude",
        vec![
            claude_record("user", 1, Some(2), "Cycle question"),
            claude_record("assistant", 2, Some(1), "Cycle answer"),
        ],
    );
    assert!(parsed.messages.is_empty());
    assert!(parsed.partial, "A cycle must disable complete imports");
    assert!(
        !parsed.warnings.is_empty(),
        "A cycle must not silently look like an empty chat"
    );
}

#[test]
fn internal_codex_sources_are_not_user_chat_candidates() {
    for source in [
        json!({"internal": "memory_consolidation"}),
        json!({"internal": "guardian"}),
        json!({"subagent": "review"}),
    ] {
        let parsed = fixture(
            "codex",
            vec![
                codex_meta(source.clone()),
                codex_item("internal", "u1", "user", "Internal worker input"),
                codex_item("internal", "a1", "assistant", "Internal worker output"),
            ],
        );
        assert!(parsed.hidden, "Internal source was exposed: {source}");
    }
}

#[test]
fn restricted_codex_updates_remove_raw_text_without_reviving_fallbacks() {
    for display in [
        json!({"mode": "hide", "version": 1, "replacement": {"kind": "wellbeingPromptHelpline"}}),
        json!({"mode": "block", "version": 1, "reason": {"kind": "protection", "protectionType": "fixture"}}),
        json!({"mode": "show", "version": 99}),
    ] {
        for keep_visible in [false, true] {
            let mut restricted =
                codex_item("turn", "restricted", "assistant", "Restricted raw answer");
            restricted["payload"]["item"]["moderation"] =
                json!({"moderated": true, "display": display});
            let mut records = vec![
                codex_meta(json!("vscode")),
                codex_response("assistant", "Restricted raw answer"),
                codex_item("turn", "restricted", "assistant", "Restricted raw answer"),
            ];
            if keep_visible {
                records.push(codex_item("turn", "allowed", "assistant", "Visible answer"));
            }
            records.push(restricted);
            // Canonical output remains authoritative even if all its text was
            // subsequently hidden, and even if raw response records follow it.
            records.push(codex_response("assistant", "Restricted raw answer"));
            let parsed = fixture("codex", records);
            let expected = if keep_visible {
                vec![("assistant", "Visible answer")]
            } else {
                vec![]
            };
            assert_eq!(transcript(&parsed), expected);
            assert!(!parsed.warnings.is_empty());
        }
    }
}
