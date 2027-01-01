import { reconcileControls } from "./lib/chat-controls";
import { mergeHistoryEvents, mergeHistoryMessages } from "./lib/history-sync";
import { ChatTransfer, type FilePreview } from "./components/ChatTransfer";
import { ToolLabel } from "./components/McpBrand";
import {
  phoneRequest,
  phoneState,
  remote,
  type PhoneChat,
} from "./lib/dispatch";
import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  Plus,
  MessageSquare,
  FolderOpen,
  Bot,
  GitCompareArrows,
  Network,
  BookOpen,
  Bug,
  Settings,
  Search,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  ChevronDown,
  ChevronRight,
  Check,
  CircleAlert,
  X,
  Ellipsis,
  Pencil,
  Trash2,
  Upload,
  Download,
  ShieldCheck,
  TerminalSquare,
  ArrowUpRight,
  Command,
  LoaderCircle,
} from "./lib/icons";
import {
  api,
  chooseDirectory,
  emptyState,
  isRunning,
  native,
  relativeTime,
} from "./lib/api";
import type {
  AgentEvent,
  ChatControls,
  Approval,
  Bootstrap,
  ExternalChat,
  Message,
  Page,
  Project,
  Session,
} from "./lib/types";
import { Mark, Modal, Badge, Empty, Busy } from "./components/ui";
import { Chat, Activity } from "./components/Chat";
import { Settings as SettingsPage } from "./components/Settings";
import { Changes } from "./components/Changes";
import { Projects, Agents, MCP, Knowledge } from "./components/Management";
import {
  ExternalChatDialog,
  ExternalChatSidebar,
  ExternalChatsSection,
} from "./components/ExternalChats";
import { Workbench } from "./components/Workbench";
const allNavigation: { id: Page; name: string; icon: typeof MessageSquare }[] =
  [
    { id: "chats", name: "Chats", icon: MessageSquare },
    { id: "projects", name: "Projects", icon: FolderOpen },
    { id: "agents", name: "Agents", icon: Bot },
    { id: "changes", name: "Changes", icon: GitCompareArrows },
    { id: "mcp", name: "MCP servers", icon: Network },
    { id: "skills", name: "Skills & knowledge", icon: BookOpen },
    { id: "tools", name: "Tools", icon: Bug },
  ];
const navigation = remote
  ? allNavigation.filter((n) => n.id === "chats")
  : allNavigation;
