import { useState } from "react";
import type { ChatControls } from "../lib/types";
import { X, LoaderCircle } from "../lib/icons";
export function QueuedPrompts({
  queue,
  action,
  notify,
  waitingForTool,
}: {
  queue: ChatControls["queue"];
  action?: (id: string, action: "steer" | "remove") => Promise<void>;
  notify: (message: string, error?: boolean) => void;
  waitingForTool: boolean;
}) {
  const [pending, setPending] = useState<Set<string>>(new Set());
  async function act(id: string, mode: "steer" | "remove") {
    const key = `${id}:${mode}`;
    setPending((old) => new Set(old).add(key));
    try {
      await action?.(id, mode);
    } catch (error) {
      notify(String(error), true);
    } finally {
      setPending((old) => {
        const next = new Set(old);
        next.delete(key);
        return next;
      });
    }
  }
  if (!queue.length) return null;
  return (
    <div className="queued-prompts" aria-label="Queued messages">
      {queue.map((q) => (
        <div key={q.id}>
          <span title={q.text}>{q.text}</span>
          <button
            disabled={
              !action ||
              q.steering ||
              pending.has(`${q.id}:steer`) ||
              pending.has(`${q.id}:remove`)
            }
            title={
              q.steering && waitingForTool
                ? "Will apply when the current tool finishes"
                : "Send this message to the working agent"
            }
            onClick={() => void act(q.id, "steer")}
          >
            {q.steering
              ? waitingForTool
                ? "After current tool"
                : "Applying…"
              : pending.has(`${q.id}:steer`)
                ? "Sending…"
                : "Steer"}
          </button>
          <button
            className="icon-button"
            disabled={!action || pending.has(`${q.id}:remove`)}
            aria-label="Remove queued message"
            title="Remove queued message"
            onClick={() => void act(q.id, "remove")}
          >
            {pending.has(`${q.id}:remove`) ? (
              <LoaderCircle size={13} className="spin" />
            ) : (
              <X size={13} />
            )}
          </button>
        </div>
      ))}
    </div>
  );
}
