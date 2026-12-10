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
  X,
  Ellipsis,
  Pencil,
  Trash2,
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
const navigation: { id: Page; name: string; icon: typeof MessageSquare }[] = [
  { id: "chats", name: "Chats", icon: MessageSquare },
  { id: "projects", name: "Projects", icon: FolderOpen },
  { id: "agents", name: "Agents", icon: Bot },
  { id: "changes", name: "Changes", icon: GitCompareArrows },
  { id: "mcp", name: "MCP servers", icon: Network },
  { id: "skills", name: "Skills & knowledge", icon: BookOpen },
  { id: "tools", name: "Tools", icon: Bug },
];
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
    [booting, setBooting] = useState(native),
    [approvalBusy, setApprovalBusy] = useState("");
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
      () => localStorage.getItem("desynced.activityOpen") !== "false",
    ),
    [sidebarWidth, setSidebarWidth] = useState(
      () => Number(localStorage.getItem("desynced.sidebarWidth")) || 248,
    ),
    [activityWidth, setActivityWidth] = useState(
      () => Number(localStorage.getItem("desynced.activityWidth")) || 290,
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
    if (!native) return;
    const state = await api<Bootstrap>("bootstrap");
    setData(state);
    setProjectId((p) => p || state.projects[0]?.id || "");
    setProviderId((p) => p || state.providers[0]?.config.id || "");
  }, []);
  useEffect(() => {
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
      void refresh();
    });
    return () => {
      void pending.then((stop) => stop());
    };
  }, [refresh]);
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
  const savedExternalError = formatExternalErrors(data.externalChatErrors || []);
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
    const promise = listen<AgentEvent>("agent-event", ({ payload: e }) => {
      if (disposed) return;
      if (e.kind === "dispatchChanged") {
        void refresh().catch((x) => notify(String(x), true));
        return;
      }
      if (e.kind === "delta") {
        setStreams((s) => ({
          ...s,
          [e.sessionId]: (s[e.sessionId] || "") + String(e.data.text || ""),
        }));
        return;
      }
      setEvents((all) => ({
        ...all,
        [e.sessionId]: [...(all[e.sessionId] || []), e].slice(-500),
      }));
      if (e.kind === "message") {
        const m = e.data as unknown as Message;
        if (m.role === "assistant")
          setStreams((s) => ({ ...s, [e.sessionId]: "" }));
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
          setStreams((s) => ({ ...s, [e.sessionId]: "" }));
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
        setData((d) => ({
          ...d,
          changes: [...d.changes.filter((x) => x.id !== c.id), c],
        }));
      }
      if (e.kind === "error") notify(String(e.data.message), true);
    });
    return () => {
      disposed = true;
      void promise.then((unlisten) => unlisten());
    };
  }, [refresh, notify]);
  useEffect(() => {
    if (!sessionId || !native) {
      setMessages([]);
      return;
    }
    let active = true;
    Promise.all([
      api<Message[]>("session.messages", { id: sessionId }),
      api<AgentEvent[]>("session.events", { id: sessionId }),
    ])
      .then(([ms, es]) => {
        if (active) {
          setMessages(ms);
          setEvents((all) => ({ ...all, [sessionId]: es }));
        }
      })
      .catch((e) => notify(String(e), true));
    return () => {
      active = false;
    };
  }, [sessionId, notify]);
  useEffect(() => {
    localStorage.setItem("desynced.sidebarCollapsed", String(sidebarCollapsed));
    localStorage.setItem("desynced.activityOpen", String(activityOpen));
    localStorage.setItem("desynced.sidebarWidth", String(sidebarWidth));
    localStorage.setItem("desynced.activityWidth", String(activityWidth));
  }, [sidebarCollapsed, activityOpen, sidebarWidth, activityWidth]);
  const newSession = useCallback(() => {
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
  const selectSession = (s: Session) => {
    setSessionId(s.id);
    setProjectId(s.projectId);
    setProviderId(s.providerId);
    setPage("chat");
    setOpenMenu("");
  };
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
  const send = async (prompt: string): Promise<boolean> => {
    try {
      if (!project) {
        notify("Open a project folder before starting an agent.", true);
        return false;
      }
      let current = session;
      if (!current) {
        const provider = data.providers.find((p) => p.config.id === providerId);
        if (!provider?.hasKey) {
          notify("Add a provider API key in Settings to start an agent.", true);
          setPage("settings");
          return false;
        }
        current = await api<Session>("session.create", {
          projectId: project.id,
          providerId,
          executionTarget: executionTarget || null,
          enabledSkills,
        });
        current = await api<Session>("session.update", {
          id: current.id,
          title: prompt.split("\n")[0].slice(0, 60),
        });
        setData((d) => ({ ...d, sessions: [...d.sessions, current!] }));
        currentRef.current = current.id;
        setSessionId(current.id);
      }
      await api("agent.start", { id: current.id, prompt });
      setData((d) => ({
        ...d,
        sessions: d.sessions.map((s) =>
          s.id === current!.id ? { ...s, status: "running" } : s,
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
      ? session?.title || "New session"
      : page === "settings"
        ? "Settings"
        : navigation.find((n) => n.id === page)?.name || "Workspace";
  const commands = [
    { name: "New session", action: newSession, icon: Plus },
    {
      name: "Open a project",
      action: () => void addProject(),
      icon: FolderOpen,
    },
    ...navigation.map((n) => ({
      name: n.name,
      action: () => setPage(n.id),
      icon: n.icon,
    })),
    {
      name: "Model provider settings",
      action: () => setPage("settings"),
      icon: Settings,
    },
  ].filter((c) => c.name.toLowerCase().includes((search || "").toLowerCase()));
  const approval = approvals[0];
  return (
    <div className={`app-shell ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}>
      <aside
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
          title="New session"
        >
          <Plus size={18} />
          <span>New session</span>
          <kbd>⌘ N</kbd>
        </button>
        <button
          className="sidebar-search"
          onClick={() => setSearch("")}
          title="Search"
        >
          <Search size={15} />
          <span>Search anything</span>
          <kbd>⌘ K</kbd>
        </button>
        <div className="sidebar-history-scroll">
          <nav className="main-nav">
            {navigation.map((n) => (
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
          </nav>
          <div className="sidebar-divider" />
          <div className="recent-heading">
            <span>DESYNCED CHATS</span>
            <button
              className="icon-button"
              aria-label="New session"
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
                  <button
                    className="session-menu-button"
                    aria-label={`Options for ${s.title}`}
                    onClick={() => setOpenMenu(openMenu === s.id ? "" : s.id)}
                  >
                    <Ellipsis size={15} />
                  </button>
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
        </div>
        <div className="sidebar-bottom">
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
              <small>{native ? "On your machine" : "Browser preview"}</small>
            </span>
            <ChevronDown size={14} />
          </button>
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
          <div className="breadcrumbs">
            <span>{project?.name || "Workspace"}</span>
            <ChevronRight size={12} />
            <strong>{header}</strong>
            {session && page === "chat" && isRunning(session.status) && (
              <span className="status-dot running" />
            )}
          </div>
          <div className="topbar-actions">
            {!native && <Badge>Desktop preview</Badge>}
            {page === "chat" && (
              <>
                <span className="topbar-local">
                  <span className="local-indicator" />
                  Local workspace
                </span>
                <span className="topbar-separator" />
                <button
                  className="icon-button"
                  aria-label={
                    activityOpen
                      ? "Hide session context"
                      : "Show session context"
                  }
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
                    choosePermission={async (mode) => {
                      await api("settings.permission", { mode });
                      setData((d) => ({ ...d, permissionMode: mode }));
                      notify("Permissions updated for the next agent run.");
                    }}
                    settings={() => setPage("settings")}
                    changes={() => setPage("changes")}
                    notify={notify}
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
                        <p>Conversations saved in Desynced.</p>
                      </div>
                      <button className="button primary" onClick={newSession}>
                        <Plus size={16} />
                        New session
                      </button>
                    </div>
                    {data.sessions.length ? (
                      <div className="chat-list">
                        {[...data.sessions].reverse().map((s) => (
                          <button key={s.id} onClick={() => selectSession(s)}>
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
                        ))}
                      </div>
                    ) : (
                      <Empty
                        icon={<MessageSquare size={28} />}
                        title="A conversation can change everything"
                        body="Your sessions are saved locally, ready for you to pick up where you left off."
                        action={
                          <button className="button" onClick={newSession}>
                            <Plus size={15} />
                            Start your first session
                          </button>
                        }
                      />
                    )}
                    <ExternalChatsSection
                      chats={data.externalChats || []}
                      onOpen={openExternal}
                      onRefresh={() => void refreshExternal()}
                      busy={externalRefreshing}
                      error={externalError}
                    />
                  </div>
                )}
              </div>
              {page === "chat" && activityOpen && (
                <aside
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
                  <Activity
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
      {toast && (
        <div
          className={`toast ${toast.error ? "error" : ""}`}
          role={toast.error ? "alert" : "status"}
        >
          {toast.error ? <ShieldCheck size={17} /> : <Check size={17} />}
          <span>{toast.text}</span>
          <button
            className="icon-button"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
          >
            <X size={14} />
          </button>
        </div>
      )}
      {approval && (
        <Modal
          title="Your approval is needed"
          subtitle={`Agent: ${data.sessions.find((s) => s.id === approval.sessionId)?.title || approval.sessionId}`}
          close={() => {
            if (!approvalBusy) {
              setApprovalBusy(approval.id);
              api("approval.resolve", { id: approval.id, approved: false })
                .catch((e) => notify(String(e), true))
                .finally(() => setApprovalBusy(""));
            }
          }}
          wide
        >
          <div className="form">
            <div className="approval-tool">
              <span>
                <TerminalSquare size={20} />
              </span>
              <div>
                <strong>{approval.tool.replaceAll("_", " ")}</strong>
                <p>
                  {["execute_command"].includes(approval.tool)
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
              Approval applies only to this tool call. Review paths, commands
              and content before continuing.
            </p>
            <div className="modal-actions">
              <button
                className="button"
                disabled={!!approvalBusy}
                onClick={() => {
                  setApprovalBusy(approval.id);
                  api("approval.resolve", { id: approval.id, approved: false })
                    .catch((e) => notify(String(e), true))
                    .finally(() => setApprovalBusy(""));
                }}
              >
                Deny
              </button>
              <button
                className="button primary"
                disabled={!!approvalBusy}
                onClick={() => {
                  setApprovalBusy(approval.id);
                  api("approval.resolve", { id: approval.id, approved: true })
                    .catch((e) => notify(String(e), true))
                    .finally(() => setApprovalBusy(""));
                }}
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
