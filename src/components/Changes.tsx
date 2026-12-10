import { remote } from "../lib/dispatch";
import { useEffect, useState } from "react";
import {
  GitCompareArrows,
  FileCode2,
  Check,
  RotateCcw,
  Columns2,
  AlignLeft,
  ChevronDown,
} from "../lib/icons";
import { api, isRunning } from "../lib/api";
import { parseDiff, diffStats } from "../lib/diff";
import type { Bootstrap, Change } from "../lib/types";
import { Empty, Badge, Busy } from "./ui";
import { Highlight } from "../lib/highlight";
export function Changes({
  data,
  projectId,
  refresh,
  notify,
}: {
  data: Bootstrap;
  projectId: string;
  refresh: () => Promise<void>;
  notify: (m: string, error?: boolean) => void;
}) {
  const [filter, setFilter] = useState(remote ? "all" : "pending"),
    [sideBySide, setSideBySide] = useState(false),
    [busy, setBusy] = useState("");
  const changes = [...data.changes]
    .reverse()
    .filter(
      (c) =>
        (!projectId ||
          data.sessions.find((s) => s.id === c.sessionId)?.projectId ===
            projectId) &&
        (filter === "all" || c.status === filter),
    );
  const review = async (c: Change, accept: boolean) => {
    setBusy(c.id);
    try {
      await api("change.review", { id: c.id, accept });
      await refresh();
      notify(accept ? "Change accepted." : "Original file restored.");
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
          <h1>Change review</h1>
        </div>
        {!remote && (
          <div className="segmented">
            <button
              className={!sideBySide ? "selected" : ""}
              onClick={() => setSideBySide(false)}
            >
              <AlignLeft size={15} />
              Unified
            </button>
            <button
              className={sideBySide ? "selected" : ""}
              onClick={() => setSideBySide(true)}
            >
              <Columns2 size={15} />
              Split
            </button>
          </div>
        )}
      </div>
      <div className="view-toolbar">
        <div className="tabs">
          {["pending", "accepted", "rejected", "all"].map((f) => (
            <button
              className={filter === f ? "selected" : ""}
              key={f}
              onClick={() => setFilter(f)}
            >
              {f[0].toUpperCase() + f.slice(1)}
              {f === "pending" && (
                <span>
                  {data.changes.filter((c) => c.status === "pending").length}
                </span>
              )}
            </button>
          ))}
        </div>
        <span className="muted">
          {changes.length} snapshot{changes.length !== 1 ? "s" : ""}
        </span>
      </div>
      {changes.length ? (
        <div className="diff-list">
          {changes.map((c) => (
            <DiffCard
              key={c.id}
              change={c}
              split={sideBySide}
              busy={busy === c.id}
              disabled={isRunning(
                data.sessions.find((s) => s.id === c.sessionId)?.status,
              )}
              agent={
                data.sessions.find((s) => s.id === c.sessionId)?.title ||
                "Agent"
              }
              review={(accept) => review(c, accept)}
            />
          ))}
        </div>
      ) : (
        <Empty
          icon={<GitCompareArrows size={28} />}
          title={
            filter === "pending"
              ? "Nothing waiting for review"
              : "No changes here yet"
          }
          body="Agent file changes appear here with recoverable snapshots and a complete diff."
        />
      )}
      <p className="fineprint">
        Snapshots cover native file tools and eligible workspace text changes
        observed during shell/MCP calls. Large, binary, generated and excluded
        files are outside snapshot coverage. Review newer snapshots first when a
        file was edited more than once.
      </p>
    </div>
  );
}
export function DiffCard({
  change,
  split,
  agent,
  review,
  busy,
  disabled,
  initialExpanded = true,
  embedded = false,
}: {
  change: Change;
  split: boolean;
  agent: string;
  review: (accept: boolean) => void;
  busy: boolean;
  disabled: boolean;
  initialExpanded?: boolean;
  embedded?: boolean;
}) {
  const [diff, setDiff] = useState(""),
    [expanded, setExpanded] = useState(initialExpanded),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api<string>("change.diff", { id: change.id })
      .then((d) => {
        if (active) setDiff(d);
      })
      .catch((e) => {
        if (active) setError(String(e));
      });
    return () => {
      active = false;
    };
  }, [change.id]);
  const stats = diffStats(diff),
    lines = parseDiff(diff);
  return (
    <article className={`diff-card${embedded ? " inline-diff-card" : ""}`}>
      {!embedded && (
        <header>
          <button
            className="diff-filename"
            onClick={() => setExpanded(!expanded)}
          >
            <ChevronDown size={14} className={expanded ? "" : "rotated"} />
            <FileCode2 size={16} />
            {change.path}
          </button>
          <span className="diff-stats">
            <b>+{stats.additions}</b>
            <i>−{stats.deletions}</i>
          </span>
          <Badge>{change.status}</Badge>
        </header>
      )}
      {(embedded || expanded) && (
        <>
          {error ? (
            <p className="error-inline">{error}</p>
          ) : split ? (
            <div
              className="split-diff"
              tabIndex={embedded ? 0 : undefined}
              role={embedded ? "region" : undefined}
              aria-label={
                embedded ? `Split diff for ${change.path}` : undefined
              }
            >
              <div>
                <div className="split-label">Original</div>
                <pre>
                  {(change.before || "").split("\n").map((line, i) => (
                    <div key={i}>
                      <span className="line-number">{i + 1}</span>
                      {line}
                    </div>
                  ))}
                </pre>
              </div>
              <div>
                <div className="split-label">Agent version</div>
                <pre>
                  {(change.after || "").split("\n").map((line, i) => (
                    <div key={i}>
                      <span className="line-number">{i + 1}</span>
                      {line}
                    </div>
                  ))}
                </pre>
              </div>
            </div>
          ) : (
            <div
              className="unified-diff"
              tabIndex={embedded ? 0 : undefined}
              role={embedded ? "region" : undefined}
              aria-label={embedded ? `Diff for ${change.path}` : undefined}
            >
              {lines.map((l, i) => (
                <div key={i} className={`diff-line ${l.type}`}>
                  <span>{l.oldLine}</span>
                  <span>{l.newLine}</span>
                  <b>
                    {l.type === "add" ? "+" : l.type === "remove" ? "−" : " "}
                  </b>
                  <code>
                    <Highlight
                      text={l.text}
                      language={change.path.split(".").at(-1) || ""}
                    />
                  </code>
                </div>
              ))}
            </div>
          )}
          {(!embedded || (!remote && change.status === "pending")) && (
            <footer>
              {!embedded && <span>By {agent}</span>}
              {!remote && change.status === "pending" && (
                <div>
                  <button
                    className="button subtle"
                    disabled={busy || disabled}
                    onClick={() => review(false)}
                  >
                    <RotateCcw size={14} />
                    Revert
                  </button>
                  <button
                    className="button accept"
                    disabled={busy || disabled}
                    onClick={() => review(true)}
                  >
                    {busy ? <Busy /> : <Check size={14} />}Accept change
                  </button>
                </div>
              )}
            </footer>
          )}
        </>
      )}
    </article>
  );
}
