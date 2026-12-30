use super::*;
use crate::providers::Completion;
use tokio::sync::{mpsc, oneshot};
type Request = (Vec<Message>, Vec<ToolSchema>, oneshot::Sender<Completion>);
struct Fixture(mpsc::UnboundedSender<Request>);
#[async_trait::async_trait]
impl ModelProvider for Fixture {
    async fn complete(
        &self,
        m: &[Message],
        t: &[ToolSchema],
        _: Delta,
        _: CancellationToken,
    ) -> Result<Completion> {
        let (tx, rx) = oneshot::channel();
        self.0
            .send((m.to_vec(), t.to_vec(), tx))
            .map_err(|_| "Fixture closed")?;
        rx.await.map_err(|_| "Request interrupted".into())
    }
}
fn setup() -> (
    tempfile::TempDir,
    Arc<Engine>,
    mpsc::UnboundedReceiver<Request>,
) {
    let d = tempfile::tempdir().unwrap();
    let store = Arc::new(Store::open(&d.path().join("db")).unwrap());
    let (tx, rx) = mpsc::unbounded_channel();
    let mut e = Engine::new(store.clone());
    e.test_provider = Some(Arc::new(Fixture(tx)));
    let project = Project {
        id: "p".into(),
        name: "Fixture".into(),
        path: d.path().to_str().unwrap().into(),
        created_at: 1,
    };
    let provider = ProviderConfig {
        id: "test".into(),
        name: "Local".into(),
        kind: "deepseek".into(),
        model: "fixture-model".into(),
        endpoint: "http://localhost".into(),
        capabilities: Capabilities::default(),
        input_price: None,
        output_price: None,
    };
    let session = Session {
        reasoning_effort: None,
        id: "s".into(),
        project_id: "p".into(),
        provider_id: "test".into(),
        model: provider.model.clone(),
        title: "Chat".into(),
        created_at: 1,
        status: "idle".into(),
        execution_target: None,
        enabled_skills: vec![],
    };
    store.put("project", "p", &project).unwrap();
    store.put("provider", "test", &provider).unwrap();
    store.put("session", "s", &session).unwrap();
    store.put("setting", "permissionMode", &"bypass").unwrap();
    (d, Arc::new(e), rx)
}
async fn request(rx: &mut mpsc::UnboundedReceiver<Request>) -> Request {
    tokio::time::timeout(std::time::Duration::from_secs(5), rx.recv())
        .await
        .unwrap()
        .unwrap()
}
fn answer(text: &str) -> Completion {
    Completion {
        content: text.into(),
        ..Default::default()
    }
}
async fn idle(e: &Engine) {
    tokio::time::timeout(std::time::Duration::from_secs(5), async {
        while e.is_active("s") {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
}
#[tokio::test]
async fn steer_interrupts_inflight_completion_then_queue_drains_in_order() {
    let (_d, e, mut rx) = setup();
    let sink: EventSink = Arc::new(|_| {});
    e.start("s".into(), "first".into(), sink.clone()).unwrap();
    let (_, _, old) = request(&mut rx).await;
    for text in ["next", "steer now", "last"] {
        e.start("s".into(), text.into(), sink.clone()).unwrap();
    }
    let q = e.chat_controls("s").unwrap();
    e.queue_action("s", q["queue"][1]["id"].as_str().unwrap(), "steer", sink)
        .unwrap();
    let (m, _, reply) = request(&mut rx).await;
    assert!(old.is_closed());
    assert_eq!(m.last().unwrap().content, "steer now");
    reply.send(answer("steered")).unwrap();
    for text in ["next", "last"] {
        let (m, _, r) = request(&mut rx).await;
        assert_eq!(m.last().unwrap().content, text);
        r.send(answer("done")).unwrap();
    }
    idle(&e).await;
    assert_eq!(e.chat_controls("s").unwrap()["queue"], json!([]));
    let messages = e.store.messages("s").unwrap();
    assert_eq!(messages.iter().filter(|m| m.role == "assistant").count(), 3);
    assert_eq!(
        messages.last().unwrap().author.as_ref().unwrap().model,
        "fixture-model"
    );
}
#[tokio::test]
async fn goal_continues_and_parallel_reviewers_get_only_their_assignment() {
    let (_d, e, mut rx) = setup();
    let sink: EventSink = Arc::new(|_| {});
    e.goal_action("s", "set", "Review two documents", sink)
        .unwrap();
    let (_, _, r) = request(&mut rx).await;
    r.send(answer("An intermediate update")).unwrap();
    let (m, _, r) = request(&mut rx).await;
    assert!(m[0].content.contains("Review two documents"));
    let call = ToolCall {
        id: "review".into(),
        name: "consult_subagents".into(),
        arguments: json!({"tasks":[{"task":"A","context":"first document"},{"task":"B","context":"second document"}]}),
        provider_data: None,
    };
    r.send(Completion {
        calls: vec![call],
        ..Default::default()
    })
    .unwrap();
    let (a, t, ra) = request(&mut rx).await;
    let (b, u, rb) = request(&mut rx).await;
    assert!(t.is_empty() && u.is_empty());
    assert_eq!(a.len(), 2);
    assert_eq!(b.len(), 2);
    assert_ne!(a[1].content, b[1].content);
    ra.send(answer("A finding")).unwrap();
    rb.send(answer("B finding")).unwrap();
    let (m, _, r) = request(&mut rx).await;
    assert!(m.last().unwrap().content.contains("B finding"));
    r.send(Completion {
        calls: vec![ToolCall {
            id: "goal".into(),
            name: "report_goal".into(),
            arguments: json!({"status":"completed","evidence":"Both documents reviewed"}),
            provider_data: None,
        }],
        ..Default::default()
    })
    .unwrap();
    let (_, _, r) = request(&mut rx).await;
    r.send(answer("Finished")).unwrap();
    idle(&e).await;
    assert_eq!(e.chat_controls("s").unwrap()["goal"]["status"], "completed");
}

#[tokio::test]
async fn provider_state_survives_a_branch_without_entering_chat_payloads() {
    let (_d, e, mut rx) = setup();
    let sink: EventSink = Arc::new(|_| {});
    e.start("s".into(), "Question".into(), sink.clone())
        .unwrap();
    let (_, _, r) = request(&mut rx).await;
    r.send(Completion {
        continuation: Some("fixture-opaque-state".into()),
        ..answer("Answer")
    })
    .unwrap();
    idle(&e).await;
    let last = e.store.messages("s").unwrap().pop().unwrap();
    let fork = crate::history::action(&e, "s", &last.id, "branch", "", false).unwrap();
    let sid = fork["id"].as_str().unwrap();
    assert!(!e
        .store
        .dispatch_messages(sid)
        .unwrap()
        .iter()
        .any(|v| v.to_string().contains("fixture-opaque-state")));
    e.start(sid.into(), "Follow up".into(), sink).unwrap();
    let (m, _, r) = request(&mut rx).await;
    assert!(m
        .iter()
        .any(|m| m.continuation.as_deref() == Some("fixture-opaque-state")));
    r.send(answer("Done")).unwrap();
    tokio::time::timeout(std::time::Duration::from_secs(5), async {
        while e.is_active(sid) {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
}

fn compaction_history(e: &Engine) -> Vec<Message> {
    let mut history = Vec::new();
    for i in 0..8 {
        let m = Message::new(
            "s",
            if i % 2 == 0 { "user" } else { "assistant" },
            format!(
                "Task {i}: {}",
                "verified source and file evidence ".repeat(220)
            ),
        );
        e.store.put("message", &m.id, &m).unwrap();
        history.push(m);
    }
    history
}
#[tokio::test]
async fn manual_compaction_preserves_transcript_and_applies_checkpoint_to_next_run() {
    let (_dir, e, mut rx) = setup();
    let original = compaction_history(&e);
    let engine = e.clone();
    let task = tokio::spawn(async move { engine.compact("s", Arc::new(|_| {})).await });
    let (input, tools, reply) = request(&mut rx).await;
    assert!(tools.is_empty());
    assert!(input[0].content.contains("continuation checkpoint"));
    reply
        .send(answer(
            "Objective: fix src/model.rs. Tests passed. Next: inspect the remaining issue.",
        ))
        .unwrap();
    let result = task.await.unwrap().unwrap();
    assert_eq!(result["compacted"], true);
    assert!(result["afterTokens"].as_u64().unwrap() < result["beforeTokens"].as_u64().unwrap());
    assert_eq!(e.store.messages("s").unwrap().len(), original.len());
    assert_eq!(
        e.store.get::<Session>("session", "s").unwrap().status,
        "idle"
    );
    e.start(
        "s".into(),
        "Continue with the remaining issue".into(),
        Arc::new(|_| {}),
    )
    .unwrap();
    let (context, _, reply) = request(&mut rx).await;
    assert!(context
        .iter()
        .any(|m| m.content.contains("Objective: fix src/model.rs")));
    assert!(context
        .last()
        .unwrap()
        .content
        .contains("Continue with the remaining issue"));
    reply.send(answer("Done.")).unwrap();
    idle(&e).await;
}
#[tokio::test]
async fn compaction_retries_reasoning_only_output_without_replaying_private_state() {
    let (_dir, e, mut rx) = setup();
    compaction_history(&e);
    let engine = e.clone();
    let task = tokio::spawn(async move { engine.compact("s", Arc::new(|_| {})).await });
    let (first, _, reply) = request(&mut rx).await;
    reply
        .send(Completion {
            continuation: Some("private reasoning".into()),
            ..answer("  ")
        })
        .unwrap();
    let (retry, tools, reply) = request(&mut rx).await;
    assert!(tools.is_empty());
    assert_ne!(retry[0].content, first[0].content);
    assert_eq!(retry[1].content, first[1].content);
    assert!(retry.iter().all(|m| m.continuation.is_none()));
    reply
        .send(answer("Tests passed. Review src/model.rs."))
        .unwrap();
    assert_eq!(task.await.unwrap().unwrap()["compacted"], true);
    let saved = e.store.get::<Value>("compaction", "s").unwrap();
    assert_eq!(saved["summary"], "Tests passed. Review src/model.rs.");
}

#[tokio::test]
async fn automatic_compaction_survives_repeated_unusable_summaries() {
    let (_dir, e, mut rx) = setup();
    let original = compaction_history(&e);
    let mut config: ProviderConfig = e.store.get("provider", "test").unwrap();
    config.capabilities.context_window = 24000;
    config.capabilities.max_output = 1024;
    e.store.put("provider", "test", &config).unwrap();
    let task = "Continue debugging src/model.rs without changing the API.";
    e.start("s".into(), task.into(), Arc::new(|_| {})).unwrap();
    for invalid in [answer(""), ask_fixture()] {
        let (_, tools, reply) = request(&mut rx).await;
        assert!(tools.is_empty());
        reply.send(invalid).unwrap();
    }
    let (context, tools, reply) = request(&mut rx).await;
    assert!(!tools.is_empty());
    assert_eq!(context.last().unwrap().content, task);
    assert!(context[1].content.contains("Task 0"));
    assert!(context.iter().all(|m| m.tool_calls.is_empty()));
    assert!(
        context_bytes(&context).unwrap().div_ceil(3) + schema_tokens(&tools).unwrap()
            <= config.capabilities.context_window - config.capabilities.max_output - 1500
    );
    reply.send(answer("Done.")).unwrap();
    idle(&e).await;
    assert_eq!(
        e.store.get::<Session>("session", "s").unwrap().status,
        "completed"
    );
    for m in original {
        assert_eq!(
            e.store.get::<Message>("message", &m.id).unwrap().content,
            m.content
        );
    }
}

#[tokio::test]
async fn cancelling_compaction_keeps_messages_and_goal_unchanged() {
    let (_dir, e, mut rx) = setup();
    let original = compaction_history(&e);
    e.store
        .put("goal", "s", &json!({"text":"finish","status":"active"}))
        .unwrap();
    let engine = e.clone();
    let task = tokio::spawn(async move { engine.compact("s", Arc::new(|_| {})).await });
    let (_, _, reply) = request(&mut rx).await;
    e.cancel("s").unwrap();
    assert!(task.await.unwrap().unwrap_err().contains("Cancelled"));
    assert!(reply.is_closed());
    assert!(e
        .store
        .optional::<Value>("compaction", "s")
        .unwrap()
        .is_none());
    assert_eq!(e.store.messages("s").unwrap().len(), original.len());
    assert_eq!(
        e.store.get::<Value>("goal", "s").unwrap()["status"],
        "active"
    );
    assert!(!e.is_active("s"));
}
#[tokio::test]
async fn automatic_compaction_summarizes_before_requesting_the_next_answer() {
    let (_dir, e, mut rx) = setup();
    compaction_history(&e);
    let mut config: ProviderConfig = e.store.get("provider", "test").unwrap();
    config.capabilities.context_window = 24000;
    config.capabilities.max_output = 1024;
    e.store.put("provider", "test", &config).unwrap();
    e.start("s".into(), "Continue".into(), Arc::new(|_| {}))
        .unwrap();
    let (input, tools, reply) = request(&mut rx).await;
    assert!(tools.is_empty());
    assert!(input[0].content.contains("checkpoint"));
    reply
        .send(answer(
            "Earlier tasks and results retained; continue the current user request.",
        ))
        .unwrap();
    let (context, tools, reply) = request(&mut rx).await;
    assert!(!tools.is_empty());
    assert!(context
        .iter()
        .any(|m| m.content.contains("Earlier tasks and results retained")));
    reply.send(answer("Done.")).unwrap();
    idle(&e).await;
    assert_eq!(e.store.messages("s").unwrap().len(), 10);
}

#[tokio::test]
async fn steering_releases_approval_and_skips_remaining_unstarted_tools() {
    let (dir, e, mut rx) = setup();
    e.store.put("setting", "permissionMode", &"ask").unwrap();
    let sink: EventSink = Arc::new(|_| {});
    e.start("s".into(), "Make changes".into(), sink.clone())
        .unwrap();
    let (_, _, reply) = request(&mut rx).await;
    reply
        .send(Completion {
            calls: ["one.txt", "two.txt"]
                .iter()
                .map(|path| ToolCall {
                    id: path.to_string(),
                    name: "write_file".into(),
                    arguments: json!({"path":path,"content":"should not be written","expectedHash":"missing"}),
                    provider_data: None,
                })
                .collect(),
            ..Default::default()
        })
        .unwrap();
    tokio::time::timeout(std::time::Duration::from_secs(5), async {
        while e.approvals.list().unwrap().is_empty() {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
    e.start("s".into(), "Do not write those files".into(), sink.clone())
        .unwrap();
    let before = e.chat_controls("s").unwrap();
    let id = before["queue"][0]["id"].as_str().unwrap();
    let steered = e.queue_action("s", id, "steer", sink.clone()).unwrap();
    let (context, _, reply) = request(&mut rx).await;
    assert_eq!(context.last().unwrap().content, "Do not write those files");
    assert_eq!(context.iter().filter(|m| m.role == "tool").count(), 2);
    assert!(e.approvals.list().unwrap().is_empty());
    assert!(!dir.path().join("one.txt").exists());
    assert!(!dir.path().join("two.txt").exists());
    let consumed = e.chat_controls("s").unwrap();
    assert!(consumed["revision"].as_u64().unwrap() > steered["revision"].as_u64().unwrap());
    assert!(steered["revision"].as_u64().unwrap() > before["revision"].as_u64().unwrap());
    assert_eq!(
        e.queue_action("s", id, "remove", sink.clone()).unwrap(),
        consumed
    );
    assert_eq!(e.queue_action("s", id, "steer", sink).unwrap(), consumed);
    reply.send(answer("Understood")).unwrap();
    idle(&e).await;
}

#[tokio::test]
async fn custom_and_repository_instructions_reach_the_model_on_existing_chats() {
    let (dir, e, mut rx) = setup();
    e.store
        .put(
            "setting",
            "customInstructions",
            &"Global preference fixture",
        )
        .unwrap();
    e.store
        .put("instructions", "p", &"Explicit project fixture")
        .unwrap();
    std::fs::write(dir.path().join("AGENTS.md"), "Repository guidance fixture").unwrap();
    let sink: EventSink = Arc::new(|_| {});
    e.start("s".into(), "Inspect the project".into(), sink)
        .unwrap();
    let (messages, _, reply) = request(&mut rx).await;
    for text in [
        "Global preference fixture",
        "Explicit project fixture",
        "Repository guidance fixture",
    ] {
        assert!(messages[0].content.contains(text));
    }
    reply.send(answer("Done")).unwrap();
    idle(&e).await;
}

#[tokio::test]
async fn escaped_tool_history_compacts_instead_of_failing_the_final_budget_check() {
    let (_dir, e, mut rx) = setup();
    let user = Message::new(
        "s",
        "user",
        "Inspect the log and keep the unresolved issue.".into(),
    );
    let mut assistant = Message::new("s", "assistant", String::new());
    assistant.tool_calls.push(ToolCall {
        id: "read-log".into(),
        name: "read_file".into(),
        arguments: json!({"path":"log.txt"}),
        provider_data: None,
    });
    let mut tool = Message::new(
        "s",
        "tool",
        json!({"output":"\\\n".repeat(18000)}).to_string(),
    );
    tool.tool_call_id = Some("read-log".into());
    let originals = vec![user, assistant, tool];
    for m in &originals {
        e.store.put("message", &m.id, m).unwrap();
    }
    // This is the gap that previously skipped compaction: raw text looks small
    // while the serialized request is larger than the available input budget.
    let raw: usize = originals
        .iter()
        .map(|m| m.content.len() + serde_json::to_string(&m.tool_calls).unwrap().len())
        .sum();
    assert!(raw < 100000);
    assert!(context_bytes(&originals).unwrap() > 120000);
    let mut config: ProviderConfig = e.store.get("provider", "test").unwrap();
    config.capabilities.context_window = 64000;
    config.capabilities.max_output = 24000;
    e.store.put("provider", "test", &config).unwrap();
    e.start(
        "s".into(),
        "Continue debugging; preserve my files.".into(),
        Arc::new(|_| {}),
    )
    .unwrap();
    let (summary_input, tools, reply) = request(&mut rx).await;
    assert!(tools.is_empty());
    assert!(summary_input[0].content.contains("checkpoint"));
    reply.send(answer("Log inspected. The issue remains unresolved; inspect current files before changing anything.")).unwrap();
    let mut completed = false;
    for _ in 0..8 {
        let (context, tools, reply) = request(&mut rx).await;
        if tools.is_empty() {
            assert!(context_bytes(&context).unwrap() <= (64000 - 2000) * 3);
            reply.send(answer("Log inspected. The issue remains unresolved; inspect current files before changing anything.")).unwrap();
        } else {
            assert!(context
                .iter()
                .any(|m| m.content == "Continue debugging; preserve my files."));
            assert!(context
                .iter()
                .any(|m| m.content.contains("issue remains unresolved")));
            reply.send(answer("Ready to continue.")).unwrap();
            completed = true;
            break;
        }
    }
    assert!(
        completed,
        "Summary chunks must converge to a normal agent request"
    );
    idle(&e).await;
    assert_eq!(
        e.store.get::<Session>("session", "s").unwrap().status,
        "completed"
    );
    for original in originals {
        assert_eq!(
            e.store
                .get::<Message>("message", &original.id)
                .unwrap()
                .content,
            original.content
        );
    }
}

#[tokio::test]
async fn compaction_retries_an_oversized_checkpoint_without_dropping_the_latest_task() {
    let (_dir, e, mut rx) = setup();
    let history = compaction_history(&e);
    let mut config: ProviderConfig = e.store.get("provider", "test").unwrap();
    config.capabilities.context_window = 24000;
    config.capabilities.max_output = 12000;
    e.store.put("provider", "test", &config).unwrap();
    e.start(
        "s".into(),
        "Keep the current task verbatim.".into(),
        Arc::new(|_| {}),
    )
    .unwrap();
    let (_, tools, reply) = request(&mut rx).await;
    assert!(tools.is_empty());
    reply
        .send(answer(&"oversized notes ".repeat(2500)))
        .unwrap();
    let (_, tools, reply) = request(&mut rx).await;
    assert!(tools.is_empty());
    reply
        .send(answer(
            "Earlier tasks retained; continue the latest request.",
        ))
        .unwrap();
    let (context, tools, reply) = request(&mut rx).await;
    assert!(!tools.is_empty());
    assert!(context
        .iter()
        .any(|m| m.content == "Keep the current task verbatim."));
    reply.send(answer("Done.")).unwrap();
    idle(&e).await;
    assert_eq!(
        e.store.get::<Session>("session", "s").unwrap().status,
        "completed"
    );
    for original in history {
        assert_eq!(
            e.store
                .get::<Message>("message", &original.id)
                .unwrap()
                .content,
            original.content
        );
    }
}

fn ask_fixture() -> Completion {
    Completion {
        calls: vec![ToolCall {
            id: "ask".into(),
            name: "request_user_input".into(),
            arguments: json!({"questions":[{"prompt":"Which fixture should be used?","options":[{"label":"First"},{"label":"Second"}]},{"prompt":"Any constraints?"}]}),
            provider_data: None,
        }],
        ..Default::default()
    }
}

async fn wait_for_question(engine: &Engine) -> Value {
    tokio::time::timeout(std::time::Duration::from_secs(5), async {
        loop {
            let controls = engine.chat_controls("s").unwrap();
            if !controls["question"].is_null() {
                return controls;
            }
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn question_waits_for_valid_answers_and_resumes_the_same_run() {
    let (_dir, engine, mut requests) = setup();
    engine
        .start("s".into(), "Review the fixture".into(), Arc::new(|_| {}))
        .unwrap();
    let (_, tools, response) = request(&mut requests).await;
    assert!(tools
        .iter()
        .any(|schema| schema.name == "request_user_input"));
    response.send(ask_fixture()).unwrap();
    let before = wait_for_question(&engine).await;
    let id = before["question"]["id"].as_str().unwrap();
    assert!(requests.try_recv().is_err());
    assert!(engine
        .answer_question("other-chat", id, &json!(["First", "none"]))
        .is_err());
    assert!(engine.answer_question("s", id, &json!(["First"])).is_err());
    engine
        .answer_question("s", id, &json!(["Second", "Keep the sample untouched"]))
        .unwrap();
    let (messages, _, response) = request(&mut requests).await;
    let answer = messages.last().unwrap();
    assert_eq!(answer.tool_call_id.as_deref(), Some("ask"));
    assert!(answer.content.contains("Keep the sample untouched"));
    assert!(answer.content.contains("Second"));
    let after = engine.chat_controls("s").unwrap();
    assert!(after["question"].is_null());
    assert!(after["revision"].as_u64() > before["revision"].as_u64());
    assert!(engine.answer_question("s", id, &Value::Null).is_err());
    response
        .send(Completion {
            content: "Reviewed the second fixture.".into(),
            ..Default::default()
        })
        .unwrap();
    idle(&engine).await;
}

#[tokio::test]
async fn steering_past_a_question_clears_it_and_supplies_the_new_prompt() {
    let (_dir, engine, mut requests) = setup();
    let sink: EventSink = Arc::new(|_| {});
    engine
        .start("s".into(), "Review the fixture".into(), sink.clone())
        .unwrap();
    request(&mut requests).await.2.send(ask_fixture()).unwrap();
    wait_for_question(&engine).await;
    engine
        .start("s".into(), "Use the first fixture".into(), sink.clone())
        .unwrap();
    let controls = engine.chat_controls("s").unwrap();
    engine
        .queue_action(
            "s",
            controls["queue"][0]["id"].as_str().unwrap(),
            "steer",
            sink,
        )
        .unwrap();
    let (context, _, response) = request(&mut requests).await;
    assert_eq!(context.last().unwrap().content, "Use the first fixture");
    assert!(engine.chat_controls("s").unwrap()["question"].is_null());
    response.send(answer("Reviewed")).unwrap();
    idle(&engine).await;
}

#[tokio::test]
async fn queued_persistence_asks_for_review_before_completing() {
    let (_dir, engine, mut requests) = setup();
    let sink: EventSink = Arc::new(|_| {});
    engine
        .start("s".into(), "First request".into(), sink.clone())
        .unwrap();
    let first = request(&mut requests).await.2;
    engine
        .start_prompt(
            "s".into(),
            "Check the remaining fixtures".into(),
            sink,
            true,
        )
        .unwrap();
    assert!(engine.chat_controls("s").unwrap()["goal"].is_null());
    first.send(answer("First finished")).unwrap();
    let (messages, _, reply) = request(&mut requests).await;
    assert!(messages[0].content.contains("Persistence is enabled"));
    assert_eq!(
        messages.last().unwrap().content,
        "Check the remaining fixtures"
    );
    let report = |id: &str| Completion {
        calls: vec![ToolCall {
            id: id.into(),
            name: "report_goal".into(),
            arguments: json!({"status":"completed","evidence":"Verified all fixtures"}),
            provider_data: None,
        }],
        ..Default::default()
    };
    reply.send(report("first-report")).unwrap();
    let (messages, _, reply) = request(&mut requests).await;
    assert!(messages
        .last()
        .unwrap()
        .content
        .contains("Review the result"));
    assert_eq!(
        engine.chat_controls("s").unwrap()["goal"]["status"],
        "active"
    );
    reply.send(report("final-report")).unwrap();
    request(&mut requests)
        .await
        .2
        .send(answer("Review complete"))
        .unwrap();
    idle(&engine).await;
    assert_eq!(
        engine.chat_controls("s").unwrap()["goal"]["status"],
        "completed"
    );
}

#[tokio::test]
async fn denied_web_search_returns_to_the_same_turn_without_sending_the_query() {
    let (_dir, engine, mut requests) = setup();
    engine
        .store
        .put("setting", "permissionMode", &"ask")
        .unwrap();
    let (tx, mut rx) = mpsc::unbounded_channel();
    let sink: EventSink = Arc::new(move |event| {
        if event.kind == "approval" {
            tx.send(event.data).unwrap();
        }
    });
    engine
        .start("s".into(), "Look up Tokio".into(), sink)
        .unwrap();
    let (messages, tools, response) = request(&mut requests).await;
    assert!(tools.iter().any(|schema| schema.name == "web_search"));
    assert!(messages[0].content.contains("web_search"));
    response
        .send(Completion {
            calls: vec![ToolCall {
                id: "search".into(),
                name: "web_search".into(),
                arguments: json!({"query":"tokio tutorial"}),
                provider_data: None,
            }],
            ..Default::default()
        })
        .unwrap();
    let approval = tokio::time::timeout(std::time::Duration::from_secs(5), rx.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(approval["arguments"], json!({"query":"tokio tutorial"}));
    engine
        .approvals
        .resolve(approval["id"].as_str().unwrap(), false)
        .unwrap();
    let (messages, _, response) = request(&mut requests).await;
    let result = messages.last().unwrap();
    assert_eq!(result.tool_call_id.as_deref(), Some("search"));
    assert!(result.content.contains("not approved"));
    response.send(answer("Search declined.")).unwrap();
    idle(&engine).await;
}
