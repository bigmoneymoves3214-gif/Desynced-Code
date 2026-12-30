import type { AgentEvent, Message } from "./types";

// An IPC snapshot may predate events delivered while it was being loaded.
// Preserve that tail without duplicating records already in the snapshot.
export function mergeHistoryMessages(snapshot: Message[], live: Message[]) {
  const seen = new Set(snapshot.map((message) => message.id));
  return [
    ...snapshot,
    ...live.filter((message) => {
      if (seen.has(message.id)) return false;
      seen.add(message.id);
      return true;
    }),
  ];
}
export function mergeHistoryEvents(snapshot: AgentEvent[], live: AgentEvent[]) {
  // Most loads have no concurrent events. Avoid serializing large tool results
  // just to populate a deduplication map that will never be consulted.
  if (!live.length) return snapshot.slice(-500);
  const counts = new Map<string, number>();
  const key = (event: AgentEvent) =>
    JSON.stringify([event.sessionId, event.kind, event.createdAt, event.data]);
  for (const event of snapshot) {
    const id = key(event);
    counts.set(id, (counts.get(id) || 0) + 1);
  }
  return [
    ...snapshot,
    ...live.filter((event) => {
      const id = key(event),
        count = counts.get(id) || 0;
      if (!count) return true;
      counts.set(id, count - 1);
      return false;
    }),
  ].slice(-500);
}
