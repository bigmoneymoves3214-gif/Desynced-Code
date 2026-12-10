import type { ChatControls } from "./types";

// Events and HTTP/IPC responses can arrive in either order. Never resurrect an
// already consumed queue item or roll back newer goal/compaction state.
export function reconcileControls(
  current: Record<string, ChatControls>,
  incoming: Record<string, ChatControls>,
): Record<string, ChatControls> {
  const next = { ...incoming };
  for (const [id, previous] of Object.entries(current)) {
    if (next[id] && (previous.revision ?? -1) > (next[id].revision ?? -1))
      next[id] = previous;
  }
  return next;
}