function formatExternalErrors(errors: string[]): string {
  return errors.length
    ? "Some local history could not be read:\n" +
        errors.slice(0, 5).join("\n") +
        (errors.length > 5 ? `\n${errors.length - 5} more scan errors.` : "")
    : "";
}
export default function App() {
  const [data, setData] = useState<Bootstrap>(emptyState),
    [page, setPage] = useState<Page>("chat"),
    [projectId, setProjectId] = useState(""),
    [sessionId, setSessionId] = useState(""),
    [effortChoice, setDraftEffort] = useState<{
      provider: string;
      model: string;
      level: string;
    } | null>(null),
    [providerId, setProviderId] = useState(""),
    [executionTarget, setExecutionTarget] = useState(""),
    [enabledSkills, setEnabledSkills] = useState<string[]>([]),
    [messages, setMessages] = useState<Message[]>([]),
    [draft, setDraft] = useState(""),
    [events, setEvents] = useState<Record<string, AgentEvent[]>>({}),
    [streams, setStreams] = useState<Record<string, string>>({}),
    [approvals, setApprovals] = useState<Approval[]>([]),
    [search, setSearch] = useState<string | null>(null),
    [toast, setToast] = useState<{ text: string; error: boolean } | null>(null),
    [renaming, setRenaming] = useState<Session | null>(null),
    [rename, setRename] = useState(""),
    [deleting, setDeleting] = useState<Session | null>(null),
    [openMenu, setOpenMenu] = useState(""),
    [booting, setBooting] = useState(native || remote),
    [approvalBusy, setApprovalBusy] = useState("");
  const [transfer, setTransfer] = useState<FilePreview | Session | null>(null);
  const [openingFile, setOpeningFile] = useState(false);
  const [externalPreview, setExternalPreview] = useState<ExternalChat | null>(
      null,
    ),
    [externalRefreshing, setExternalRefreshing] = useState(false),
    [externalError, setExternalError] = useState(""),
    [externalFocusRequest, setExternalFocusRequest] = useState(0);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
      () => localStorage.getItem("desynced.sidebarCollapsed") === "true",
    ),
    [activityOpen, setActivityOpen] = useState(
      () => localStorage.getItem("desynced.activityOpen") === "true",
    ),
    [sidebarWidth, setSidebarWidth] = useState(
      () => Number(localStorage.getItem("desynced.sidebarWidth")) || 248,
    ),
    [activityWidth, setActivityWidth] = useState(
      () => Number(localStorage.getItem("desynced.activityWidth")) || 290,
    );
  const [controls, updateControls] = useState<Record<string, ChatControls>>({});
  const setControls = useCallback(
    (
      update: (
        old: Record<string, ChatControls>,
      ) => Record<string, ChatControls>,
    ) => {
      updateControls((old) => reconcileControls(old, update(old)));
    },
    [],
  );
  const [historyRevision, setHistoryRevision] = useState(0);
  const pendingHistory = useRef<{
    sessionId: string;
    messages: Message[];
    events: AgentEvent[];
  } | null>(null);
  const refreshSequence = useRef(0);
  const eventClock = useRef(0);
  const changeRevisions = useRef(new Map<string, number>());
  const statusUpdates = useRef(
    new Map<string, { revision: number; status: string }>(),
  );
  const currentRef = useRef(sessionId);
  currentRef.current = sessionId;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const attachmentCountRef = useRef(0);
  const attachmentsChanged = useCallback((count: number) => {
    attachmentCountRef.current = count;
  }, []);
  const notify = useCallback(
    (text: string, error = false) => setToast({ text, error }),
    [],
  );
  const refresh = useCallback(async () => {
    if (!native && !remote) return;
    const sequence = ++refreshSequence.current;
    const revision = eventClock.current;
    const state = remote
      ? await phoneState(emptyState)
      : await api<Bootstrap>("bootstrap");
    if (sequence !== refreshSequence.current) return;
    setData((current) => ({
      ...state,
      changes: [
        ...new Map(
          [
            ...state.changes,
            ...current.changes.filter(
              (change) =>
                (changeRevisions.current.get(change.id) || 0) > revision,
            ),
          ].map((change) => [change.id, change]),
        ).values(),
      ],
      sessions: state.sessions.map((session) => {
        const update = statusUpdates.current.get(session.id);
        return update && update.revision > revision
          ? { ...session, status: update.status }
          : session;
      }),
    }));
    setProjectId((p) => p || state.projects[0]?.id || "");
    setProviderId((p) => p || state.providers[0]?.config.id || "");
  }, []);
  useEffect(() => {
    if (remote) return;
    refresh()
      .catch((e) => notify(String(e), true))
      .finally(() => setBooting(false));
  }, [refresh, notify]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.error ? 9000 : 4500);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    if (!native) return;
    const pending = listen("mcp-changed", () => {
      void refresh().catch((e) => notify(String(e), true));
    });
    return () => {
      void pending.then((stop) => stop());
    };
  }, [refresh, notify]);
  useEffect(() => {
    if (!native) return;
    const pending = listen<{ errors?: string[]; error?: string }>(
      "external-chats-changed",
      ({ payload }) => {
        if (Array.isArray(payload?.errors))
          setExternalError(
            formatExternalErrors(
              payload.errors.filter((error) => typeof error === "string"),
            ),
          );
        else if (typeof payload?.error === "string")
          setExternalError(formatExternalErrors([payload.error]));
        void refresh().catch((e) => notify(String(e), true));
      },
    );
    return () => {
      void pending.then((stop) => stop()).catch(() => {});
    };
  }, [refresh, notify]);
  const savedExternalError = formatExternalErrors(
    data.externalChatErrors || [],
  );
  useEffect(() => {
    setExternalError(savedExternalError);
  }, [savedExternalError]);
  useEffect(() => {
    if (page === "chats" && externalFocusRequest) {
      document
        .getElementById("external-chats-section")
        ?.scrollIntoView?.({ block: "start" });
      setExternalFocusRequest(0);
    }
  }, [page, externalFocusRequest]);
  useEffect(() => {
    if (!native) return;
    let disposed = false;
    // Coalesce token bursts across sessions. A reset or final message must
    // also discard any text that hasn't reached React yet.
    const chunks = new Map<string, string>();
    let flushTimer: ReturnType<typeof setTimeout> | undefined;
    function clearStream(id: string) {
      chunks.delete(id);
      setStreams((old) => (old[id] ? { ...old, [id]: "" } : old));
    }
    function flushStreams() {
      flushTimer = undefined;
      if (!chunks.size) return;
      const batch = [...chunks];
      chunks.clear();
      setStreams((old) => {
        const next = { ...old };
        for (const [id, text] of batch) next[id] = (old[id] || "") + text;
        return next;
      });
    }
    const promise = listen<AgentEvent>("agent-event", ({ payload: e }) => {
      if (disposed) return;
      if (e.kind === "dispatchChanged") {
        void refresh().catch((x) => notify(String(x), true));
        return;
      }
      if (e.kind === "historyChanged") {
        void refresh().catch((e) => notify(String(e), true));
        setHistoryRevision((n) => n + 1);
        return;
      }
      if (e.kind === "chatControls") {
        setControls((old) => ({
          ...old,
          [e.sessionId]: e.data as unknown as ChatControls,
        }));
        return;
      }
      if (e.kind === "deltaReset") {
        clearStream(e.sessionId);
        return;
      }
      if (e.kind === "delta") {
        chunks.set(
          e.sessionId,
          (chunks.get(e.sessionId) || "") + String(e.data.text || ""),
        );
        flushTimer ??= setTimeout(flushStreams, 50);
        return;
      }
      setEvents((all) => ({
        ...all,
        [e.sessionId]: [...(all[e.sessionId] || []), e].slice(-500),
      }));
      const pending = pendingHistory.current;
      if (pending?.sessionId === e.sessionId) {
        pending.events.push(e);
        if (e.kind === "message")
          pending.messages.push(e.data as unknown as Message);
      }
      const status =
        e.kind === "status"
          ? String(e.data.status)
          : e.kind === "approval"
            ? "approval"
            : e.kind === "approvalResolved"
              ? "running"
              : undefined;
      if (status)
        statusUpdates.current.set(e.sessionId, {
          revision: ++eventClock.current,
          status,
        });
      if (e.kind === "message") {
        const m = e.data as unknown as Message;
        if (m.role === "assistant") clearStream(e.sessionId);
        if (currentRef.current === e.sessionId)
          setMessages((ms) =>
            ms.some((x) => x.id === m.id) ? ms : [...ms, m],
          );
      }
      if (e.kind === "status") {
        setData((d) => ({
          ...d,
          sessions: d.sessions.map((s) =>
            s.id === e.sessionId ? { ...s, status: String(e.data.status) } : s,
          ),
        }));
        if (!isRunning(String(e.data.status))) {
          clearStream(e.sessionId);
          void refresh().catch((x) => notify(String(x), true));
        }
      }
      if (e.kind === "approval") {
        setApprovals((a) => [
          ...a,
          {
            ...(e.data as unknown as Omit<Approval, "sessionId">),
            sessionId: e.sessionId,
          },
        ]);
        setData((d) => ({
          ...d,
          sessions: d.sessions.map((s) =>
            s.id === e.sessionId ? { ...s, status: "approval" } : s,
          ),
        }));
      }
      if (e.kind === "approvalResolved") {
        setApprovals((a) => a.filter((x) => x.id !== e.data.id));
        setData((d) => ({
          ...d,
          sessions: d.sessions.map((s) =>
            s.id === e.sessionId ? { ...s, status: "running" } : s,
          ),
        }));
      }
      if (e.kind === "change") {
        const c = e.data as unknown as Bootstrap["changes"][number];
        changeRevisions.current.set(c.id, ++eventClock.current);
        setData((d) => ({
          ...d,
          changes: [...d.changes.filter((x) => x.id !== c.id), c],
        }));
      }
      if (e.kind === "error") notify(String(e.data.message), true);
    });
    return () => {
      disposed = true;
      clearTimeout(flushTimer);
      void promise.then((unlisten) => unlisten());
    };
  }, [refresh, notify]);
  useEffect(() => {
    if (!remote) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const next = await phoneState(emptyState, controller.signal);
        const detail = sessionId
          ? await phoneRequest<PhoneChat>(
              "chats/" + encodeURIComponent(sessionId),
              undefined,
              controller.signal,
            )
          : null;
        if (controller.signal.aborted || currentRef.current !== sessionId)
          return;
        if (detail) {
          if (detail.controls)
            setControls((old) => ({ ...old, [sessionId]: detail.controls! }));
          next.changes = detail.changes.map((c) => ({
            ...c,
            sessionId,
            createdAt: 0,
            before: null,
            after: null,
          }));
          setMessages(
            detail.messages.map((m) => ({
              ...m,
              sessionId,
              toolCallId: m.toolCallId ?? null,
              toolCalls: m.toolCalls ?? [],
            })),
          );
          setStreams({ [sessionId]: detail.preview });
          setEvents({
            [sessionId]: [
              ...(detail.activity || []),
              ...(detail.error
                ? [
                    {
                      kind: "error",
                      sessionId,
                      createdAt: 0,
                      data: { message: detail.error },
                    },
                  ]
                : []),
            ],
          });
        }
        setApprovals(detail?.approvals || []);
        setData(next);
        setProjectId((p) => p || next.projects[0]?.id || "");
        setProviderId((p) => p || next.providers[0]?.config.id || "");
      } catch (e) {
        if (!controller.signal.aborted) notify(String(e), true);
      } finally {
        if (!controller.signal.aborted) {
          setBooting(false);
          timer = setTimeout(poll, 2000);
        }
      }
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [sessionId, notify, historyRevision]);
  useEffect(() => {
    setMessages([]);
    if (!sessionId || !native) {
      return;
    }
    let active = true;
    const pending = {
      sessionId,
      messages: [] as Message[],
      events: [] as AgentEvent[],
    };
    pendingHistory.current = pending;
    api<ChatControls>("chat.controls", { id: sessionId })
      .then((c) => {
        if (active) setControls((old) => ({ ...old, [sessionId]: c }));
      })
      .catch((e) => notify(String(e), true));
    Promise.all([
      api<Message[]>("session.messages", { id: sessionId }),
      api<AgentEvent[]>("session.events", { id: sessionId }),
    ])
      .then(([ms, es]) => {
        if (active) {
          setMessages(mergeHistoryMessages(ms, pending.messages));
          setEvents((all) => ({
            ...all,
            [sessionId]: mergeHistoryEvents(es, pending.events),
          }));
        }
      })
      .catch((e) => {
        if (active) notify(String(e), true);
      })
      .finally(() => {
        if (pendingHistory.current === pending) pendingHistory.current = null;
      });
    return () => {
      active = false;
      if (pendingHistory.current === pending) pendingHistory.current = null;
    };
  }, [sessionId, notify, historyRevision]);
  useEffect(() => {
    localStorage.setItem("desynced.sidebarCollapsed", String(sidebarCollapsed));
    localStorage.setItem("desynced.activityOpen", String(activityOpen));
    localStorage.setItem("desynced.sidebarWidth", String(sidebarWidth));
    localStorage.setItem("desynced.activityWidth", String(activityWidth));
  }, [sidebarCollapsed, activityOpen, sidebarWidth, activityWidth]);
  const newSession = useCallback(() => {
    setDraftEffort(null);
    setSessionId("");
    setPage("chat");
    setMessages([]);
    setDraft("");
    setOpenMenu("");
  }, []);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearch((s) => (s === null ? "" : null));
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        newSession();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [newSession]);
  const session = data.sessions.find((s) => s.id === sessionId),
    project = data.projects.find(
      (p) => p.id === (session?.projectId || projectId),
    );
  const draftModel =
    data.providers.find((p) => p.config.id === providerId)?.config.model || "";
  const draftEffort =
    effortChoice?.provider === providerId && effortChoice.model === draftModel
      ? effortChoice.level
      : null;
  const selectSession = (s: Session) => {
    setSessionId(s.id);
    setProjectId(s.projectId);
    setProviderId(s.providerId);
    setPage("chat");
    setOpenMenu("");
  };
  useEffect(() => {
    if (!native) return;
    void api("mini.select", { id: sessionId }).catch((e) =>
      notify(String(e), true),
    );
  }, [sessionId, notify]);
  useEffect(() => {
    if (!native) return;
    const sub = listen<string>("mini-open-chat", ({ payload }) => {
      if (payload) {
        setSessionId(payload);
        setPage("chat");
      }
    });
    return () => {
      void sub.then((stop) => stop()).catch(() => {});
    };
  }, []);
  const canOpenExternal = () => {
    if (draftRef.current.trim() || attachmentCountRef.current > 0) {
      notify(
        "You have an unsent message or attachment. Send or clear it before opening a copied chat.",
        true,
      );
      return false;
    }
    return true;
  };
  const importChat = async () => {
    if (!canOpenExternal() || openingFile) return;
    setOpenMenu("");
    setOpeningFile(true);
    try {
      const preview = await api<FilePreview | null>("chatFile.open");
      if (preview && canOpenExternal()) setTransfer(preview);
    } catch (e) {
      notify(String(e), true);
    } finally {
      setOpeningFile(false);
    }
  };
  const openExternal = (chat: ExternalChat) => {
    if (canOpenExternal()) setExternalPreview(chat);
  };
  const refreshExternal = async () => {
    setExternalRefreshing(true);
    setExternalError("");
    try {
      const summary = await api<{ errors?: string[] }>("external.refresh");
      await refresh();
      if (Array.isArray(summary?.errors))
        setExternalError(formatExternalErrors(summary.errors));
    } catch (e) {
      setExternalError(String(e));
    } finally {
      setExternalRefreshing(false);
    }
  };
  const addProject = async () => {
    try {
      const path = await chooseDirectory();
      if (path) {
        const p = await api<Project>("project.add", { path });
        await refresh();
        setProjectId(p.id);
        newSession();
        notify(`Opened ${p.name}.`);
      }
    } catch (e) {
      notify(String(e), true);
    }
  };
  const send = async (
    prompt: string,
    goal?: string,
    persistent = false,
  ): Promise<boolean> => {
    try {
      if (!project) {
        notify("Open a project folder before starting an agent.", true);
        return false;
      }
      let current = session;
      if (goal && goal !== "set" && !current) {
        notify("This chat has no goal yet.");
        return false;
      }
      if (!current) {
        const provider = data.providers.find((p) => p.config.id === providerId);
        if (!provider?.hasKey) {
          notify("Add a provider API key in Settings to start an agent.", true);
          if (!remote) setPage("settings");
          return false;
        }
        current = await api<Session>("session.create", {
          projectId: project.id,
          title: prompt.split("\n")[0].slice(0, 60),
          providerId,
          reasoningEffort: draftEffort,
          executionTarget: executionTarget || null,
          enabledSkills,
        });
        setData((d) => ({ ...d, sessions: [...d.sessions, current!] }));
        currentRef.current = current.id;
        setSessionId(current.id);
      }
      if (goal) {
        const state = await api<ChatControls>("chat.goal", {
          id: current.id,
          action: goal,
          text: prompt,
        });
        setControls((old) => ({ ...old, [current!.id]: state }));
        void refresh().catch((error) => notify(String(error), true));
        return true;
      }
      const statusRevision = statusUpdates.current.get(current.id)?.revision;
      const accepted = await api<{ controls?: ChatControls; status?: string }>(
        "agent.start",
        { id: current.id, prompt, ...(persistent ? { persistent } : {}) },
      );
      if (accepted?.controls)
        setControls((old) => ({ ...old, [current!.id]: accepted.controls! }));
      setData((d) => ({
        ...d,
        sessions: d.sessions.map((s) =>
          s.id === current!.id &&
          !isRunning(s.status) &&
          statusUpdates.current.get(s.id)?.revision === statusRevision
            ? { ...s, status: "running" }
            : s,
        ),
      }));
      return true;
    } catch (e) {
      notify(String(e), true);
      return false;
    }
  };
  const chooseProvider = async (id: string) => {
    try {
      if (session) {
        const updated = await api<Session>("session.update", {
          id: session.id,
          providerId: id,
        });
        setData((d) => ({
          ...d,
          sessions: d.sessions.map((s) => (s.id === updated.id ? updated : s)),
        }));
      }
      setDraftEffort(null);
      setProviderId(id);
    } catch (e) {
      notify(String(e), true);
    }
  };
  const resize = (e: React.PointerEvent, which: "sidebar" | "activity") => {
    e.preventDefault();
    const x = e.clientX,
      width = which === "sidebar" ? sidebarWidth : activityWidth;
    document.body.classList.add("resizing");
    const move = (ev: PointerEvent) => {
      const next = width + (ev.clientX - x) * (which === "sidebar" ? 1 : -1);
      if (which === "sidebar")
        setSidebarWidth(Math.max(210, Math.min(340, next)));
      else setActivityWidth(Math.max(250, Math.min(420, next)));
    };
    const stop = () => {
      document.body.classList.remove("resizing");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  };
  const currentEvents = events[sessionId] || [],
    recentSessions = [...data.sessions]
      .reverse()
      .filter((s) => !project || s.projectId === project.id)
      .slice(0, 9),
    shared = { data, refresh, notify };
  const pending = data.changes.filter((c) => c.status === "pending").length;
  const header =
    page === "chat"
      ? session?.title || "New chat"
      : page === "settings"
        ? "Settings"
        : allNavigation.find((n) => n.id === page)?.name || "Workspace";
  const commands = [
    { name: "New chat", action: newSession, icon: Plus },
    ...(!remote
      ? [
          {
            name: "Open a project",
            action: () => void addProject(),
            icon: FolderOpen,
          },
        ]
      : []),
    ...navigation.map((n) => ({
      name: n.name,
      action: () => setPage(n.id),
      icon: n.icon,
    })),
    ...(!remote
      ? [
          {
            name: "Model provider settings",
            action: () => setPage("settings"),
            icon: Settings,
          },
        ]
      : []),
  ].filter((c) => c.name.toLowerCase().includes((search || "").toLowerCase()));
  const [mobileNav, setMobileNav] = useState(false);
  const [moreNav, setMoreNav] = useState(false);
  const approval = approvals[0];
  const resolveApproval = async (approved: boolean) => {
    if (!approval || approvalBusy) return;
    setApprovalBusy(approval.id);
    try {
      await api("approval.resolve", { id: approval.id, approved });
      setApprovals((current) =>
        current.filter((item) => item.id !== approval.id),
      );
    } catch (error) {
      notify(String(error), true);
    } finally {
      setApprovalBusy("");
    }
  };
  const showNoticeInChat =
    page === "chat" &&
    !booting &&
    !mobileNav &&
    !approval &&
    !externalPreview &&
    !transfer &&
    !renaming &&
    !deleting &&
    search === null;
  const notification = toast && (
    <div
      className={`${showNoticeInChat ? "chat-notification" : "toast"}${toast.error ? " error" : ""}`}
      role={toast.error ? "alert" : "status"}
    >
      {toast.error ? <CircleAlert size={16} /> : <Check size={16} />}
      <span>{toast.text}</span>
      <button
        className="icon-button"
        onClick={() => setToast(null)}
        aria-label="Dismiss notification"
      >
        <X size={14} />
      </button>
    </div>
  );
  return (
    <div
      className={`app-shell ${mobileNav ? "mobile-nav-open" : ""} ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}
    >
      {mobileNav && (
        <button
          aria-label="Close navigation"
          className="mobile-scrim"
          onClick={() => setMobileNav(false)}
        />
      )}
      <aside
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("button:not(.more-nav)"))
            setMobileNav(false);
        }}
        className="sidebar"
        style={{ width: sidebarCollapsed ? 76 : sidebarWidth }}
      >
        <div className="traffic-space" data-tauri-drag-region />
        <div className="brand-row">
          <Mark />
          <span>Desynced</span>
          <button
            className="icon-button"
            aria-label={
              sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"
            }
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen size={16} />
            ) : (
              <PanelLeftClose size={16} />
            )}
          </button>
        </div>
        <button
          className="new-session-button"
          onClick={newSession}
          title="New chat"
        >
          <Plus size={18} />
          <span>New chat</span>
          <kbd>{data.hostPlatform === "windows" ? "Ctrl" : "⌘"} N</kbd>
        </button>
        <button
          className="sidebar-search"
          onClick={() => setSearch("")}
          title="Search"
        >
          <Search size={15} />
          <span>Search</span>
          <kbd>{data.hostPlatform === "windows" ? "Ctrl" : "⌘"} K</kbd>
        </button>
        <div className="sidebar-history-scroll">
          <nav className="main-nav">
            {navigation
              .filter(
                (n) =>
                  ["chats", "projects", "changes"].includes(n.id) ||
                  moreNav ||
                  sidebarCollapsed,
              )
              .map((n) => (
                <button
                  key={n.id}
                  className={
                    page === n.id || (page === "chat" && n.id === "chats")
                      ? "selected"
                      : ""
                  }
                  onClick={() => setPage(n.id)}
                  title={n.name}
                >
                  <n.icon size={18} />
                  <span>{n.name}</span>
                  {n.id === "changes" && pending > 0 && <b>{pending}</b>}
                  {n.id === "agents" &&
                    data.sessions.some((s) => isRunning(s.status)) && (
                      <span className="status-dot running" />
                    )}
                </button>
              ))}
            {!remote && !sidebarCollapsed && (
              <button
                className="more-nav"
                aria-expanded={moreNav}
                onClick={() => setMoreNav(!moreNav)}
              >
                <Ellipsis size={18} />
                <span>{moreNav ? "Fewer tools" : "More tools"}</span>
              </button>
            )}
          </nav>
          <div className="sidebar-divider" />
          <div className="recent-heading">
            <span>Chats</span>
            {native && (
              <button
                className="icon-button import-chat"
                aria-label="Import chat"
                title="Import chat"
                disabled={openingFile}
                onClick={() => void importChat()}
              >
                {openingFile ? <Busy /> : <Upload size={13} />}
              </button>
            )}
            <button
              className="icon-button"
              aria-label="New chat"
              onClick={newSession}
            >
              <Plus size={13} />
            </button>
          </div>
          <div className="recent-list native-recent-list">
            {recentSessions.length ? (
              recentSessions.map((s) => (
                <div
                  key={s.id}
                  className={`recent-session ${s.id === sessionId && page === "chat" ? "selected" : ""}`}
                >
                  <button
                    className="recent-select"
                    onClick={() => selectSession(s)}
                    title={s.title}
                  >
                    {isRunning(s.status) ? (
                      <span className="status-dot running" />
                    ) : (
                      <MessageSquare size={13} />
                    )}
                    <span>{s.title}</span>
                  </button>
                  {!remote && (
                    <button
                      className="session-menu-button"
                      aria-label={`Options for ${s.title}`}
                      onClick={() => setOpenMenu(openMenu === s.id ? "" : s.id)}
                    >
                      <Ellipsis size={15} />
                    </button>
                  )}
                  {openMenu === s.id && (
                    <div className="session-menu">
                      <button
                        onClick={() => {
                          setRenaming(s);
                          setRename(s.title);
                          setOpenMenu("");
                        }}
                      >
                        <Pencil size={13} />
                        Rename
                      </button>
                      {native && (
                        <button
                          disabled={isRunning(s.status)}
                          onClick={() => {
                            setOpenMenu("");
                            setTransfer(s);
                          }}
                        >
                          <Download size={13} /> Export chat
                        </button>
                      )}
                      <button
                        disabled={isRunning(s.status)}
                        onClick={() => {
                          setDeleting(s);
                          setOpenMenu("");
                        }}
                      >
                        <Trash2 size={13} />
                        Delete
                      </button>
                    </div>
                  )}
                </div>
              ))
            ) : (
              <p className="recent-empty">
                No sessions yet.
                <br />
              </p>
            )}
          </div>
          {!remote && (
            <ExternalChatSidebar
              chats={data.externalChats || []}
              error={externalError}
              onOpen={openExternal}
              onViewAll={() => {
                if (attachmentCountRef.current > 0) {
                  canOpenExternal();
                  return;
                }
                setPage("chats");
                setExternalFocusRequest((n) => n + 1);
              }}
            />
          )}
        </div>
        <div className="sidebar-bottom">
          {remote ? (
            <button
              className="sidebar-settings"
              onClick={() => {
                void phoneRequest("logout", {})
                  .then(() =>
                    window.dispatchEvent(new Event("dispatch-unpaired")),
                  )
                  .catch((e) => notify(String(e), true));
              }}
            >
              <PanelLeftClose size={16} />
              <span>Disconnect</span>
            </button>
          ) : (
            <>
              <button
                className={`sidebar-settings ${page === "settings" ? "selected" : ""}`}
                onClick={() => setPage("settings")}
                title="Settings"
              >
                <Settings size={18} />
                <span>Settings</span>
              </button>
              <button
                className="workspace-button"
                onClick={() => setPage("projects")}
                title="Manage projects"
              >
                <span className="workspace-avatar">
                  {project ? project.name[0].toUpperCase() : "L"}
                </span>
                <span>
                  <strong>{project?.name || "Local workspace"}</strong>
                  <small>
                    {native ? "On your machine" : "Browser preview"}
                  </small>
                </span>
                <ChevronDown size={14} />
              </button>
            </>
          )}
        </div>
        {!sidebarCollapsed && (
          <div
            className="resize-handle sidebar-resize"
            role="separator"
            aria-label="Resize sidebar"
            aria-orientation="vertical"
            tabIndex={0}
            onPointerDown={(e) => resize(e, "sidebar")}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight")
                setSidebarWidth((w) => Math.min(340, w + 10));
              if (e.key === "ArrowLeft")
                setSidebarWidth((w) => Math.max(210, w - 10));
            }}
          />
        )}
      </aside>
      <main className="main-area">
        <header className="topbar" data-tauri-drag-region>
          <button
            className="icon-button mobile-nav-toggle"
            aria-label="Open navigation"
            onClick={() => setMobileNav(true)}
          >
            <PanelLeftOpen size={18} />
          </button>
          <div className="breadcrumbs">
            <span>{project?.name || "Workspace"}</span>
            <ChevronRight size={12} />
            <strong>{header}</strong>
            {session && page === "chat" && isRunning(session.status) && (
              <span className="status-dot running" />
            )}
          </div>
          <div className="topbar-actions">
            {remote && <span className="dispatch-label">Dispatch</span>}
            {page === "chat" && (
              <>
                <button
                  className="icon-button"
                  aria-label={
                    activityOpen
                      ? "Hide session context"
                      : "Show session context"
                  }
                  aria-expanded={activityOpen}
                  aria-controls="session-context"
                  onClick={() => setActivityOpen(!activityOpen)}
                >
                  {activityOpen ? (
                    <PanelRightClose size={17} />
                  ) : (
                    <PanelRightOpen size={17} />
                  )}
                </button>
              </>
            )}
            <button
              className="icon-button"
              aria-label="Search commands"
              onClick={() => setSearch("")}
            >
              <Search size={17} />
            </button>
          </div>
        </header>
        <div className="main-body">
          {booting ? (
            <div className="boot-state">
              <Mark />
              <Busy>Opening your workspace…</Busy>
            </div>
          ) : (
            <>
              <div className="content-area">
                {page === "chat" && (
                  <Chat
                    openContext={() => setActivityOpen(true)}
                    data={data}
                    refresh={refresh}
                    project={project}
                    session={session}
                    messages={messages}
                    streaming={streams[sessionId] || ""}
                    events={currentEvents}
                    draft={draft}
                    setDraft={setDraft}
                    send={send}
                    cancel={() =>
                      api("agent.cancel", { id: sessionId }).catch((e) =>
                        notify(String(e), true),
                      )
                    }
                    addProject={() => void addProject()}
                    chooseProject={setProjectId}
                    executionTarget={executionTarget}
                    chooseExecutionTarget={setExecutionTarget}
                    enabledSkills={enabledSkills}
                    chooseSkills={async (ids) => {
                      if (session) {
                        const updated = await api<Session>("session.update", {
                          id: session.id,
                          enabledSkills: ids,
                        });
                        setData((d) => ({
                          ...d,
                          sessions: d.sessions.map((s) =>
                            s.id === updated.id ? updated : s,
                          ),
                        }));
                      }
                      setEnabledSkills(ids);
                    }}
                    providerId={providerId}
                    chooseProvider={(id) => void chooseProvider(id)}
                    reasoningEffort={
                      session ? session.reasoningEffort : draftEffort
                    }
                    chooseEffort={async (reasoningEffort) => {
                      if (!session) {
                        setDraftEffort(
                          reasoningEffort === "default"
                            ? null
                            : {
                                provider: providerId,
                                model: draftModel,
                                level: reasoningEffort,
                              },
                        );
                        return;
                      }
                      const updated = await api<Session>("chat.effort", {
                        id: session.id,
                        reasoningEffort,
                      });
                      setData((d) => ({
                        ...d,
                        sessions: d.sessions.map((s) =>
                          s.id === updated.id ? updated : s,
                        ),
                      }));
                    }}
                    choosePermission={async (mode) => {
                      await api("settings.permission", { mode });
                      setData((d) => ({ ...d, permissionMode: mode }));
                      notify("Permissions updated for the next agent run.");
                    }}
                    settings={() => setPage("settings")}
                    changes={() => setPage("changes")}
                    notify={notify}
                    controls={controls[sessionId]}
                    manageMcp={() => setPage("mcp")}
                    newChat={newSession}
                    compact={async () => {
                      const sid = sessionId;
                      const result = await api<{
                        compacted: boolean;
                        reason?: string;
                        beforeTokens?: number;
                        afterTokens?: number;
                        controls: ChatControls;
                      }>("chat.compact", { id: sid });
                      setControls((old) => ({
                        ...old,
                        [sid]: result.controls,
                      }));
                      await refresh();
                      return result;
                    }}
                    historyChanged={async (branch) => {
                      await refresh();
                      if (branch) selectSession(branch);
                      setHistoryRevision((n) => n + 1);
                    }}
                    queueAction={async (item, action) => {
                      const sid = sessionId;
                      const next = await api<ChatControls>("chat.queue", {
                        id: sid,
                        item,
                        action,
                      });
                      setControls((old) => ({ ...old, [sid]: next }));
                    }}
                    notification={showNoticeInChat ? notification : null}
                    onAttachmentsChange={attachmentsChanged}
                  />
                )}
                {page === "settings" && <SettingsPage {...shared} />}{" "}
                {page === "changes" && (
                  <Changes {...shared} projectId={projectId} />
                )}{" "}
                {page === "projects" && (
                  <Projects
                    {...shared}
                    add={() => void addProject()}
                    select={(p) => {
                      setProjectId(p.id);
                      newSession();
                    }}
                  />
                )}{" "}
                {page === "agents" && (
                  <Agents
                    {...shared}
                    select={selectSession}
                    create={newSession}
                  />
                )}{" "}
                {page === "mcp" && <MCP {...shared} />}{" "}
                {page === "skills" && <Knowledge notify={notify} />}{" "}
                {page === "tools" && (
                  <Workbench
                    data={data}
                    notify={notify}
                    onUse={(prompt, targetProject) => {
                      if (draft.trim()) {
                        notify(
                          "You have an unsent message. Send or clear it before preparing a workflow.",
                          true,
                        );
                        return;
                      }
                      if (
                        targetProject &&
                        !data.projects.some((p) => p.id === targetProject)
                      ) {
                        notify(
                          "This workflow's project is unavailable. Edit its project first.",
                          true,
                        );
                        return;
                      }
                      newSession();
                      if (targetProject) {
                        if (targetProject !== projectId) {
                          setExecutionTarget("");
                          setEnabledSkills([]);
                        }
                        setProjectId(targetProject);
                      }
                      setDraft(prompt);
                    }}
                  />
                )}
                {page === "chats" && (
                  <div className="page">
                    <div className="page-heading">
                      <div>
                        <h1>Desynced chats</h1>
                      </div>
                      {native && (
                        <button
                          className="button import-chat"
                          disabled={openingFile}
                          onClick={() => void importChat()}
                        >
                          <Upload size={15} /> Import chat
                        </button>
                      )}
                      <button className="button primary" onClick={newSession}>
                        <Plus size={16} />
                        New chat
                      </button>
                    </div>
                    {data.sessions.length ? (
                      <div className="chat-list">
                        {[...data.sessions].reverse().map((s) => (
                          <div className="chat-file-row" key={s.id}>
                            <button onClick={() => selectSession(s)}>
                              <span className="chat-list-icon">
                                <MessageSquare size={19} />
                              </span>
                              <span>
                                <strong>{s.title}</strong>
                                <small>
                                  {
                                    data.projects.find(
                                      (p) => p.id === s.projectId,
                                    )?.name
                                  }{" "}
                                  · {s.model}
                                </small>
                              </span>
                              <Badge>{s.status}</Badge>
                              <time>{relativeTime(s.createdAt)}</time>
                              <ChevronRight size={15} />
                            </button>
                            {native && (
                              <button
                                className="icon-button"
                                disabled={isRunning(s.status)}
                                title="Export chat"
                                aria-label={`Export ${s.title}`}
                                onClick={() => setTransfer(s)}
                              >
                                <Download size={15} />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <Empty
                        icon={<MessageSquare size={28} />}
                        title="No chats yet"
                        body=""
                        action={
                          <button className="button" onClick={newSession}>
                            <Plus size={15} />
                            Start your first session
                          </button>
                        }
                      />
                    )}
                    {!remote && (
                      <ExternalChatsSection
                        chats={data.externalChats || []}
                        onOpen={openExternal}
                        onRefresh={() => void refreshExternal()}
                        busy={externalRefreshing}
                        error={externalError}
                      />
                    )}
                  </div>
                )}
              </div>
              {page === "chat" && activityOpen && (
                <aside
                  id="session-context"
                  aria-label="Session context"
                  className="activity-panel"
                  style={{ width: activityWidth }}
                >
                  <div
                    className="resize-handle activity-resize"
                    role="separator"
                    aria-label="Resize activity panel"
                    aria-orientation="vertical"
                    tabIndex={0}
                    onPointerDown={(e) => resize(e, "activity")}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowLeft")
                        setActivityWidth((w) => Math.min(420, w + 10));
                      if (e.key === "ArrowRight")
                        setActivityWidth((w) => Math.max(250, w - 10));
                    }}
                  />
                  <button
                    className="context-close icon-button"
                    aria-label="Close context"
                    onClick={() => setActivityOpen(false)}
                  >
                    <X size={16} />
                  </button>
                  <Activity
                    providerId={providerId}
                    messages={messages}
                    executionTarget={executionTarget}
                    enabledSkills={enabledSkills}
                    data={data}
                    project={project}
                    session={session}
                    events={currentEvents}
                  />
                </aside>
              )}
            </>
          )}
        </div>
      </main>
      {transfer && (
        <ChatTransfer
          item={transfer}
          data={data}
          currentProject={projectId}
          currentProvider={providerId}
          close={() => setTransfer(null)}
          refresh={refresh}
          notify={notify}
          onImport={(chat) => {
            if (canOpenExternal()) selectSession(chat);
          }}
        />
      )}
      {externalPreview && (
        <ExternalChatDialog
          key={externalPreview.id}
          chat={externalPreview}
          data={data}
          currentProjectId={projectId}
          currentProviderId={providerId}
          close={() => setExternalPreview(null)}
          canContinue={canOpenExternal}
          refresh={refresh}
          onContinue={(copied) => {
            if (!canOpenExternal()) return;
            setExternalPreview(null);
            selectSession(copied);
          }}
        />
      )}
      {!showNoticeInChat && notification}
      {approval && (
        <Modal
          title="Your approval is needed"
          subtitle={`Agent: ${data.sessions.find((s) => s.id === approval.sessionId)?.title || approval.sessionId}`}
          close={() => void resolveApproval(false)}
          wide
        >
          <div className="form">
            <div className="approval-tool">
              <span>
                {approval.tool === "web_search" ? (
                  <Search size={20} />
                ) : (
                  <TerminalSquare size={20} />
                )}
              </span>
              <div>
                <strong>
                  <ToolLabel name={approval.tool} />
                </strong>
                <p>
                  {approval.tool === "web_search"
                    ? "Sends this query to Exa for a public web search."
                    : approval.tool === "execute_command"
                      ? "Runs on your computer outside an OS sandbox."
                      : approval.tool.startsWith("mcp__")
                        ? "Uses an external MCP server with its own access."
                        : "Changes files in the selected workspace."}
                </p>
              </div>
            </div>
            <pre className="approval-arguments">
              {JSON.stringify(approval.arguments, null, 2)}
            </pre>
            <p className="fineprint">
              {approval.tool === "web_search"
                ? "Check for private information. Approval applies only to this search."
                : "Approval applies only to this tool call. Review paths, commands and content before continuing."}
            </p>
            <div className="modal-actions">
              <button
                className="button"
                disabled={!!approvalBusy}
                onClick={() => void resolveApproval(false)}
              >
                Deny
              </button>
              <button
                className="button primary"
                disabled={!!approvalBusy}
                onClick={() => void resolveApproval(true)}
              >
                {approvalBusy ? <Busy /> : <ShieldCheck size={15} />}Approve
                once
              </button>
            </div>
          </div>
        </Modal>
      )}
      {search !== null && (
        <Modal title="Jump to anything" close={() => setSearch(null)}>
          <div className="command-search">
            <Search size={18} />
            <input
              aria-label="Search commands and sessions"
              autoFocus
              placeholder="Search sessions or commands…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <kbd>ESC</kbd>
          </div>
          <div className="command-results">
            <div className="eyebrow">COMMANDS</div>
            {commands.map((c) => (
              <button
                key={c.name}
                onClick={() => {
                  c.action();
                  setSearch(null);
                }}
              >
                <c.icon size={16} />
                <span>{c.name}</span>
                <kbd>↵</kbd>
              </button>
            ))}
            <div className="eyebrow">SESSIONS</div>
            {data.sessions
              .filter((s) =>
                s.title.toLowerCase().includes(search.toLowerCase()),
              )
              .slice(-10)
              .reverse()
              .map((s) => (
                <button
                  key={s.id}
                  onClick={() => {
                    selectSession(s);
                    setSearch(null);
                  }}
                >
                  <MessageSquare size={16} />
                  <span>{s.title}</span>
                  <Badge>{s.status}</Badge>
                </button>
              ))}
          </div>
        </Modal>
      )}
      {renaming && (
        <Modal title="Rename session" close={() => setRenaming(null)}>
          <form
            className="form"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api("session.update", { id: renaming.id, title: rename });
                setRenaming(null);
                await refresh();
              } catch (e) {
                notify(String(e), true);
              }
            }}
          >
            <label>
              Session name
              <input
                required
                value={rename}
                onChange={(e) => setRename(e.target.value)}
              />
            </label>
            <div className="modal-actions">
              <button className="button primary">Save name</button>
            </div>
          </form>
        </Modal>
      )}
      {deleting && (
        <Modal title="Delete this session?" close={() => setDeleting(null)}>
          <div className="form">
            <p>
              “{deleting.title}” and its conversation history will be deleted.
              Review pending file changes first.
            </p>
            <div className="modal-actions">
              <button className="button" onClick={() => setDeleting(null)}>
                Keep session
              </button>
              <button
                className="button danger"
                onClick={async () => {
                  try {
                    await api("session.delete", { id: deleting.id });
                    if (sessionId === deleting.id) newSession();
                    setDeleting(null);
                    await refresh();
                    notify("Session deleted.");
                  } catch (e) {
                    notify(String(e), true);
                  }
                }}
              >
                <Trash2 size={14} />
                Delete session
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
