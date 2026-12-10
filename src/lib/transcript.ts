import type { Message } from "./types";
export interface TranscriptGroup {
  id: string;
  kind: "user" | "assistant";
  messages: Message[];
}
export function groupTranscript(
  messages: Message[],
  pending: boolean,
): TranscriptGroup[] {
  const groups: TranscriptGroup[] = [];
  for (const m of messages) {
    if (m.role === "tool" || m.role === "system") continue;
    if (m.role === "user" && !m.observation) {
      groups.push({ id: m.id, kind: "user", messages: [m] });
      continue;
    }
    let group = groups.at(-1);
    if (!group || group.kind !== "assistant") {
      group = {
        id: `run:${group?.id || m.id}`,
        kind: "assistant",
        messages: [],
      };
      groups.push(group);
    }
    group.messages.push(m);
  }
  if (pending && groups.at(-1)?.kind !== "assistant")
    groups.push({
      id: `run:${groups.at(-1)?.id || "pending"}`,
      kind: "assistant",
      messages: [],
    });
  return groups;
}

/** Keep command line breaks readable; preserve metadata and other tool results. */
export function toolResultText(result: unknown): string {
  if (typeof result === "string") return result.slice(0, 12000);
  if (result && typeof result === "object" && !Array.isArray(result)) {
    const { stdout, stderr, ...metadata } = result as Record<string, unknown>;
    if (typeof stdout === "string" || typeof stderr === "string")
      return [
        Object.keys(metadata).length ? JSON.stringify(metadata, null, 2) : "",
        typeof stdout === "string" ? stdout : "",
        typeof stderr === "string" && stderr ? `stderr:\n${stderr}` : "",
      ]
        .filter(Boolean)
        .join("\n")
        .slice(0, 12000);
  }
  return (JSON.stringify(result, null, 2) || "").slice(0, 12000);
}
