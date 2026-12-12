import type {
  AgentEvent,
  Approval,
  Bootstrap,
  Change,
  Message,
  Project,
  Session,
} from "./types";

export const remote = document.documentElement.hasAttribute("data-dispatch");

export async function phoneRequest<T>(
  route: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch("/api/" + route, {
    method: body === undefined ? "GET" : "POST",
    credentials: "same-origin",
    cache: "no-store",
    signal,
    headers:
      body === undefined ? undefined : { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (res.status === 401 && route !== "pair")
    window.dispatchEvent(new Event("dispatch-unpaired"));
  const value = await res.json().catch(() => null);
  if (!res.ok)
    throw new Error(value?.error || `Dispatch request failed (${res.status})`);
  return value;
}
type WireState = {
  mcp?: { id: string; name: string; connected: boolean }[];
  projects: Pick<Project, "name" | "id">[];
  sessions: Session[];
  permissionMode: string;
  providers: {
    id: string;
    name: string;
    model: string;
    kind: string;
    contextWindow: number;
    reasoning?: boolean;
    tools?: boolean;
  }[];
};
export async function phoneState(
  base: Bootstrap,
  signal?: AbortSignal,
): Promise<Bootstrap> {
  const state = await phoneRequest<WireState>("state", undefined, signal);
  return {
    ...base,
    hostPlatform: "dispatch",
    servers: (state.mcp || []).map((s) => ({
      ...s,
      transport: "",
      command: "",
      args: [],
      url: "",
      envRefs: {},
      useAuth: false,
      enabled: s.connected,
    })),
    connectedServers: (state.mcp || [])
      .filter((s) => s.connected)
      .map((s) => s.id),
    permissionMode: state.permissionMode,
    sessions: state.sessions,
    projects: state.projects.map((p) => ({ ...p, path: "", createdAt: 0 })),
    providers: state.providers.map((p) => ({
      hasKey: true,
      config: {
        id: p.id,
        kind: p.kind,
        name: p.name,
        model: p.model,
        endpoint: "",
        inputPrice: null,
        outputPrice: null,
        capabilities: {
          contextWindow: p.contextWindow,
          streaming: true,
          vision: false,
          tools: p.tools ?? true,
          reasoning: !!p.reasoning,
          structuredOutput: false,
          maxOutput: 0,
          source: "host",
        },
      },
    })),
  };
}
export type PhoneChat = {
  session: Session;
  controls?: import("./types").ChatControls;
  messages: Pick<
    Message,
    | "role"
    | "id"
    | "createdAt"
    | "content"
    | "usage"
    | "author"
    | "toolCalls"
    | "toolCallId"
    | "observation"
  >[];
  preview: string;
  activity: AgentEvent[];
  approvals: Approval[];
  changes: Pick<Change, "status" | "path" | "id">[];
  error?: string;
};
export function phoneAction<T>(
  action: string,
  payload: Record<string, unknown>,
): Promise<T> {
  const id = encodeURIComponent(String(payload.id || ""));
  switch (action) {
    case "attachment.upload":
      return phoneRequest("attachments", payload);
    case "session.create":
      return phoneRequest("chats", {
        projectId: payload.projectId,
        providerId: payload.providerId,
        title: payload.title,
        reasoningEffort: payload.reasoningEffort,
      });
    case "chat.answer":
    case "chat.compact":
    case "chat.effort":
    case "chat.history":
    case "chat.queue":
    case "chat.goal":
      return phoneRequest(`chats/${id}/${action.split(".")[1]}`, payload);
    case "agent.start":
      return phoneRequest(`chats/${id}/prompt`, {
        prompt: payload.prompt,
        ...(payload.persistent ? { persistent: true } : {}),
      });
    case "agent.cancel":
      return phoneRequest(`chats/${id}/stop`, {});
    case "approval.resolve":
      return phoneRequest("approvals", {
        id: payload.id,
        approved: payload.approved,
      });
    case "change.diff":
      return phoneRequest<{ diff: T }>(`changes/${id}`).then(
        (value) => value.diff,
      );
    default:
      throw new Error("This control is available on the host computer.");
  }
}
