import { useCallback, useEffect, useRef, useState } from "react";
import { api, relativeTime } from "../lib/api";
import type {
  Bootstrap,
  ExternalChat,
  ExternalChatPreview,
  Session,
} from "../lib/types";
import { ArrowUpRight, MessageSquare, RotateCcw } from "../lib/icons";
import { ProviderIcon } from "./ProviderIcon";
import { Badge, Busy, Modal } from "./ui";
import "../external-chats.css";
export const externalSource = (chat: ExternalChat) =>
  chat.source === "codex" ? "Codex" : "Claude Code";
function SourceIcon({
  chat,
  size = 16,
}: {
  chat: ExternalChat;
  size?: number;
}) {
  return (
    <ProviderIcon
      kind={chat.source === "codex" ? "openai" : "anthropic"}
      size={size}
    />
  );
}
export function ExternalChatSidebar({
  chats,
  onOpen,
  onViewAll,
  error = "",
}: {
  chats: ExternalChat[];
  error?: string;
  onOpen: (chat: ExternalChat) => void;
  onViewAll: () => void;
}) {
  const recent = [...chats]
    .sort((a, b) => b.modifiedAt - a.modifiedAt)
    .slice(0, 8);
  return (
    <section className="external-sidebar" aria-label="Chats from other apps">
      <div className="recent-heading">
        <span>FROM OTHER APPS</span>
        <button
          className="external-view-all"
          aria-label="View all external chats"
          onClick={onViewAll}
        >
          View all
        </button>
      </div>
      <div className="external-sidebar-list">
        {recent.map((chat) => (
          <button
            className="external-sidebar-chat"
            key={chat.id}
            onClick={() => onOpen(chat)}
            title={`${externalSource(chat)} · ${chat.title}`}
          >
            <SourceIcon chat={chat} size={14} />
            <span>
              <strong>{chat.title}</strong>
              <small>
                {externalSource(chat)}
                {chat.importedSessionId ? " · copied" : ""}
              </small>
            </span>
          </button>
        ))}
        {error ? (
          <p className="external-sidebar-empty" title={error}>
            Some local history could not be read. View all for details.
          </p>
        ) : (
          !recent.length && (
            <p className="external-sidebar-empty">
              Locally saved Codex and Claude Code chats appear here.
            </p>
          )
        )}
      </div>
    </section>
  );
}
export function ExternalChatsSection({
  chats,
  onOpen,
  onRefresh,
  busy = false,
  error = "",
}: {
  chats: ExternalChat[];
  onOpen: (chat: ExternalChat) => void;
  onRefresh: () => void;
  busy?: boolean;
  error?: string;
}) {
  const [filter, setFilter] = useState("");
  const selected = [...chats]
    .sort((a, b) => b.modifiedAt - a.modifiedAt)
    .filter((chat) =>
      `${chat.title} ${chat.cwd || ""} ${externalSource(chat)}`
        .toLowerCase()
        .includes(filter.toLowerCase()),
    );
  return (
    <section
      className="external-chats-section"
      aria-label="Chats from other apps"
      id="external-chats-section"
    >
      <div className="external-section-heading">
        <div>
          <h2>From other apps</h2>
          <p>
            Preview locally saved chats. Continue with a separate Desynced copy.
          </p>
        </div>
        <button className="button subtle" disabled={busy} onClick={onRefresh}>
          {busy ? <Busy /> : <RotateCcw size={14} />}Refresh
        </button>
      </div>
      {error && (
        <div className="external-error" role="alert">
          {error}
        </div>
      )}
      {chats.length > 0 && (
        <input
          className="external-search"
          aria-label="Search external chats"
          placeholder="Search Codex or Claude Code chats"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      )}
      <div className="external-chat-list">
        {selected.map((chat) => (
          <button key={chat.id} onClick={() => onOpen(chat)}>
            <span className="external-source-mark">
              <SourceIcon chat={chat} size={22} />
            </span>
            <span className="external-chat-copy">
              <strong>{chat.title}</strong>
              <small>
                {externalSource(chat)}
                {chat.cwd ? ` · ${chat.cwd}` : ""}
              </small>
            </span>
            <Badge>
              {chat.importedSessionId
                ? "Copied"
                : `${chat.messageCount} messages`}
            </Badge>
            <time>{relativeTime(chat.modifiedAt)}</time>
            <ArrowUpRight size={15} />
          </button>
        ))}
      </div>
      {!chats.length && (
        <div className="external-empty">
          <MessageSquare size={23} />
          <strong>No local chats found</strong>
          <p>
            Saved Codex and Claude Code conversations are discovered
            automatically in supported local data folders. This does not sign in
            to either service.
          </p>
        </div>
      )}
      {chats.length > 0 && !selected.length && (
        <p className="muted">No matching external chats.</p>
      )}
    </section>
  );
}
function projectFor(
  chat: ExternalChat,
  data: Bootstrap,
  currentProjectId: string,
): string {
  const normalize = (path: string) => {
    const stripped = path
      .replace(/\\/g, "/")
      .replace(/^\/\/\?\/UNC\//i, "//")
      .replace(/^\/\/\?\//, "")
      .replace(/\/+$/g, "");
    return /^[a-z]:\//i.test(stripped) || stripped.startsWith("//")
      ? stripped.toLowerCase()
      : stripped;
  };
  return (
    (chat.cwd
      ? data.projects.find(
          (project) => normalize(project.path) === normalize(chat.cwd!),
        )?.id
      : undefined) ||
    (data.projects.some((project) => project.id === currentProjectId)
      ? currentProjectId
      : data.projects[0]?.id) ||
    ""
  );
}
export function ExternalChatDialog({
  chat,
  data,
  currentProjectId,
  currentProviderId,
  close,
  canContinue,
  onContinue,
  refresh,
}: {
  chat: ExternalChat;
  data: Bootstrap;
  currentProjectId: string;
  currentProviderId: string;
  close: () => void;
  canContinue: () => boolean;
  onContinue: (session: Session) => void;
  refresh: () => Promise<void>;
}) {
  const [preview, setPreview] = useState<ExternalChatPreview | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true);
  const [projectId, setProjectId] = useState(() =>
    projectFor(chat, data, currentProjectId),
  );
  const [providerId, setProviderId] = useState(() =>
    data.providers.some((p) => p.config.id === currentProviderId && p.hasKey)
      ? currentProviderId
      : data.providers.find((p) => p.hasKey)?.config.id || "",
  );
  const closeState = useRef({ close, busy });
  closeState.current = { close, busy };
  const closeModal = useCallback(() => {
    if (!closeState.current.busy) closeState.current.close();
  }, []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    api<ExternalChatPreview>("external.preview", { id: chat.id })
      .then((result) => {
        if (active) setPreview(result);
      })
      .catch((e) => {
        if (active) setError(String(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [chat.id]);
  const metadata = preview?.chat || chat;
  const existing = data.sessions.find(
    (session) => session.id === metadata.importedSessionId,
  );
  const warnings = [
    ...new Set([...(metadata.warnings || []), ...(preview?.warnings || [])]),
  ];
  const continueCopy = async () => {
    if (!canContinue()) return;
    if (existing) {
      onContinue(existing);
      return;
    }
    if (!preview || preview.importable === false) return;
    setBusy(true);
    setError("");
    try {
      const session = await api<Session>("external.import", {
        id: chat.id,
        projectId,
        providerId,
      });
      await refresh();
      onContinue(session);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={metadata.title}
      subtitle={`${externalSource(metadata)} · local history preview`}
      close={closeModal}
      wide
    >
      <div className="external-preview">
        <div className="external-preview-meta">
          <SourceIcon chat={metadata} size={19} />
          <span>{externalSource(metadata)}</span>
          <Badge>{metadata.messageCount} messages</Badge>
          {metadata.importedSessionId && <Badge>Already copied</Badge>}
        </div>
        {metadata.cwd && (
          <p className="external-preview-path">{metadata.cwd}</p>
        )}
        <p className="external-preview-disclosure">
          Preview stays offline. Desynced copies contain visible user and
          assistant text; tools, system messages and private reasoning are not
          replayed. The original chat remains unchanged.
        </p>
        {warnings.length > 0 && (
          <div className="external-warnings" role="note">
            <ul>
              {warnings.map((warning, i) => (
                <li key={i}>{warning}</li>
              ))}
            </ul>
          </div>
        )}
        {error && (
          <div className="external-error" role="alert">
            {error}
          </div>
        )}
        {preview &&
          (preview.truncated ||
            preview.messages.length < metadata.messageCount) && (
            <p className="external-preview-disclosure">
              Preview shows the latest {preview.messages.length} visible
              messages.
              {preview.importable !== false && (
                <>
                  {" "}
                  Continuing copies supported history within the import limits;
                  review any truncation notes above.
                </>
              )}
            </p>
          )}
        {!existing && preview?.importable === false && (
          <p className="external-preview-disclosure" role="note">
            This source cannot be continued in Desynced. Review its notes above
            for the reason.
          </p>
        )}
        {loading ? (
          <div className="external-preview-loading">
            <Busy>Reading local conversation…</Busy>
          </div>
        ) : (
          <div
            className="external-transcript"
            aria-label="External chat preview"
          >
            {preview?.messages.map((message, index) => (
              <article
                key={index}
                className={
                  message.role === "user"
                    ? "external-user"
                    : "external-assistant"
                }
              >
                <small>
                  {message.role === "user" ? "You" : externalSource(metadata)}
                </small>
                <pre>{message.content}</pre>
              </article>
            ))}
            {preview && !preview.messages.length && (
              <p className="muted">
                No visible user or assistant text in this chat.
              </p>
            )}
          </div>
        )}
        {existing ? (
          <p className="external-preview-disclosure">
            This chat already has a Desynced copy. Open it to continue; a second
            copy will not be created.
          </p>
        ) : (
          <div className="external-import-form">
            <label>
              Project
              <select
                aria-label="Project for copied chat"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
              >
                <option value="">Choose a project</option>
                {data.projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Continue with provider
              <select
                aria-label="Provider for copied chat"
                value={providerId}
                onChange={(e) => setProviderId(e.target.value)}
              >
                <option value="">Choose a configured provider</option>
                {data.providers
                  .filter((provider) => provider.hasKey)
                  .map(({ config }) => (
                    <option key={config.id} value={config.id}>
                      {config.name} · {config.model}
                    </option>
                  ))}
              </select>
            </label>
          </div>
        )}
        {!existing &&
          (!data.projects.length ||
            !data.providers.some((provider) => provider.hasKey)) && (
            <p className="external-preview-disclosure">
              Open a project and configure a provider in Desynced before
              continuing a copy.
            </p>
          )}
        <div className="external-preview-footer">
          <p>
            Your selected provider receives copied history only when you send a
            subsequent message.
          </p>
          <button
            className="button primary"
            disabled={
              busy ||
              loading ||
              (!existing &&
                (!preview ||
                  preview.importable === false ||
                  !projectId ||
                  !providerId))
            }
            onClick={() => void continueCopy()}
          >
            {busy ? <Busy /> : <ArrowUpRight size={15} />}
            {existing ? "Open existing copy" : "Continue in Desynced"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
