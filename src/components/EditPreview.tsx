import { remote } from "../lib/dispatch";
import { useEffect, useId, useState } from "react";
import { api } from "../lib/api";
import { diffStats } from "../lib/diff";
import type { Change } from "../lib/types";
import { FileCode2, ChevronRight, Columns2, AlignLeft } from "../lib/icons";
import { DiffCard } from "./Changes";
export function EditPreview({
  change,
  disabled,
  refresh,
  notify,
}: {
  change: Change;
  disabled: boolean;
  refresh: () => Promise<void>;
  notify: (s: string, error?: boolean) => void;
}) {
  const panelId = useId();
  const [open, setOpen] = useState(false),
    [split, setSplit] = useState(false),
    [diff, setDiff] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (remote) return;
    let active = true;
    api<string>("change.diff", { id: change.id })
      .then((d) => {
        if (active) setDiff(d);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [change.id]);
  const stats = diffStats(diff);
  const kind = remote
    ? "Changed"
    : change.before === null
      ? "Added"
      : change.after === null
        ? "Deleted"
        : "Edited";
  return (
    <div className="inline-edit">
      <button
        className="inline-edit-card"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={`Review ${change.path}`}
      >
        <FileCode2 size={17} />
        <span>
          <strong>{change.path}</strong>
          <small>
            {kind}
            {change.status !== "pending" ? ` · ${change.status}` : ""}
          </small>
        </span>
        {!remote && (
          <span className="diff-stats">
            <b>+{stats.additions}</b>
            <i>−{stats.deletions}</i>
          </span>
        )}
        <ChevronRight size={14} className="inline-edit-chevron" />
      </button>
      {open && (
        <section
          id={panelId}
          className="inline-edit-detail"
          aria-label={`Changes to ${change.path}`}
        >
          {!remote && (
            <div className="inline-diff-toolbar segmented">
              <button
                className={!split ? "selected" : ""}
                aria-pressed={!split}
                onClick={() => setSplit(false)}
              >
                <AlignLeft size={14} />
                Unified
              </button>
              <button
                className={split ? "selected" : ""}
                aria-pressed={split}
                onClick={() => setSplit(true)}
              >
                <Columns2 size={14} />
                Split
              </button>
            </div>
          )}
          <DiffCard
            embedded
            change={change}
            split={split}
            agent="Desynced"
            busy={busy}
            disabled={disabled}
            review={async (accept) => {
              setBusy(true);
              try {
                await api("change.review", { id: change.id, accept });
                await refresh();
                notify(accept ? "Change accepted." : "Original file restored.");
              } catch (e) {
                notify(String(e), true);
              } finally {
                setBusy(false);
              }
            }}
          />
        </section>
      )}
    </div>
  );
}
