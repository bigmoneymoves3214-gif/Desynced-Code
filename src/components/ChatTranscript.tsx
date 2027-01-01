import { useMemo, useState, type ReactNode } from "react";
import type { Bootstrap, Message, Session } from "../lib/types";
import { groupTranscript, toolResultText } from "../lib/transcript";
import { ProviderIcon } from "./ProviderIcon";
import { ChatHistory } from "./ChatHistory";
import { ToolLabel } from "./McpBrand";
import { EditPreview } from "./EditPreview";
import { WebSearchResults } from "./WebSearchResults";
import { Markdown } from "./Markdown";
import { Check, X, Square, LoaderCircle, ChevronDown } from "../lib/icons";

// Closed <details> still mounts its children. Defer Markdown, diffs and tool
// output until the user actually inspects that part of the conversation.
function Disclosure({
  className,
  summary,
  children,
}: {
  className: string;
  summary: ReactNode;
  children: () => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className={className}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>{summary}</summary>
      {open && children()}
    </details>
  );
}

export function ChatTranscript({
  messages,
  streaming,
  active,
  status,
  session,
  projectId,
  author,
  data,
  toolResults,
  refresh,
  notify,
  onHistoryChange,
  fallbackChanges = false,
}: {
  fallbackChanges?: boolean;
  messages: Message[];
  streaming: string;
  active: boolean;
  status: ReactNode;
  session?: Session;
  projectId?: string;
  author: { provider: string; model: string };
  data: Bootstrap;
  toolResults: Map<string, Record<string, unknown>>;
  refresh: () => Promise<void>;
  notify: (message: string, error?: boolean) => void;
  onHistoryChange?: (branch?: Session, draft?: string) => Promise<void>;
}) {
  const pending = active || !!streaming;
  const groups = useMemo(
    () => groupTranscript(messages, pending),
    [messages, pending],
  );
  const changes = useMemo(
    () => new Map(data.changes.map((change) => [change.id, change])),
    [data.changes],
  );
  const referencedEdits = new Set<unknown>();
  if (fallbackChanges)
    for (const entry of toolResults.values()) {
      const value = entry.result as Record<string, unknown> | undefined;
      if (value?.changeId) referencedEdits.add(value.changeId);
      for (const field of [value?.changes, value?.observedChanges])
        if (Array.isArray(field))
          field.forEach((id) => referencedEdits.add(id));
    }
  const extraEdits = fallbackChanges
    ? data.changes.filter(
        (c) =>
          c.sessionId === session?.id &&
          !c.hiddenFromChat &&
          !referencedEdits.has(c.id),
      )
    : [];
  const history = (m: Message, label = "Branch") =>
    session &&
    onHistoryChange &&
    !m.observation && (
      <ChatHistory
        id={session.id}
        message={m.id}
        active={active}
        notify={notify}
        onChange={onHistoryChange}
        branchLabel={label}
      />
    );
  function content(m: Message) {
    return (
      <>
        {m.content && !m.observation && (
          <Markdown
            text={m.content}
            projectId={projectId}
            sessionId={session?.id}
          />
        )}{" "}
        {!!m.images?.length && (
          <div className="computer-screenshots">
            {m.images.map((image, i) => (
              <figure key={i}>
                <img
                  src={`data:${image.mimeType};base64,${image.data}`}
                  width={image.width}
                  height={image.height}
                  alt="Computer Use screenshot of the selected desktop"
                  loading="lazy"
                />
                <figcaption>
                  Computer Use · {image.width} × {image.height}
                </figcaption>
              </figure>
            ))}
          </div>
        )}
        {!!m.toolCalls.length && (
          <div className="tool-calls">
            {m.toolCalls.map((t) => {
              const result = toolResults.get(t.id);
              const value = result?.result as
                Record<string, unknown> | undefined;
              const ids = [
                value?.changeId,
                ...(Array.isArray(value?.changes) ? value.changes : []),
                ...(Array.isArray(value?.observedChanges)
                  ? value.observedChanges
                  : []),
              ];
              const edits = [...new Set(ids)].flatMap((id) => {
                const change = typeof id === "string" && changes.get(id);
                return change && change.sessionId === m.sessionId ? [change] : [];
              });
              const failed = !!(
                result?.result as Record<string, unknown> | undefined
              )?.error;
              return edits.length ? (
                <div key={t.id} className="inline-edits">
                  {edits.map((c) => (
                    <EditPreview
                      key={c.id}
                      change={c}
                      disabled={active}
                      refresh={refresh}
                      notify={notify}
                    />
                  ))}
                </div>
              ) : (
                <Disclosure
                  key={t.id}
                  className={`tool-call ${failed ? "failed" : ""}`}
                  summary={
                    <>
                      {result ? (
                        failed ? (
                          <X size={14} />
                        ) : (
                          <Check size={14} />
                        )
                      ) : active && groups.at(-1)?.messages.includes(m) ? (
                        <LoaderCircle className="spin" size={14} />
                      ) : (
                        <Square size={12} />
                      )}
                      <span>
                        <ToolLabel name={t.name} />
                      </span>
                      <code>
                        {t.name === "web_search" &&
                        typeof t.arguments.query === "string"
                          ? t.arguments.query
                          : typeof t.arguments.path === "string"
                            ? t.arguments.path
                            : typeof t.arguments.command === "string"
                              ? t.arguments.command.slice(0, 90)
                              : ""}
                      </code>
                      <ChevronDown size={13} />
                    </>
                  }
                >
                  {() =>
                    t.name === "web_search" && Array.isArray(value?.results) ? (
                      <WebSearchResults
                        results={value.results}
                        notify={notify}
                      />
                    ) : (
                      <>
                        <pre>{JSON.stringify(t.arguments, null, 2)}</pre>
                        {result && <pre>{toolResultText(result.result)}</pre>}
                      </>
                    )
                  }
                </Disclosure>
              );
            })}
          </div>
        )}
      </>
    );
  }
  return (
    <>
      {groups.map((group, index) => {
        if (group.kind === "user") {
          const m = group.messages[0];
          return (
            <article className="message user" key={group.id}>
              <div className="message-avatar">
                <span>Y</span>
              </div>
              <div className="message-body">
                <header>
                  <strong>You</strong>
                </header>
                {content(m)}
                <footer className="message-actions">{history(m)}</footer>
              </div>
            </article>
          );
        }
        const live = index === groups.length - 1 && (active || !!streaming);
        const last = group.messages.at(-1);
        const fallbackEdits = index === groups.length - 1 ? extraEdits : [];
        const final =
          !live && last?.role === "assistant" && !last.toolCalls?.length
            ? last
            : undefined;
        const steps = group.messages.filter(
          (m) =>
            m !== final &&
            (m.content || m.toolCalls?.length || m.images?.length),
        );
        const speaker =
          final?.author ||
          group.messages.find((m) => m.author)?.author ||
          author;
        const branchPoint = [...group.messages]
          .reverse()
          .find((m) => m.role === "assistant" && !m.observation);
        return (
          <article
            className={`message assistant agent-turn${live ? " live" : ""}`}
            key={group.id}
          >
            <div className="message-avatar">
              <ProviderIcon kind={speaker.provider} size={17} />
            </div>
            <div className="message-body">
              <header>
                <strong>{speaker.model}</strong>
              </header>
              {(steps.length > 0 || fallbackEdits.length > 0 || live) && (
                <Disclosure
                  className="run-activity"
                  summary={
                    <>
                      {live ? (
                        <LoaderCircle size={13} className="spin" />
                      ) : (
                        <Check size={13} />
                      )}
                      <span>
                        {live
                          ? status
                          : `Activity · ${steps.length + fallbackEdits.length} ${steps.length + fallbackEdits.length === 1 ? "step" : "steps"}`}
                      </span>
                      <ChevronDown size={13} className="activity-chevron" />
                    </>
                  }
                >
                  {() => (
                    <div className="run-steps">
                      {steps.map((m) => (
                        <div className="run-step" key={m.id}>
                          {m.observation && !m.images?.length ? (
                            <p className="activity-note">{m.content}</p>
                          ) : (
                            content(m)
                          )}
                          {m.role === "assistant" && (
                            <footer className="message-actions">
                              {history(m)}
                            </footer>
                          )}
                        </div>
                      ))}
                      {fallbackEdits.map((change) => (
                        <EditPreview
                          key={change.id}
                          change={change}
                          disabled={active}
                          refresh={refresh}
                          notify={notify}
                        />
                      ))}
                      {live && !steps.length && (
                        <p className="activity-note">{status}</p>
                      )}
                    </div>
                  )}
                </Disclosure>
              )}
              {final && <div className="final-answer">{content(final)}</div>}
              {live && streaming && (
                <div className="streaming">
                  {streaming.length > 12000 ? (
                    <div className="markdown stream-plain">{streaming}</div>
                  ) : (
                    <Markdown
                      text={streaming}
                      projectId={projectId}
                      sessionId={session?.id}
                    />
                  )}
                </div>
              )}
              {branchPoint && !live && (
                <footer className="message-actions">
                  {history(
                    branchPoint,
                    index === groups.length - 1 ? "Branch chat" : "Branch",
                  )}
                </footer>
              )}
            </div>
          </article>
        );
      })}
    </>
  );
}
