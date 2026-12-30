import {
  attachmentPrompt,
  droppedFiles,
  fileBase64,
  type Attachment,
} from "../lib/attachments";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { open } from "@tauri-apps/plugin-dialog";
import { ToolLabel } from "./McpBrand";
import { ChatTranscript } from "./ChatTranscript";
import { QuestionCard } from "./QuestionCard";
import { DictationButton } from "./Dictation";
import { QueuedPrompts } from "./QueuedPrompts";
import { commands, ControlsPanel } from "./ChatCommands";
import { remote } from "../lib/dispatch";
import { ContextMeter, contextUsage } from "./ContextMeter";
import { EffortPicker } from "./EffortPicker";
import { Choice } from "./Choice";
import { ProviderIcon } from "./ProviderIcon";
import { SkillPicker } from "./SkillPicker";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  ArrowUp,
  Shrink,
  Paperclip,
  Square,
  FolderOpen,
  ChevronDown,
  ShieldCheck,
  Check,
  CircleAlert,
  Code2,
  Bug,
  Bot,
  Command,
  FileText,
  X,
  CheckCheck,
  LoaderCircle,
  TerminalSquare,
  ChevronRight,
  GitCompareArrows,
  MoreHorizontal,
  Repeat2,
} from "../lib/icons";
import type {
  AgentEvent,
  ChatControls,
  Bootstrap,
  Message,
  Project,
  Session,
} from "../lib/types";
import { api, isRunning, native } from "../lib/api";
import { Mark, Badge } from "./ui";
import { TerminalOutput } from "./Terminal";

// Message snapshots are immutable. Appending one message should not parse
// every prior command log again, or retain old chats after navigation.
const parsedResults = new WeakMap<Message, Record<string, unknown>>();
function parsedToolResult(message: Message) {
  let entry = parsedResults.get(message);
  if (!entry) {
    entry = { result: JSON.parse(message.content) };
    parsedResults.set(message, entry);
  }
  return entry;
}

