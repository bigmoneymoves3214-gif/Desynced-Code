import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "../src/App";
import { emptyState } from "../src/lib/api";
import type { AgentEvent, Message } from "../src/lib/types";
const mock = vi.hoisted(() => ({
  api: vi.fn(),
  listeners: new Map<string, (event: any) => void>(),
}));
vi.mock("../src/lib/api", async (original) => ({
  ...(await original<any>()),
  native: true,
  api: mock.api,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, callback: any) => {
    mock.listeners.set(name, callback);
    return () => mock.listeners.delete(name);
  },
}));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({ onDragDropEvent: async () => () => {} }),
}));
vi.mock("../src/components/Terminal", () => ({ TerminalOutput: () => null }));
const session = {
  id: "s",
  title: "Review fixture",
  projectId: "p",
  providerId: "provider",
  model: "fixture",
  status: "idle",
  createdAt: 1,
};
const state = {
  ...emptyState,
  projects: [{ id: "p", name: "Fixture", path: "/fixture", createdAt: 1 }],
  sessions: [session],
  providers: [
    {
      hasKey: true,
      config: {
        id: "provider",
        kind: "custom",
        name: "Fixture model",
        model: "fixture",
        endpoint: "http://localhost",
        capabilities: {
          contextWindow: 32000,
          maxOutput: 1000,
          tools: true,
          reasoning: false,
          streaming: true,
          vision: false,
          structuredOutput: false,
          source: "fixture",
        },
        inputPrice: null,
        outputPrice: null,
      },
    },
  ],
};
function emit(kind: string, data: object) {
  mock.listeners.get("agent-event")?.({
    payload: { kind, data, sessionId: "s", createdAt: 1 },
  });
}
const message = (id: string, role: string, content: string): Message => ({
  id,
  role,
  content,
  sessionId: "s",
  createdAt: 1,
  toolCalls: [],
  toolCallId: null,
  usage: { inputTokens: 0, outputTokens: 0, estimatedCost: null },
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
beforeEach(() => {
  mock.api.mockImplementation(async (action: string) => {
    if (action === "bootstrap") return structuredClone(state);
    if (action === "chat.controls")
      return { revision: 0, queue: [], goal: null };
    return [];
  });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  mock.listeners.clear();
  localStorage.clear();
});
async function openChat() {
  render(<App />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Review fixture" }),
  );
}
it("batches stream fragments and discards pending previews on reset and completion", async () => {
  await openChat();
  await act(async () => {
    emit("message", message("u", "user", "Review files"));
    emit("status", { status: "running" });
    emit("delta", { text: "Discard me" });
    emit("deltaReset", {});
    emit("delta", { text: "Reviewing " });
    emit("delta", { text: "files" });
  });
  await screen.findByText("Reviewing files");
  await act(async () => {
    emit("delta", { text: "stale preview" });
    emit("message", message("a", "assistant", "Finished reviewing"));
    emit("status", { status: "completed" });
    await new Promise((resolve) => setTimeout(resolve, 80));
  });
  expect(screen.getByText("Finished reviewing")).toBeVisible();
  expect(screen.queryByText(/stale preview|Discard me|Reviewing files/)).toBeNull();
});

it("preserves a reader's position and resumes following after Jump to latest", async () => {
  let resize!: () => void;
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { resize = callback; }
    observe() {}
    disconnect() {}
  });
  try {
    await openChat();
    await act(async () => emit("message", message("u", "user", "Read this log")));
    const viewport = document.querySelector<HTMLElement>(".conversation-scroll")!;
    let height = 1200;
    Object.defineProperties(viewport, {
      scrollHeight: { get: () => height },
      clientHeight: { value: 400 },
    });
    viewport.scrollTop = 775;
    fireEvent.scroll(viewport);
    height += 300;
    act(() => resize());
    expect(viewport.scrollTop).toBe(775);
    fireEvent.click(screen.getByRole("button", { name: "Jump to latest" }));
    expect(viewport.scrollTop).toBe(height);
    height += 300;
    act(() => resize());
    expect(viewport.scrollTop).toBe(height);
    expect(screen.queryByRole("button", { name: "Jump to latest" })).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("keeps live messages and activity when an older history snapshot finishes loading", async () => {
  const history = deferred<Message[]>();
  const activity = deferred<AgentEvent[]>();
  const base = mock.api.getMockImplementation()!;
  mock.api.mockImplementation((action: string, payload: unknown) =>
    action === "session.messages"
      ? history.promise
      : action === "session.events"
        ? activity.promise
        : base(action, payload),
  );
  await openChat();
  const user = message("u", "user", "Inspect this file");
  const answer = message("a", "assistant", "Fresh streamed answer");
  await act(async () => {
    emit("message", user);
    emit("message", answer);
  });
  expect(screen.getByText("Fresh streamed answer")).toBeInTheDocument();
  await act(async () => {
    history.resolve([user]);
    activity.resolve([]);
  });
  expect(screen.getByText("Fresh streamed answer")).toBeInTheDocument();
});
it("does not mark a completed fast response as still running when start returns late", async () => {
  const started = deferred<unknown>();
  const base = mock.api.getMockImplementation()!;
  mock.api.mockImplementation((action: string, payload: unknown) =>
    action === "agent.start" ? started.promise : base(action, payload),
  );
  await openChat();
  fireEvent.change(screen.getByLabelText("Message your coding agent"), {
    target: { value: "Quick request" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send request" }));
  await waitFor(() =>
    expect(mock.api).toHaveBeenCalledWith("agent.start", expect.anything()),
  );
  await act(async () => {
    emit("status", { status: "running" });
    emit("status", { status: "completed" });
  });
  await act(async () =>
    started.resolve({ controls: { revision: 0, queue: [], goal: null } }),
  );
  expect(
    screen.queryByRole("button", { name: "Stop agent" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Send request" }),
  ).toBeInTheDocument();
});
it("does not overwrite a fresh running status with an older bootstrap response", async () => {
  await openChat();
  const refresh = deferred<unknown>();
  mock.api.mockImplementation((action: string) =>
    action === "bootstrap" ? refresh.promise : Promise.resolve([]),
  );
  await act(async () => mock.listeners.get("mcp-changed")?.({ payload: {} }));
  await act(async () => emit("status", { status: "running" }));
  expect(
    screen.getByRole("button", { name: "Stop agent" }),
  ).toBeInTheDocument();
  await act(async () => refresh.resolve(structuredClone(state)));
  expect(
    screen.getByRole("button", { name: "Stop agent" }),
  ).toBeInTheDocument();
});

it("keeps new edit cards when an older workspace refresh finishes", async () => {
  const base = mock.api.getMockImplementation()!;
  const step = {
    ...message("step", "assistant", "Editing the fixture"),
    toolCalls: [
      { id: "call", name: "write_file", arguments: { path: "fresh.txt" } },
    ],
  };
  mock.api.mockImplementation((action: string, payload: unknown) =>
    action === "session.messages"
      ? Promise.resolve([message("u", "user", "Update this file"), step])
      : base(action, payload),
  );
  await openChat();
  fireEvent.click(await screen.findByText(/Activity · 1 step/));
  await screen.findByText("Editing the fixture");
  const refresh = deferred<unknown>();
  mock.api.mockImplementation((action: string) =>
    action === "bootstrap" ? refresh.promise : Promise.resolve(""),
  );
  await act(async () => mock.listeners.get("mcp-changed")?.({ payload: {} }));
  await act(async () => {
    emit("change", {
      id: "change",
      sessionId: "s",
      path: "fresh.txt",
      before: null,
      after: "new",
      status: "pending",
      createdAt: 1,
    });
    emit("toolEnd", { id: "call", result: { changeId: "change" } });
  });
  expect(
    screen.getByRole("button", { name: "Review fresh.txt" }),
  ).toBeInTheDocument();
  await act(async () => refresh.resolve(structuredClone(state)));
  expect(
    screen.getByRole("button", { name: "Review fresh.txt" }),
  ).toBeInTheDocument();
});

it("clears an accepted large draft even if the composer unmounts before acknowledgment", async () => {
  const accepted = deferred<unknown>();
  const base = mock.api.getMockImplementation()!;
  mock.api.mockImplementation((action: string, payload: unknown) => action === "agent.start" ? accepted.promise : base(action, payload));
  await openChat();
  const large = "Review this long description. ".repeat(4000);
  fireEvent.change(screen.getByLabelText("Message your coding agent"), { target: { value: large } });
  fireEvent.click(screen.getByRole("button", { name: "Send request" }));
  await waitFor(() => expect(mock.api).toHaveBeenCalledWith("agent.start", { id: "s", prompt: large }));
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  expect(screen.queryByLabelText("Message your coding agent")).not.toBeInTheDocument();
  await act(async () => accepted.resolve({}));
  fireEvent.click(screen.getByRole("button", { name: "Review fixture" }));
  expect(screen.getByLabelText("Message your coding agent")).toHaveValue("");
});

it("preserves text typed while the submitted draft is pending", async () => {
  const accepted = deferred<unknown>();
  const base = mock.api.getMockImplementation()!;
  mock.api.mockImplementation((action: string, payload: unknown) => action === "agent.start" ? accepted.promise : base(action, payload));
  await openChat();
  const input = screen.getByLabelText("Message your coding agent");
  fireEvent.change(input, { target: { value: "First request" } });
  fireEvent.click(screen.getByRole("button", { name: "Send request" }));
  fireEvent.change(input, { target: { value: "New draft" } });
  await act(async () => accepted.resolve({}));
  expect(input).toHaveValue("New draft");
});

it("answers a multipart question without sending or replacing the composer draft", async () => {
  await openChat();
  const draft = screen.getByLabelText("Message your coding agent");
  fireEvent.change(draft, { target: { value: "Unsent note" } });
  await act(async () => {
    emit("status", { status: "waiting" });
    emit("chatControls", { revision: 1, queue: [], goal: null, question: { id: "question", questions: [
      { prompt: "Which fixture?", options: [{ label: "First", description: "Use the first sample" }, { label: "Second" }] },
      { prompt: "Any constraints?" },
    ] } });
  });
  fireEvent.click(screen.getByRole("radio", { name: /First/ }));
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  fireEvent.change(screen.getByLabelText("Your answer"), { target: { value: "Keep it read only" } });
  fireEvent.click(screen.getByRole("button", { name: "Send answers" }));
  await waitFor(() => expect(mock.api).toHaveBeenCalledWith("chat.answer", { id: "s", requestId: "question", answers: ["First", "Keep it read only"] }));
  expect(draft).toHaveValue("Unsent note");
});
it("names the search service and shows the query before approval", async () => {
  await openChat();
  await act(async () => {
    emit("approval", {
      id: "web",
      tool: "web_search",
      arguments: { query: "Tokio official tutorial" },
    });
  });
  expect(screen.getByText(/Sends this query to Exa/)).toBeVisible();
  expect(screen.getByText(/Tokio official tutorial/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Deny" }));
  await waitFor(() =>
    expect(mock.api).toHaveBeenCalledWith("approval.resolve", {
      id: "web",
      approved: false,
    }),
  );
});

it("exports the selected sidebar chat only after confirming the file contents", async () => {
  await openChat();
  fireEvent.click(screen.getByRole("button", { name: "Options for Review fixture" }));
  fireEvent.click(screen.getByRole("button", { name: "Export chat" }));
  expect(screen.getByText(/file is unencrypted/)).toBeVisible();
  expect(mock.api).not.toHaveBeenCalledWith("chatFile.export", expect.anything());
  fireEvent.click(screen.getByRole("button", { name: "Save chat file" }));
  await screen.findByText("Chat exported.");
  expect(mock.api).toHaveBeenCalledWith("chatFile.export", { id: "s" });
});

it("previews a portable chat and opens a new copy with local settings", async () => {
  const base = mock.api.getMockImplementation()!;
  const copied = { ...session, id: "copy", title: "Portable conversation" };
  let imported = false;
  mock.api.mockImplementation(async (action: string, payload: any) => {
    if (action === "chatFile.open")
      return {
        path: "/fixture/example.desyncedchat", digest: "file-digest",
        title: copied.title, model: "original", project: "Home",
        messages: 2, images: 0, changes: 3, excerpt: "Check the design",
      };
    if (action === "chatFile.import") {
      imported = true;
      return copied;
    }
    if (action === "bootstrap" && imported)
      return { ...state, sessions: [session, copied] };
    if (action === "session.messages" && payload.id === copied.id)
      return [{ ...message("imported", "user", "Transferred history"), sessionId: copied.id }];
    return base(action, payload);
  });
  await openChat();
  fireEvent.click(screen.getByRole("button", { name: "Import chat" }));
  expect(await screen.findByText("Check the design")).toBeVisible();
  expect(imported).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Import as new chat" }));
  expect(await screen.findByText("Transferred history")).toBeVisible();
  expect(mock.api).toHaveBeenCalledWith("chatFile.import", {
    path: "/fixture/example.desyncedchat", digest: "file-digest",
    providerId: "provider", projectId: "p",
  });
  expect(mock.api).not.toHaveBeenCalledWith("agent.start", expect.anything());
});

it("protects unsent drafts before selecting a chat file", async () => {
  await openChat();
  const box = screen.getByLabelText("Message your coding agent");
  fireEvent.change(box, { target: { value: "Keep this draft" } });
  fireEvent.click(screen.getByRole("button", { name: "Import chat" }));
  expect(box).toHaveValue("Keep this draft");
  expect(mock.api).not.toHaveBeenCalledWith("chatFile.open");
});
