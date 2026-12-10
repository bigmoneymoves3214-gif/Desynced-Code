import { remote } from "../lib/dispatch";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { diffStats } from "../lib/diff";
import type { Change } from "../lib/types";
import { FileCode2, ChevronRight, Columns2, AlignLeft } from "../lib/icons";
import { Modal } from "./ui";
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
    <>
      <button
        className="inline-edit-card"
        onClick={() => setOpen(true)}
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
        <ChevronRight size={14} />
      </button>
      {open && (
        <Modal
          title={change.path}
          subtitle={`${kind} by Desynced`}
          wide
          close={() => setOpen(false)}
        >
          {!remote && (
            <div className="inline-diff-toolbar segmented">
              <button
                className={!split ? "selected" : ""}
                onClick={() => setSplit(false)}
              >
                <AlignLeft size={14} />
                Unified
              </button>
              <button
                className={split ? "selected" : ""}
                onClick={() => setSplit(true)}
              >
                <Columns2 size={14} />
                Split
              </button>
            </div>
          )}
          <DiffCard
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
        </Modal>
      )}
    </>
  );
}
