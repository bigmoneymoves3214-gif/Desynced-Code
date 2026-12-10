import { RepositoryMap } from "./CodeIntelligence";
import { ProjectGuidance } from "./Instructions";
import { UnknownCheatsIcon } from "./McpBrand";
import { Choice } from "./Choice";
import { useEffect, useState } from "react";
import {
  FolderOpen,
  Plus,
  GitBranch,
  GitFork,
  Bot,
  Square,
  ArrowUpRight,
  Network,
  ScanLine,
  Plug,
  Unplug,
  Trash2,
  BookOpen,
  Search,
  Upload,
  FileText,
  Check,
  GitCommitHorizontal,
  ShieldCheck,
  TerminalSquare,
  X,
  Settings2,
} from "../lib/icons";
import {
  api,
  chooseDocument,
  isRunning,
  native,
  relativeTime,
} from "../lib/api";
import type {
  Bootstrap,
  Project,
  Session,
  ServerConfig,
  Skill,
  ToolSchema,
} from "../lib/types";
import { Modal, Empty, Badge, Busy } from "./ui";
import { Markdown } from "./Markdown";
type Shared = {
  data: Bootstrap;
  refresh: () => Promise<void>;
  notify: (m: string, error?: boolean) => void;
};
export function Projects({
  data,
  add,
  select,
  notify,
  refresh,
}: Shared & { add: () => void; select: (p: Project) => void }) {
  const [details, setDetails] = useState<Project | null>(null),
    [git, setGit] = useState(""),
    [instructions, setInstructions] = useState(""),
    [busy, setBusy] = useState(""),
    [path, setPath] = useState(""),
    [commit, setCommit] = useState("");
  const inspect = async (p: Project) => {
    setDetails(p);
    setGit("Loading repository status…");
    try {
      const [status, inst] = await Promise.allSettled([
        api<string>("git.run", { projectId: p.id, operation: "status" }),
        api<string>("project.instructions", { id: p.id }),
      ]);
      setGit(
        status.status === "fulfilled"
          ? status.value
          : `Git unavailable: ${String(status.reason)}`,
      );
      if (inst.status === "fulfilled") setInstructions(inst.value);
    } catch (e) {
      notify(String(e), true);
    }
  };
  const operation = async (op: string) => {
    if (!details) return;
    setBusy(op);
    try {
      if (op === "instructions") {
        await api("project.instructions", {
          id: details.id,
          value: instructions,
        });
        notify("Project instructions saved.");
      } else if (op === "worktree") {
        const p = await api<Project>("git.worktree", { projectId: details.id });
        await refresh();
        select(p);
        notify("Isolated Git worktree created and selected.");
        setDetails(null);
      } else {
        const output = await api<string>("git.run", {
          projectId: details.id,
          operation: op,
          path,
          message: commit,
        });
        setGit(output || `${op} completed.`);
        if (op === "commit") setCommit("");
      }
    } catch (e) {
      notify(String(e), true);
    } finally {
      setBusy("");
    }
  };
  return (
    <div className="page">
      <div className="page-heading">
        <div>
          <h1>Projects</h1>
          <p>Local workspaces and isolated worktrees.</p>
        </div>
        <button className="button primary" onClick={add}>
          <Plus size={16} />
          Open project
        </button>
      </div>
      {data.projects.length ? (
        <div className="project-grid">
          {data.projects.map((p) => (
            <article key={p.id} className="project-card">
              <span className="project-icon">
                <FolderOpen size={22} />
              </span>
              <h3>{p.name}</h3>
              <p className="mono" title={p.path}>
                {p.path}
              </p>
              <div className="project-meta">
                <span>
                  {data.sessions.filter((s) => s.projectId === p.id).length}{" "}
                  sessions
                </span>
                <span>
                  {
                    data.sessions.filter(
                      (s) => s.projectId === p.id && isRunning(s.status),
                    ).length
                  }{" "}
                  active
                </span>
              </div>
              <footer>
                <button className="button" onClick={() => select(p)}>
                  Use workspace
                  <ArrowUpRight size={14} />
                </button>
                <button
                  className="icon-button"
                  aria-label={`Configure ${p.name}`}
                  onClick={() => void inspect(p)}
                >
                  <Settings2 size={17} />
                </button>
              </footer>
            </article>
          ))}
        </div>
      ) : (
        <Empty
          icon={<FolderOpen size={28} />}
          title="Your next project starts here"
          body="Connect a local folder. Desynced keeps its conversations, instructions and agent activity together."
          action={
            <button className="button" onClick={add}>
              <Plus size={15} />
              Choose a folder
            </button>
          }
        />
      )}
      {details && (
        <Modal
          title={details.name}
          subtitle={details.path}
          close={() => setDetails(null)}
          wide
        >
          <div className="form">
            <div className="section-title">
              <GitBranch size={17} />
              <h3>Repository</h3>
              <div className="spacer" />
              <button
                className="button"
                disabled={!!busy}
                onClick={() => operation("worktree")}
              >
                <GitFork size={14} />
                Create agent worktree
              </button>
            </div>
            <div className="tabs compact">
              {["status", "history", "diff"].map((op) => (
                <button
                  key={op}
                  disabled={!!busy}
                  onClick={() => operation(op)}
                >
                  {op}
                </button>
              ))}
            </div>
            <pre className="git-output">{git || "No output."}</pre>
            <div className="inline-form">
              <input
                placeholder="Relative file path to stage / unstage"
                value={path}
                onChange={(e) => setPath(e.target.value)}
              />
              <button
                className="button"
                disabled={!!busy || !path}
                onClick={() => operation("stage")}
              >
                Stage
              </button>
              <button
                className="button"
                disabled={!!busy || !path}
                onClick={() => operation("unstage")}
              >
                Unstage
              </button>
            </div>
            <div className="inline-form">
              <input
                placeholder="Commit message · commits staged changes"
                value={commit}
                onChange={(e) => setCommit(e.target.value)}
              />
              <button
                className="button"
                disabled={!!busy || !commit.trim()}
                onClick={() => operation("commit")}
              >
                <GitCommitHorizontal size={14} />
                Commit
              </button>
            </div>
            <div className="form-section">
              <label>
                Project instructions
                <textarea
                  rows={6}
                  maxLength={16000}
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  placeholder="Build commands, coding conventions and project-specific guidance…"
                />
              </label>
              <p className="fineprint">
                Applied on the next run, including existing chats. These
                override repository guidance and global defaults. AGENTS.md is
                also loaded automatically.
              </p>
              <button
                className="button primary"
                disabled={!!busy}
                onClick={() => operation("instructions")}
              >
                {busy === "instructions" ? <Busy /> : <Check size={14} />}Save
                instructions
              </button>
              <ProjectGuidance id={details.id} />
              <RepositoryMap key={details.id} id={details.id} notify={notify} />
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
export function Agents({
  data,
  select,
  create,
  notify,
}: Shared & { select: (s: Session) => void; create: () => void }) {
  const [filter, setFilter] = useState("all");
  const sessions = [...data.sessions]
    .reverse()
    .filter(
      (s) =>
        filter === "all" ||
        (filter === "active" ? isRunning(s.status) : s.status === filter),
    );
  return (
    <div className="page">
      <div className="page-heading">
        <div>
          <h1>Agent sessions</h1>
          <p>Each session has its own model, task and execution context.</p>
        </div>
        <button className="button primary" onClick={create}>
          <Plus size={16} />
          New agent
        </button>
      </div>
      <div className="metric-strip">
        <div>
          <span className="status-dot running" />
          <strong>
            {data.sessions.filter((s) => isRunning(s.status)).length}
          </strong>
          <span>Running</span>
        </div>
        <div>
          <Check size={15} />
          <strong>
            {data.sessions.filter((s) => s.status === "completed").length}
          </strong>
          <span>Completed</span>
        </div>
        <div>
          <X size={15} />
          <strong>
            {data.sessions.filter((s) => s.status === "failed").length}
          </strong>
          <span>Failed</span>
        </div>
        <span className="spacer" />
        <Badge>
          <ShieldCheck size={12} />
          Workspace isolation enforced
        </Badge>
      </div>
      <div className="tabs">
        {["all", "active", "completed", "failed"].map((f) => (
          <button
            key={f}
            className={filter === f ? "selected" : ""}
            onClick={() => setFilter(f)}
          >
            {f[0].toUpperCase() + f.slice(1)}
          </button>
        ))}
      </div>
      {sessions.length ? (
        <div className="agent-list">
          {sessions.map((s) => (
            <article key={s.id} className="agent-card">
              <div
                className={`agent-avatar ${isRunning(s.status) ? "active" : ""}`}
              >
                <Bot size={21} />
              </div>
              <button className="agent-info" onClick={() => select(s)}>
                <strong>{s.title}</strong>
                <span>
                  {data.projects.find((p) => p.id === s.projectId)?.name}{" "}
                  <i>·</i> {s.model}
                </span>
              </button>
              <Badge
                tone={
                  s.status === "completed"
                    ? "green"
                    : s.status === "failed"
                      ? "red"
                      : ""
                }
              >
                {s.status}
              </Badge>
              <span className="muted">{relativeTime(s.createdAt)}</span>
              {isRunning(s.status) && (
                <button
                  className="icon-button danger"
                  aria-label="Stop agent"
                  onClick={() =>
                    api("agent.cancel", { id: s.id }).catch((e) =>
                      notify(String(e), true),
                    )
                  }
                >
                  <Square size={15} />
                </button>
              )}
            </article>
          ))}
        </div>
      ) : (
        <Empty
          icon={<Bot size={28} />}
          title="Room for your next agent"
          body="Start a session in a project. For concurrent tasks on one repository, create separate Git worktrees from Projects."
          action={
            <button className="button" onClick={create}>
              <Plus size={15} />
              Start a session
            </button>
          }
        />
      )}
      <p className="fineprint">
        Agents in separate worktrees can run concurrently. Results can be shared
        explicitly by copying a session summary into another session.
      </p>
    </div>
  );
}
export function MCP({ data, refresh, notify }: Shared) {
  const [editing, setEditing] = useState<ServerConfig | null>(null),
    [args, setArgs] = useState("[]"),
    [token, setToken] = useState(""),
    [tools, setTools] = useState<ToolSchema[]>([]),
    [busy, setBusy] = useState(""),
    [env, setEnv] = useState("{}");
  const [ucStatus, setUcStatus] = useState(
    "Uses your regular Chrome session. Connect Chrome approves access; forum sign-in is only needed if Chrome is signed out.",
  );
  useEffect(() => {
    if (!native) return;
    void refresh();
    const timer = setInterval(() => void refresh(), 15000);
    return () => clearInterval(timer);
  }, []);
  const discover = async () => {
    setBusy("discover");
    try {
      const r = await api<{ configs: number; local: number }>("mcp.discover");
      await refresh();
      notify(
        `Found ${r.configs} configured servers and ${r.local} local HTTP servers.`,
      );
    } catch (e) {
      notify(String(e), true);
    } finally {
      setBusy("");
    }
  };
  const ucAction = async (op: "ucLogin" | "ucStatus") => {
    setBusy("uc-forum");
    try {
      const result = await api<{ content: { text?: string }[] }>(`mcp.${op}`);
      setUcStatus(
        result.content
          .map((c) => c.text || "")
          .join("\n")
          .split("\n")[0],
      );
      await refresh();
    } catch (e) {
      setUcStatus(String(e));
      notify(String(e), true);
    } finally {
      setBusy("");
    }
  };
  const edit = (c?: ServerConfig) => {
    setEditing(
      c
        ? structuredClone(c)
        : {
            id: crypto.randomUUID(),
            name: "",
            transport: "stdio",
            command: "",
            args: [],
            url: "",
            envRefs: {},
            useAuth: false,
            enabled: true,
          },
    );
    setArgs(JSON.stringify(c?.args || [], null, 2));
    setToken("");
    setEnv("{}");
  };
  const action = async (op: string, id: string) => {
    setBusy(id);
    try {
      const result = await api<ToolSchema[]>(`mcp.${op}`, { id });
      if (op === "connect") {
        setTools(result);
        notify(`${result.length} MCP tools discovered.`);
      }
      await refresh();
    } catch (e) {
      notify(String(e), true);
    } finally {
      setBusy("");
    }
  };
  return (
    <div className="page">
      <div className="page-heading">
        <div>
          <h1>MCP servers</h1>
          <p>Local and remote tool servers.</p>
        </div>
        <button
          className="button"
          disabled={!!busy}
          onClick={() => void discover()}
        >
          {busy === "discover" ? <Busy /> : <ScanLine size={15} />}Find local
          MCPs
        </button>
        <button className="button primary" onClick={() => edit()}>
          <Plus size={16} />
          Add server
        </button>
      </div>
      <div className="notice">
        <Network size={19} />
        <div>
          <strong>An open workspace for your tools.</strong>
          <span>
            Detects Claude/Codex configurations and local HTTP MCP endpoints.
            Enabled servers reconnect automatically. Review newly detected
            project commands before connecting. Tool calls follow the selected
            permission mode.
          </span>
        </div>
      </div>
      {data.servers.length ? (
        <div className="server-list">
          {data.servers.map((c) => {
            const connected = data.connectedServers.includes(c.id);
            return (
              <article className="server-card" key={c.id}>
                <div className="server-icon">
                  {c.id === "uc-forum" ? (
                    <UnknownCheatsIcon size={22} />
                  ) : (
                    <Network size={22} />
                  )}
                </div>
                <div className="server-info">
                  <h3>
                    {c.name}
                    {c.builtin && <Badge>Built in</Badge>}
                    <Badge tone={connected ? "green" : ""}>
                      {connected
                        ? "Connected"
                        : c.enabled
                          ? "Disconnected"
                          : "Disabled"}
                    </Badge>
                  </h3>
                  <p className="mono">
                    {c.transport === "stdio"
                      ? `${c.command} ${c.args.join(" ")}`
                      : c.url}
                  </p>
                  <span>
                    {c.transport === "stdio"
                      ? "Local process"
                      : "Streamable HTTP"}{" "}
                    ·{" "}
                    {data.permissionMode === "bypass"
                      ? "Bypass Permissions"
                      : "Tool approvals"}
                  </span>
                  {data.mcpSources?.find((s) => s.id === c.id) && (
                    <p className="fineprint">
                      Detected:{" "}
                      {data.mcpSources.find((s) => s.id === c.id)?.source}
                    </p>
                  )}
                  {data.mcpErrors?.find((s) => s.id === c.id) && (
                    <p className="error-inline">
                      {data.mcpErrors.find((s) => s.id === c.id)?.error}
                    </p>
                  )}
                  {c.id === "uc-forum" && (
                    <p>
                      {busy === c.id
                        ? "Checking your forum session…"
                        : ucStatus}
                    </p>
                  )}
                </div>
                {c.id === "uc-forum" && (
                  <>
                    <button
                      className="button primary"
                      disabled={!!busy}
                      onClick={() => void ucAction("ucLogin")}
                    >
                      Connect Chrome
                    </button>
                    <button
                      className="button"
                      disabled={!!busy}
                      onClick={() => void ucAction("ucStatus")}
                    >
                      Check session
                    </button>
                  </>
                )}
                <button
                  className="button"
                  disabled={!!busy}
                  onClick={() =>
                    action(connected ? "disconnect" : "connect", c.id)
                  }
                >
                  {busy === c.id ? (
                    <Busy />
                  ) : connected ? (
                    <Unplug size={14} />
                  ) : (
                    <Plug size={14} />
                  )}{" "}
                  {connected
                    ? "Disconnect"
                    : c.enabled
                      ? "Connect"
                      : "Enable & connect"}
                </button>
                <button
                  className="icon-button"
                  disabled={c.builtin}
                  aria-label={`Edit ${c.name}`}
                  onClick={() => edit(c)}
                >
                  <Settings2 size={17} />
                </button>
                <button
                  className="icon-button danger"
                  aria-label={`Remove ${c.name}`}
                  disabled={!!busy || c.builtin}
                  onClick={() => action("delete", c.id)}
                >
                  <Trash2 size={16} />
                </button>
              </article>
            );
          })}
        </div>
      ) : (
        <Empty
          icon={<Network size={28} />}
          title="The right tools for your workflow"
          body="Add an MCP server to discover its real tools and make them available in new agent runs."
          action={
            <button className="button" onClick={() => edit()}>
              <Plus size={15} />
              Connect your first server
            </button>
          }
        />
      )}
      {tools.length > 0 && (
        <div className="form-section">
          <h3>Discovered tools</h3>
          {tools.map((t) => (
            <details key={t.name} className="tool-detail">
              <summary>
                <TerminalSquare size={15} />
                {t.name}
              </summary>
              <p>{t.description}</p>
              <pre>{JSON.stringify(t.inputSchema, null, 2)}</pre>
            </details>
          ))}
        </div>
      )}
      {editing && (
        <Modal
          title={
            data.servers.some((c) => c.id === editing.id)
              ? "Configure MCP server"
              : "Add MCP server"
          }
          subtitle="Connecting a stdio server launches its configured executable."
          close={() => setEditing(null)}
          wide
        >
          <form
            className="form"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy("save");
              try {
                const parsed: unknown = JSON.parse(args);
                if (
                  !Array.isArray(parsed) ||
                  parsed.some((x) => typeof x !== "string")
                )
                  throw new Error("Arguments must be a JSON array of strings.");
                const envValues: unknown = JSON.parse(env);
                if (
                  typeof envValues !== "object" ||
                  !envValues ||
                  Array.isArray(envValues) ||
                  Object.values(envValues).some((v) => typeof v !== "string")
                )
                  throw new Error(
                    "Environment secrets must be a JSON object of string values.",
                  );
                await api("mcp.save", {
                  config: { ...editing, args: parsed },
                  token,
                  envValues,
                });
                setToken("");
                setEnv("{}");
                setEditing(null);
                await refresh();
                notify("Server saved. Connect it to discover tools.");
              } catch (e) {
                notify(String(e), true);
              } finally {
                setBusy("");
              }
            }}
          >
            <div className="form-grid">
              <label>
                Server name
                <input
                  required
                  placeholder="My IDA server"
                  value={editing.name}
                  onChange={(e) =>
                    setEditing({ ...editing, name: e.target.value })
                  }
                />
              </label>
              <label>
                Transport
                <Choice
                  aria-label="Transport"
                  value={editing.transport}
                  onValueChange={(value) =>
                    setEditing({ ...editing, transport: value })
                  }
                >
                  <option value="stdio">Local · stdio</option>
                  <option value="http">Remote · Streamable HTTP</option>
                </Choice>
              </label>
            </div>
            {editing.transport === "stdio" ? (
              <>
                <label>
                  Executable
                  <input
                    required
                    value={editing.command}
                    placeholder="npx, uvx, or an absolute executable path"
                    onChange={(e) =>
                      setEditing({ ...editing, command: e.target.value })
                    }
                  />
                </label>
                <label>
                  Arguments · JSON string array
                  <textarea
                    rows={3}
                    value={args}
                    onChange={(e) => setArgs(e.target.value)}
                    placeholder={'["--your-server-argument"]'}
                  />
                </label>
                <label>
                  Environment secrets · JSON object
                  <textarea
                    autoComplete="off"
                    rows={2}
                    value={env}
                    onChange={(e) => setEnv(e.target.value)}
                  />
                </label>
                <p className="fineprint">
                  Values are saved to the OS credential store; configuration
                  keeps references only. Existing values are preserved when this
                  object is empty.
                </p>
              </>
            ) : (
              <>
                <label>
                  Server endpoint
                  <input
                    type="url"
                    required
                    placeholder="https://your-server.example/mcp"
                    value={editing.url}
                    onChange={(e) =>
                      setEditing({ ...editing, url: e.target.value })
                    }
                  />
                </label>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={editing.useAuth}
                    onChange={(e) =>
                      setEditing({ ...editing, useAuth: e.target.checked })
                    }
                  />
                  Use a bearer token
                </label>
                {editing.useAuth && (
                  <label>
                    Bearer token
                    <input
                      type="password"
                      autoComplete="off"
                      value={token}
                      placeholder="Leave blank to keep the stored token"
                      onChange={(e) => setToken(e.target.value)}
                    />
                  </label>
                )}
              </>
            )}
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={editing.enabled}
                onChange={(e) =>
                  setEditing({ ...editing, enabled: e.target.checked })
                }
              />
              Enable this server
            </label>
            <div className="modal-actions">
              <span className="muted">No tools are trusted automatically.</span>
              <button className="button primary" disabled={!!busy}>
                {busy === "save" ? <Busy /> : <Check size={14} />}Save server
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
const rawSkills = import.meta.glob(
  [
    "../../skills/*.md",
    "../../skills/research/*.md",
    "../../skills/references/*.md",
  ],
  {
    eager: true,
    query: "?raw",
    import: "default",
  },
) as Record<string, string>;
const bundledSkills: Skill[] = Object.entries(rawSkills).map(([path, body]) => {
  const id = path.split("/").at(-1)!.replace(".md", "");
  return {
    id,
    title: /name: (.+)/.exec(body)?.[1] || id,
    body,
    version: /version: (.+)/.exec(body)?.[1] || "1.0.0",
    source: `builtin:${id}`,
  };
});
export function Knowledge({
  notify,
}: {
  notify: (m: string, error?: boolean) => void;
}) {
  const [query, setQuery] = useState(""),
    [selected, setSelected] = useState<Skill | null>(null),
    [results, setResults] = useState<
      { title: string; body: string; source: string; version: string }[] | null
    >(null),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!query.trim() || !native) {
      setResults(null);
      return;
    }
    let active = true;
    const timer = setTimeout(
      () =>
        api<typeof results>("knowledge.search", { query })
          .then((r) => {
            if (active) setResults(r);
          })
          .catch((e) => {
            if (active) notify(String(e), true);
          }),
      250,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query]);
  const filtered = bundledSkills.filter((s) =>
    `${s.title} ${s.body}`.toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <div className="page">
      <div className="page-heading">
        <div>
          <h1>Skills & knowledge</h1>
          <p>Versioned references and local document search.</p>
        </div>
        <button
          className="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const path = await chooseDocument();
              if (path) {
                await api("knowledge.import", { path });
                notify("Documentation indexed locally. Search to retrieve it.");
              }
            } catch (e) {
              notify(String(e), true);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? <Busy /> : <Upload size={15} />}Import documentation
        </button>
      </div>
      <div className="knowledge-summary">
        <div>
          <BookOpen size={20} />
          <strong>{bundledSkills.length}</strong>
          <span>Bundled references</span>
        </div>
        <div>
          <ShieldCheck size={20} />
          <strong>Versioned</strong>
          <span>Source-aware references</span>
        </div>
        <div>
          <Search size={20} />
          <strong>Local retrieval</strong>
          <span>SQLite FTS5 · BM25</span>
        </div>
      </div>
      <label className="search-field large">
        <Search size={17} />
        <input
          aria-label="Search skills and knowledge"
          placeholder="Search skills, Windows internals, assembly…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && (
          <button
            className="icon-button"
            aria-label="Clear search"
            onClick={() => setQuery("")}
          >
            <X size={14} />
          </button>
        )}
      </label>
      {results && (
        <div className="retrieval-results">
          <div className="section-title">
            <Search size={15} />
            <h3>Retrieved references</h3>
            <Badge>{results.length} matches</Badge>
          </div>
          {results.map((r, i) => (
            <button
              key={`${r.source}-${i}`}
              onClick={() => setSelected({ ...r, id: r.source })}
            >
              <FileText size={17} />
              <span>
                <strong>{r.title}</strong>
                <small>
                  {r.source} · {r.version}
                </small>
              </span>
              <ArrowUpRight size={15} />
            </button>
          ))}
          {!results.length && (
            <p className="muted">
              No indexed matches. Try a specific technical term.
            </p>
          )}
        </div>
      )}
      <div className="section-title">
        <h3>Built-in library</h3>
        <span className="muted">Automatically selected by task relevance</span>
      </div>
      <div className="skill-grid">
        {filtered.map((s) => (
          <button
            className="skill-card"
            key={s.id}
            onClick={() => setSelected(s)}
          >
            <div>
              <span
                className={`skill-icon ${["ida", "kernel", "drivers"].includes(s.id) ? "red" : ""}`}
              >
                {s.id === "kernel" ? (
                  <ShieldCheck size={20} />
                ) : s.id === "ida" ? (
                  <Network size={20} />
                ) : (
                  <BookOpen size={20} />
                )}
              </span>
              <Badge>v{s.version}</Badge>
            </div>
            <h3>{s.title}</h3>
            <p>{/tags: (.+)/.exec(s.body)?.[1]}</p>
            <footer>
              <span>Local reference</span>
              <ArrowUpRight size={14} />
            </footer>
          </button>
        ))}
      </div>
      {!filtered.length && (
        <Empty
          icon={<Search size={25} />}
          title="No matching built-in skills"
          body="Try another term, or import your own documentation."
        />
      )}
      {selected && (
        <Modal
          title={selected.title}
          subtitle={`${selected.source} · v${selected.version}`}
          close={() => setSelected(null)}
          wide
        >
          <div className="skill-body">
            <Markdown text={selected.body.replace(/^---[\s\S]*?---\s*/, "")} />
          </div>
        </Modal>
      )}
    </div>
  );
}