export function Chat({
  data,
  project,
  session,
  messages,
  streaming,
  events,
  draft,
  setDraft,
  send,
  cancel,
  addProject,
  chooseProject,
  executionTarget,
  chooseExecutionTarget,
  providerId,
  chooseProvider,
  reasoningEffort,
  chooseEffort,
  choosePermission,
  enabledSkills,
  chooseSkills,
  refresh,
  settings,
  changes,
  notify,
  notification,
  controls,
  manageMcp,
  newChat,
  queueAction,
  historyChanged,
  compact,
  onAttachmentsChange,
  openContext,
}: {
  openContext: () => void;
  data: Bootstrap;
  project?: Project;
  session?: Session;
  messages: Message[];
  streaming: string;
  events: AgentEvent[];
  draft: string;
  setDraft: Dispatch<SetStateAction<string>>;
  send: (
    prompt: string,
    goal?: string,
    persistent?: boolean,
  ) => Promise<boolean>;
  cancel: () => void;
  addProject: () => void;
  chooseProject: (id: string) => void;
  executionTarget?: string;
  chooseExecutionTarget?: (id: string) => void;
  providerId: string;
  chooseProvider: (id: string) => void;
  reasoningEffort?: string | null;
  chooseEffort: (value: string) => Promise<void>;
  choosePermission: (mode: string) => Promise<void>;
  enabledSkills: string[];
  chooseSkills: (ids: string[]) => Promise<void>;
  refresh: () => Promise<void>;
  settings: () => void;
  changes: () => void;
  notify: (s: string, error?: boolean) => void;
  notification?: ReactNode;
  controls?: ChatControls;
  manageMcp?: () => void;
  newChat?: () => void;
  queueAction?: (item: string, action: "steer" | "remove") => Promise<void>;
  compact?: () => Promise<{
    compacted: boolean;
    reason?: string;
    beforeTokens?: number;
    afterTokens?: number;
  }>;
  historyChanged?: (branch?: Session) => Promise<void>;
  onAttachmentsChange?: (count: number) => void;
}) {
  const [panel, setPanel] = useState("");
  const [persistent, setPersistent] = useState(false);
  const submitLock = useRef(false);
  const [compactBusy, setCompactBusy] = useState(false);
  useEffect(() => setPanel(""), [session?.id]);
  const [suggestionIndex, setSuggestionIndex] = useState(0);
  const [dismissedDraft, setDismissedDraft] = useState<string | null>(null);
  const suggestions =
    draft !== dismissedDraft && /^\/[a-z]*$/.test(draft)
      ? commands.filter(([name]) => name.startsWith(draft.slice(1)))
      : [];
  const conversation = useRef<HTMLDivElement>(null),
    input = useRef<HTMLTextAreaElement>(null),
    files = useRef<HTMLInputElement>(null),
    folders = useRef<HTMLInputElement>(null),
    [dragging, setDragging] = useState(false),
    [attachments, setAttachments] = useState<Attachment[]>([]),
    [attaching, setAttaching] = useState(0),
    [sending, setSending] = useState(false),
    [effortBusy, setEffortBusy] = useState(false),
    [permissionBusy, setPermissionBusy] = useState(false),
    [skillBusy, setSkillBusy] = useState(false),
    [showTerminal, setShowTerminal] = useState(false);
  const provider = data.providers.find(
    (p) => p.config.id === (session?.providerId || providerId),
  );
  const currentAuthor = {
    provider: provider?.config.kind || "",
    model: session?.model || provider?.config.model || "Assistant",
  };
  const active = isRunning(session?.status),
    hasMessages = messages.some(
      (m) => m.role === "user" || m.role === "assistant",
    );
  const lastOperation = active
    ? events
        .filter((e) =>
          [
            "toolStart",
            "toolEnd",
            "iteration",
            "status",
            "compaction",
          ].includes(e.kind),
        )
        .at(-1)
    : undefined;
  const currentTool =
    lastOperation?.kind === "toolStart"
      ? String(lastOperation.data.name || "")
      : "";
  const output = useMemo(() => {
    let tail = "";
    for (let i = events.length - 1; i >= 0 && tail.length < 100000; i--) {
      if (events[i].kind === "terminal")
        tail = String(events[i].data.text || "").slice(-100000) + tail;
    }
    return tail.slice(-100000);
  }, [events]);
  const context = useMemo(
    () =>
      contextUsage(
        messages,
        draft.length +
          attachments.reduce(
            (total, file) => total + attachmentPrompt(file).length,
            0,
          ),
        controls?.compaction,
      ),
    [messages, draft.length, attachments, controls?.compaction],
  );
  const limit = provider?.config.capabilities.contextWindow;
  const followTail = useRef(true);
  const viewport = useRef<HTMLDivElement>(null);
  const [showJump, setShowJump] = useState(false);
  function jumpToLatest() {
    followTail.current = true;
    setShowJump(false);
    if (viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
  }
  useLayoutEffect(() => {
    jumpToLatest();
  }, [session?.id]);
  useLayoutEffect(() => {
    const el = viewport.current;
    const content = conversation.current;
    if (!el || !content) return;
    function resize() {
      if (!el) return;
      if (followTail.current) el.scrollTop = el.scrollHeight;
      else if (el.scrollHeight - el.clientHeight - el.scrollTop <= 2)
        jumpToLatest();
      else setShowJump(true);
    }
    resize();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    observer.observe(content);
    return () => observer.disconnect();
  }, [hasMessages, session?.id]);
  useEffect(() => {
    setAttachments([]);
    setShowTerminal(false);
  }, [session?.id, project?.id]);
  useEffect(() => {
    if (input.current) {
      input.current.style.height = "auto";
      input.current.style.height = `${Math.min(input.current.scrollHeight, 210)}px`;
    }
  }, [draft]);
  useEffect(() => {
    onAttachmentsChange?.(attachments.length + attaching);
  }, [attachments.length, attaching, onAttachmentsChange]);
  useEffect(
    () => () => {
      onAttachmentsChange?.(0);
    },
    [onAttachmentsChange],
  );
  const attachmentEpoch = useRef(0);
  useEffect(() => {
    attachmentEpoch.current++;
    return () => {
      attachmentEpoch.current++;
    };
  }, [session?.id, project?.id]);
  const importPaths = async (paths: string[]) => {
    if (!paths.length) return;
    if (!project) {
      notify("Choose a project before attaching files or folders.", true);
      return;
    }
    const epoch = attachmentEpoch.current;
    setAttaching((count) => count + 1);
    try {
      const result = await api<{
        attachments: Attachment[];
        warnings: string[];
      }>("attachment.import", { projectId: project.id, paths });
      if (epoch !== attachmentEpoch.current) return;
      setAttachments((old) => [
        ...old,
        ...result.attachments.filter(
          (item) => !old.some((a) => a.path === item.path),
        ),
      ]);
      if (result.warnings.length)
        notify(result.warnings.join("\n"), !result.attachments.length);
    } catch (e) {
      notify(String(e), true);
    } finally {
      setAttaching((count) => Math.max(0, count - 1));
    }
  };
  const attach = async (list: { file: File; name: string }[]) => {
    if (!list.length) return;
    const epoch = attachmentEpoch.current;
    onAttachmentsChange?.(attachments.length + attaching + 1);
    setAttaching((count) => count + 1);
    try {
      for (const { file, name } of list) {
        if (epoch !== attachmentEpoch.current) break;
        try {
          let item: Attachment;
          if (native || remote) {
            if (!project)
              throw new Error("Choose a project before attaching files.");
            if (file.size > 32 * 1024 * 1024)
              throw new Error(
                `${name}: browser uploads support 32 MiB per file. Use desktop drag-and-drop for larger files.`,
              );
            item = await api<Attachment>("attachment.upload", {
              projectId: project.id,
              name,
              data: await fileBase64(file),
            });
          } else {
            if (file.size > 128 * 1024)
              throw new Error(
                "Use the desktop app to attach large files without filling the prompt.",
              );
            const text = await file.text();
            if (
              text.includes("\0") ||
              file.type.startsWith("image/") ||
              file.type.includes("pdf")
            )
              throw new Error("Use the desktop app to attach binary files.");
            item = { name, text };
          }
          if (epoch === attachmentEpoch.current)
            setAttachments((old) => [...old, item]);
        } catch (e) {
          notify(String(e), true);
        }
      }
    } finally {
      setAttaching((count) => Math.max(0, count - 1));
    }
  };
  const attachFiles = (list: FileList | null) =>
    attach(
      Array.from(list || []).map((file) => ({
        file,
        name: file.webkitRelativePath || file.name,
      })),
    );
  const drop = async (data: DataTransfer) => {
    // Capture native/browser entries synchronously before the drag event's data is cleared.
    const epoch = attachmentEpoch.current;
    const pending = droppedFiles(data);
    setAttaching((count) => count + 1);
    try {
      const items = await pending;
      if (epoch === attachmentEpoch.current) await attach(items);
    } catch (e) {
      notify(String(e), true);
    } finally {
      setAttaching((count) => Math.max(0, count - 1));
    }
  };
  const desktopDrop = useRef(importPaths);
  desktopDrop.current = importPaths;
  useEffect(() => {
    if (!native || remote) return;
    let disposed = false;
    let cleanup: (() => void) | undefined;
    getCurrentWebviewWindow()
      .onDragDropEvent((event) => {
        if (disposed) return;
        setDragging(
          event.payload.type === "enter" || event.payload.type === "over",
        );
        if (event.payload.type === "drop")
          void desktopDrop.current(event.payload.paths);
      })
      .then((unlisten) => {
        if (disposed) unlisten();
        else cleanup = unlisten;
      })
      .catch((e) => notify(String(e), true));
    return () => {
      disposed = true;
      cleanup?.();
    };
  }, [notify]);
  const pick = async (directory: boolean) => {
    if (!native || remote) {
      (directory ? folders : files).current?.click();
      return;
    }
    const epoch = attachmentEpoch.current;
    try {
      const value = await open({
        directory,
        multiple: true,
        title: directory ? "Attach folders" : "Attach files",
      });
      if (value && epoch === attachmentEpoch.current)
        await importPaths(Array.isArray(value) ? value : [value]);
    } catch (e) {
      notify(String(e), true);
    }
  };
  const pasteNative = async () => {
    const epoch = attachmentEpoch.current;
    const start = input.current?.selectionStart ?? draft.length;
    const end = input.current?.selectionEnd ?? start;
    const original = input.current?.value ?? draft;
    setAttaching((count) => count + 1);
    try {
      const value = await api<{ paths: string[]; text: string }>(
        "attachment.clipboard",
      );
      if (epoch !== attachmentEpoch.current) return;
      if (value.paths.length) await importPaths(value.paths);
      else if (value.text) {
        const current = input.current?.value ?? original;
        const from =
          current === original
            ? start
            : (input.current?.selectionStart ?? current.length);
        const to =
          current === original ? end : (input.current?.selectionEnd ?? from);
        setDraft(current.slice(0, from) + value.text + current.slice(to));
        requestAnimationFrame(() =>
          input.current?.setSelectionRange(
            from + value.text.length,
            from + value.text.length,
          ),
        );
      }
    } catch (e) {
      notify(String(e), true);
    } finally {
      setAttaching((count) => Math.max(0, count - 1));
    }
  };
  async function compactContext() {
    if (!compact || !session || active || compactBusy) {
      notify("Wait for the current run to finish before compacting.", true);
      return false;
    }
    setCompactBusy(true);
    try {
      const result = await compact();
      notify(
        result.compacted
          ? `Context compacted: approximately ${Math.round((result.beforeTokens || 0) / 1000)}k → ${Math.round((result.afterTokens || 0) / 1000)}k tokens. Chat history is preserved.`
          : result.reason || "No compaction needed.",
      );
      return true;
    } catch (error) {
      notify(String(error), true);
      return false;
    } finally {
      setCompactBusy(false);
    }
  }
  async function runChatCommand(name: string) {
    if (name === "compact") {
      if (await compactContext()) setDraft("");
      return;
    }
    if (name === "new") {
      newChat?.();
      setPanel("");
    } else if (name === "status") {
      openContext();
      setPanel("");
    } else setPanel(name);
    setDraft("");
  }
  function chooseCommand(name: string) {
    if (name === "goal") {
      setDraft("/goal ");
      setPanel("goal");
    } else void runChatCommand(name);
    input.current?.focus();
  }
  const submit = async () => {
    if (
      (!draft.trim() && !attachments.length) ||
      attaching ||
      submitLock.current ||
      effortBusy ||
      permissionBusy ||
      skillBusy
    )
      return;
    submitLock.current = true;
    setSending(true);
    try {
      const cmd = draft
        .trim()
        .match(
          /^\/(goal|mcp|status|agents|new|help|compact)(?:\s+([\s\S]*))?$/,
        );
      if (cmd && !attachments.length) {
        const [, name, arg = ""] = cmd;
        if (name === "goal" && arg) {
          const action = ["pause", "resume", "clear"].includes(arg)
            ? arg
            : "set";
          if (await send(arg, action)) {
            setDraft((current) => current === draft ? "" : current);
            setPanel("goal");
          }
        } else {
          await runChatCommand(name);
        }
        return;
      }
      const prompt = draft + attachments.map(attachmentPrompt).join("");
      const accepted = persistent
        ? await send(prompt, undefined, true)
        : await send(prompt);
      if (accepted) {
        setDraft((current) => (current === draft ? "" : current));
        setAttachments((current) =>
          current.filter((item) => !attachments.includes(item)),
        );
      }
    } finally {
      submitLock.current = false;
      setSending(false);
    }
  };
  const savedResults = useMemo(() => {
    const results = new Map<string, Record<string, unknown>>();
    for (const message of messages.filter(
      (m) => m.role === "tool" && m.toolCallId,
    )) {
      try {
        results.set(message.toolCallId!, parsedToolResult(message));
      } catch {}
    }
    return results;
  }, [messages]);
  const toolResults = useMemo(() => {
    const results = new Map(savedResults);
    for (const event of events.filter((e) => e.kind === "toolEnd")) {
      results.set(String(event.data.id), event.data);
    }
    return results;
  }, [savedResults, events]);

  return (
    <div
      className={`chat-layout ${hasMessages ? "has-messages" : ""}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node))
          setDragging(false);
      }}
      onDrop={(e) => {
        setDragging(false);
        if (e.dataTransfer.files.length) {
          e.preventDefault();
          void drop(e.dataTransfer);
        }
      }}
    >
      <div
        className="conversation-scroll"
        ref={viewport}
        onClickCapture={(e) => {
          // Opening a disclosure should reveal it in place, even at the tail.
          const details = (e.target as Element).closest("summary")?.parentElement;
          if (details instanceof HTMLDetailsElement && !details.open)
            followTail.current = false;
        }}
        onScroll={(e) => {
          const el = e.currentTarget;
          followTail.current =
            el.scrollHeight - el.scrollTop - el.clientHeight <= 2;
          setShowJump(!followTail.current);
        }}
      >
        {!hasMessages ? (
          <div className="welcome">
            <h1>What are we working on?</h1>

            {!remote && (!project || !provider?.hasKey) && (
              <div className="setup-checklist">
                {!project && (
                  <button onClick={addProject}>
                    <FolderOpen size={15} />
                    Open project
                  </button>
                )}
                {!provider?.hasKey && (
                  <button onClick={settings}>
                    <Bot size={15} />
                    Connect a model
                  </button>
                )}
              </div>
            )}
            {remote && (!project || !provider) && (
              <p>
                Open a project and configure a provider on your computer to
                start a chat.
              </p>
            )}
          </div>
        ) : (
          <div className="conversation" ref={conversation}>
            <ChatTranscript
              messages={messages}
              fallbackChanges={remote}
              streaming={streaming}
              active={active}
              status={
                session?.status === "waiting" ? (
                  "Waiting for your answer"
                ) : session?.status === "approval" ? (
                  "Waiting for approval"
                ) : session?.status === "compacting" ||
                  (lastOperation?.kind === "compaction" &&
                    lastOperation.data.phase === "started") ? (
                  "Compacting context…"
                ) : currentTool ? (
                  <ToolLabel name={currentTool} />
                ) : (
                  "Working…"
                )
              }
              session={session}
              projectId={project?.id}
              author={currentAuthor}
              data={data}
              toolResults={toolResults}
              refresh={refresh}
              notify={notify}
              onHistoryChange={
                historyChanged
                  ? async (branch, restoredDraft) => {
                      await historyChanged(branch);
                      if (restoredDraft !== undefined) {
                        setDraft(restoredDraft);
                        setAttachments([]);
                        input.current?.focus();
                      }
                    }
                  : undefined
              }
            />
            {events
              .filter((e) => e.kind === "error" || e.kind === "verification")
              .slice(-2)
              .map((e, i) => (
                <div
                  className={`conversation-notice ${e.kind === "error" ? "error" : ""}`}
                  key={i}
                >
                  {e.kind === "error" ? (
                    <CircleAlert size={16} />
                  ) : (
                    <ShieldCheck size={16} />
                  )}
                  <span>{String(e.data.message)}</span>
                </div>
              ))}
          </div>
        )}
      </div>
      <div className="composer-region">
        {hasMessages && showJump && (
          <button
            className="jump-to-latest"
            aria-label="Jump to latest"
            title="Jump to latest"
            onClick={jumpToLatest}
          >
            <ChevronDown size={18} />
          </button>
        )}
        {hasMessages && (
          <div className="conversation-status">
            <span>
              {active ? (
                <>
                  <span className="status-dot running" />
                  {session?.status === "waiting" ? (
                    "Question pending"
                  ) : session?.status === "approval" ? (
                    "Approval needed"
                  ) : currentTool ? (
                    <ToolLabel name={currentTool} />
                  ) : (
                    "Agent working"
                  )}
                </>
              ) : session?.status === "completed" ? (
                <>
                  <CheckCheck size={14} />
                  Task complete
                </>
              ) : (
                <>
                  <Bot size={14} />
                  {session?.status || "Ready"}
                </>
              )}
            </span>
            <div>
              {controls?.goal?.persistent && (
                <button onClick={() => setPanel(panel === "goal" ? "" : "goal")}>
                  <Repeat2 size={14} />
                  Persistence · {controls.goal.status}
                </button>
              )}
              {output && (
                <button
                  className={showTerminal ? "selected" : ""}
                  onClick={() => setShowTerminal(!showTerminal)}
                >
                  <TerminalSquare size={14} />
                  Output
                </button>
              )}
              {data.changes.some(
                (c) => c.sessionId === session?.id && !c.hiddenFromChat,
              ) && (
                <button onClick={changes}>
                  <GitCompareArrows size={14} />
                  Review changes
                </button>
              )}
            </div>
          </div>
        )}
        {showTerminal && (
          <div className="terminal-panel">
            <header>
              <TerminalSquare size={14} />
              <span>Command output</span>
              <button
                className="icon-button"
                aria-label="Close command output"
                onClick={() => setShowTerminal(false)}
              >
                <X size={14} />
              </button>
            </header>
            <TerminalOutput output={output} />
          </div>
        )}
        {panel && (
          <ControlsPanel
            panel={panel}
            data={data}
            controls={controls}
            events={events}
            close={() => setPanel("")}
            manage={() => manageMcp?.()}
            select={(v) => {
              setDraft(v);
              setPanel("");
              input.current?.focus();
            }}
          />
        )}
        <QueuedPrompts
          key={session?.id}
          queue={controls?.queue || []}
          action={queueAction}
          notify={notify}
          waitingForTool={!!currentTool}
        />
        {session && controls?.question && (
          <QuestionCard
            key={controls.question.id}
            sessionId={session.id}
            request={controls.question}
            notify={notify}
          />
        )}
        {!!suggestions.length && (
          <div
            className="command-panel suggestions"
            role="listbox"
            id="chat-command-list"
            aria-label="Chat commands"
          >
            {suggestions.map(([name, desc], index) => (
              <button
                key={name}
                role="option"
                aria-selected={index === suggestionIndex}
                onClick={() => chooseCommand(name)}
              >
                <b>/{name}</b> {desc}
              </button>
            ))}
          </div>
        )}
        {notification}
        <div
          className={`composer ${active ? "active" : ""} ${dragging ? "dragging" : ""}`}
        >
          <div className="composer-input">
            {dragging && (
              <div className="attachment-status">
                Drop files or folders to attach
              </div>
            )}
            {!!attaching && (
              <div className="attachment-status" role="status">
                <LoaderCircle size={13} /> Adding attachments…
              </div>
            )}
            {!!attachments.length && (
              <div className="attachments">
                {attachments.map((a, i) => (
                  <span key={`${a.name}-${i}`} title={a.path || a.name}>
                    {a.directory ? (
                      <FolderOpen size={13} />
                    ) : (
                      <FileText size={13} />
                    )}
                    {a.name}
                    <button
                      aria-label={`Remove ${a.name}`}
                      onClick={() =>
                        setAttachments((v) => v.filter((_, n) => n !== i))
                      }
                    >
                      <X size={12} />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <textarea
              ref={input}
              aria-label="Message your coding agent"
              placeholder={
                project
                  ? `What would you like to do in ${project.name}?`
                  : "Ask Desynced to build, explore, or fix something…"
              }
              value={draft}
              aria-controls={
                suggestions.length ? "chat-command-list" : undefined
              }
              onChange={(e) => {
                setSuggestionIndex(0);
                setDismissedDraft(null);
                setDraft(e.target.value);
              }}
              onPaste={(e) => {
                if (e.clipboardData.files.length) {
                  e.preventDefault();
                  void attachFiles(e.clipboardData.files);
                } else if (
                  native &&
                  !remote &&
                  ["macos", "windows"].includes(data.hostPlatform)
                ) {
                  e.preventDefault();
                  void pasteNative();
                }
              }}
              rows={2}
              onKeyDown={(e) => {
                if (
                  native &&
                  !remote &&
                  ["macos", "windows"].includes(data.hostPlatform) &&
                  (e.metaKey || e.ctrlKey) &&
                  e.key.toLowerCase() === "v" &&
                  !e.altKey
                ) {
                  e.preventDefault();
                  void pasteNative();
                  return;
                }
                if (suggestions.length && !e.nativeEvent.isComposing) {
                  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault();
                    setSuggestionIndex(
                      (i) =>
                        (i +
                          (e.key === "ArrowDown" ? 1 : -1) +
                          suggestions.length) %
                        suggestions.length,
                    );
                    return;
                  }
                  if (e.key === "Escape") {
                    setDismissedDraft(draft);
                    return;
                  }
                  if (
                    (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) &&
                    !attachments.length
                  ) {
                    e.preventDefault();
                    const choice =
                      suggestions[suggestionIndex] || suggestions[0];
                    if (draft === "/goal" && e.key === "Enter")
                      runChatCommand("goal");
                    else chooseCommand(choice[0]);
                    return;
                  }
                }
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  void submit();
                }
              }}
            />
          </div>
          <div className="composer-toolbar">
            <div>
              <button
                className="icon-button"
                onClick={() => void pick(false)}
                aria-label="Attach files"
                title="Attach files"
              >
                <Paperclip size={17} />
              </button>
              <input
                ref={files}
                type="file"
                multiple
                hidden
                onChange={(e) => {
                  void attachFiles(e.target.files);
                  e.currentTarget.value = "";
                }}
              />
              <button
                className="icon-button"
                onClick={() => void pick(true)}
                aria-label="Attach folders"
                title="Attach folders"
              >
                <FolderOpen size={17} />
              </button>
              <input
                ref={folders}
                type="file"
                multiple
                hidden
                {...({ webkitdirectory: "" } as Record<string, string>)}
                onChange={(e) => {
                  void attachFiles(e.target.files);
                  e.currentTarget.value = "";
                }}
              />
              <span className="toolbar-divider" />
              {!remote && (
                <SkillPicker
                  selected={
                    session ? session.enabledSkills || [] : enabledSkills
                  }
                  disabled={active || sending}
                  busy={skillBusy}
                  change={async (ids) => {
                    setSkillBusy(true);
                    try {
                      await chooseSkills(ids);
                    } catch (e) {
                      notify(String(e), true);
                    } finally {
                      setSkillBusy(false);
                    }
                  }}
                  notify={notify}
                  target={
                    (session ? session.executionTarget : executionTarget)
                      ? `VM · ${data.vmTargets.find((t) => t.id === (session ? session.executionTarget : executionTarget))?.name || "Unavailable"}`
                      : "This computer"
                  }
                  vision={!!provider?.config.capabilities.vision}
                />
              )}
              <div className="composer-select model-select">
                <span className="model-glyph">
                  {provider ? (
                    <ProviderIcon kind={provider.config.kind} size={16} />
                  ) : (
                    <Bot size={15} />
                  )}
                </span>
                <Choice
                  aria-label="Model provider"
                  disabled={
                    active || sending || effortBusy || (remote && !!session)
                  }
                  value={session?.providerId || providerId}
                  onValueChange={(value) => {
                    if (value === "__configure") settings();
                    else chooseProvider(value);
                  }}
                >
                  <option value="" disabled>
                    Select a model
                  </option>
                  {data.providers.map((p) => (
                    <option key={p.config.id} value={p.config.id}>
                      {p.config.name} · {p.config.model}
                    </option>
                  ))}
                  {!remote && (
                    <option value="__configure">Configure providers…</option>
                  )}
                </Choice>
                <ChevronDown size={12} />
              </div>
              {provider && (
                <EffortPicker
                  provider={provider.config}
                  model={currentAuthor.model}
                  value={reasoningEffort}
                  disabled={active || sending || effortBusy}
                  change={async (value) => {
                    setEffortBusy(true);
                    try {
                      await chooseEffort(value);
                    } catch (error) {
                      notify(String(error), true);
                    } finally {
                      setEffortBusy(false);
                    }
                  }}
                />
              )}
            </div>
            <div>
              <div
                className={`composer-permissions ${data.permissionMode === "bypass" ? "bypass" : ""}`}
              >
                {permissionBusy ? (
                  <LoaderCircle size={13} className="spin" />
                ) : (
                  <ShieldCheck size={13} />
                )}
                <Choice
                  aria-label="Permission mode"
                  title={
                    remote
                      ? "Permission mode is set on your computer"
                      : active
                        ? "Applies to the next run; the current run keeps its permissions."
                        : "Choose permissions for the next agent run"
                  }
                  value={data.permissionMode}
                  disabled={permissionBusy || sending || remote}
                  onValueChange={async (value) => {
                    const mode = value;
                    setPermissionBusy(true);
                    try {
                      await choosePermission(mode);
                    } catch (error) {
                      notify(String(error), true);
                    } finally {
                      setPermissionBusy(false);
                    }
                  }}
                >
                  <option value="ask">Ask to act</option>
                  <option value="automatic">Automatic reads</option>
                  <option value="trusted">Trusted files</option>
                  <option value="bypass">Bypass Permissions</option>
                </Choice>
                <ChevronDown size={11} />
              </div>
              {compact && session && (
                <button
                  className="icon-button"
                  aria-label="Compact context"
                  title="Compact context · automatic at approximately 75%"
                  disabled={active || compactBusy || !hasMessages}
                  onClick={() => void compactContext()}
                >
                  {compactBusy || session.status === "compacting" ? (
                    <LoaderCircle size={15} className="spin" />
                  ) : (
                    <Shrink size={15} />
                  )}
                </button>
              )}
              <button
                type="button"
                className="icon-button persistence-toggle"
                aria-label="Persistence mode"
                aria-pressed={persistent}
                title={
                  persistent
                    ? "Persistence on: work through the task and review the result"
                    : "Enable Persistence for the next prompt"
                }
                disabled={sending}
                onClick={() => setPersistent((value) => !value)}
              >
                <Repeat2 size={16} />
              </button>
              <ContextMeter {...context} limit={limit} open={openContext} />
              <DictationButton
                scope={session?.id || project?.id || ""}
                platform={data.hostPlatform}
                input={input}
                setDraft={setDraft}
                notify={notify}
              />
              {active && !draft.trim() && !attachments.length ? (
                <button
                  className="send-button stop"
                  onClick={cancel}
                  aria-label="Stop agent"
                >
                  <Square size={15} fill="currentColor" />
                </button>
              ) : (
                <button
                  className="send-button"
                  onClick={() => void submit()}
                  disabled={
                    (!draft.trim() && !attachments.length) ||
                    !!attaching ||
                    sending ||
                    effortBusy ||
                    permissionBusy ||
                    skillBusy ||
                    (remote && (!project || !provider))
                  }
                  aria-label={active ? "Queue message" : "Send request"}
                >
                  {sending ? (
                    <LoaderCircle size={18} className="spin" />
                  ) : (
                    <ArrowUp size={20} />
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
        <div className="composer-footer">
          {(data.windowsVmEnabled || session?.executionTarget) && (
            <div className="workspace-select">
              <Choice
                aria-label="Execution target"
                disabled={!!session}
                value={
                  session
                    ? session.executionTarget || ""
                    : executionTarget || ""
                }
                onValueChange={(value) => chooseExecutionTarget?.(value)}
              >
                <option value="">This computer</option>
                {data.vmTargets
                  .filter((t) => t.enabled && t.username)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      VM · {t.name}
                    </option>
                  ))}
                {session?.executionTarget &&
                  !data.vmTargets.some(
                    (t) =>
                      t.id === session.executionTarget &&
                      t.enabled &&
                      t.username,
                  ) && (
                    <option value={session.executionTarget}>
                      VM unavailable
                    </option>
                  )}
              </Choice>
            </div>
          )}
          <div className="workspace-select">
            <FolderOpen size={13} />
            {data.projects.length ? (
              <>
                <Choice
                  aria-label="Workspace"
                  value={project?.id || ""}
                  disabled={!!session}
                  onValueChange={(value) => {
                    if (value === "__open") addProject();
                    else chooseProject(value);
                  }}
                >
                  <option value="" disabled>
                    Select workspace
                  </option>
                  {data.projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                  {!remote && (
                    <option value="__open">Open another folder…</option>
                  )}
                </Choice>
                <ChevronDown size={11} />
              </>
            ) : remote ? (
              <span>No projects on host</span>
            ) : (
              <button onClick={addProject}>
                Select workspace
                <ChevronDown size={11} />
              </button>
            )}
          </div>
        </div>
      </div>
      {!native && !remote && (
        <div className="chat-bottom-note">
          Browser preview · Local execution requires the desktop app
        </div>
      )}
    </div>
  );
}
export function Activity({
  providerId,
  messages,
  executionTarget,
  enabledSkills,
  events,
  session,
  project,
  data,
}: {
  providerId: string;
  messages: Message[];
  executionTarget?: string;
  enabledSkills: string[];
  events: AgentEvent[];
  session?: Session;
  project?: Project;
  data: Bootstrap;
}) {
  const provider = data.providers.find(
    (p) => p.config.id === (session?.providerId || providerId),
  )?.config;
  const target = session ? session.executionTarget : executionTarget;
  const lastInput = messages
    .slice()
    .reverse()
    .find((m) => m.usage.inputTokens > 0)?.usage.inputTokens;
  const skills = session?.enabledSkills || enabledSkills;
  const visibleUsage = messages.reduce(
    (total, m) => total + m.usage.inputTokens + m.usage.outputTokens,
    0,
  );
  const estimatedCost = messages.reduce<number | null>(
    (total, m) =>
      m.usage.estimatedCost === null
        ? total
        : (total || 0) + m.usage.estimatedCost,
    null,
  );
  const steps = events.filter((e) =>
    [
      "toolStart",
      "toolEnd",
      "knowledge",
      "iteration",
      "change",
      "status",
      "verification",
    ].includes(e.kind),
  );
  const toolCount = events.filter((e) => e.kind === "toolEnd").length;
  return (
    <>
      <div className="activity-heading">
        <span>Session context</span>
        <Badge>
          {session
            ? isRunning(session.status)
              ? "Live"
              : session.status
            : "Ready"}
        </Badge>
      </div>
      <div className="activity-section">
        <div className="eyebrow">WORKSPACE</div>
        <div className="context-item">
          <span className="context-icon">
            <FolderOpen size={16} />
          </span>
          <div>
            <strong>{project?.name || "No project selected"}</strong>
            <span>
              {project ? project.path : "Choose a folder to get started"}
            </span>
          </div>
        </div>
        {project && (
          <div className="context-detail">
            <ShieldCheck size={13} />
            {target
              ? "Read-only host source inspection"
              : "Scoped filesystem access"}
          </div>
        )}
        <div className="context-row">
          <span>Execution</span>
          <strong>
            {target
              ? `VM · ${data.vmTargets.find((t) => t.id === target)?.name || "Unavailable"}`
              : remote
                ? "Host computer"
                : "This computer"}
          </strong>
        </div>
      </div>
      <div className="activity-section">
        <div className="eyebrow">Model & permissions</div>
        <div className="context-row">
          <span>Model</span>
          <strong>
            {session?.model || provider?.model || "Choose a model"}
          </strong>
        </div>
        <div className="context-row">
          <span>Context window</span>
          <strong>
            {provider?.capabilities.contextWindow?.toLocaleString() ||
              "Unknown"}
          </strong>
        </div>
        <div className="context-row">
          <span>Last request</span>
          <strong>
            {lastInput
              ? lastInput.toLocaleString() + " input tokens"
              : "No usage reported"}
          </strong>
        </div>
        <div className="context-row">
          <span>{remote ? "Visible chat tokens" : "Chat tokens"}</span>
          <strong>
            {visibleUsage ? visibleUsage.toLocaleString() : "No usage reported"}
          </strong>
        </div>
        {estimatedCost !== null && (
          <div className="context-row">
            <span>Estimated cost</span>
            <strong>${estimatedCost.toFixed(4)}</strong>
          </div>
        )}
        <div className="context-row">
          <span>Skills</span>
          <strong>{skills.length ? skills.join(", ") : "None selected"}</strong>
        </div>
        <div className="context-row">
          <span>Permission mode</span>
          <strong>{data.permissionMode}</strong>
        </div>
      </div>
      <div className="activity-section activity-feed">
        <div className="eyebrow">
          ACTIVITY <span>{toolCount ? `${toolCount} tools` : ""}</span>
        </div>
        {steps.length ? (
          <div className="activity-timeline">
            {steps.slice(-35).map((e, i) => (
              <div className={`activity-event ${e.kind}`} key={i}>
                <span className="timeline-point">
                  {e.kind === "toolEnd" ? (
                    <Check size={10} />
                  ) : e.kind === "change" ? (
                    <GitCompareArrows size={10} />
                  ) : (
                    <span />
                  )}
                </span>
                <div>
                  <strong>
                    {e.kind === "toolStart" ? (
                      <ToolLabel name={String(e.data.name)} />
                    ) : e.kind === "toolEnd" ? (
                      "Tool finished"
                    ) : e.kind === "iteration" ? (
                      `Step ${e.data.iteration}`
                    ) : e.kind === "change" ? (
                      String(e.data.path)
                    ) : e.kind === "knowledge" ? (
                      "Knowledge retrieved"
                    ) : e.kind === "verification" ? (
                      "Verification needed"
                    ) : (
                      String(e.data.status)
                    )}
                  </strong>
                  <span>
                    {new Date(e.createdAt * 1000).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                      second: "2-digit",
                    })}
                  </span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="activity-empty">
            <span className="activity-empty-icon">
              <Command size={20} />
            </span>
            <strong>No activity yet</strong>
            <p>Tool activity appears here during a run.</p>
          </div>
        )}
      </div>
    </>
  );
}
