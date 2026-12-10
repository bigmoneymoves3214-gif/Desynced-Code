import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  ExternalChatDialog,
  ExternalChatSidebar,
  ExternalChatsSection,
} from "../src/components/ExternalChats";
import { api, emptyState } from "../src/lib/api";
import type { Bootstrap, ExternalChat, Session } from "../src/lib/types";
vi.mock("../src/lib/api", async () => ({
  ...(await vi.importActual<typeof import("../src/lib/api")>("../src/lib/api")),
  api: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const chat: ExternalChat = {
  id: "external-1",
  source: "codex",
  title: "Driver investigation",
  cwd: "C:\\Dev\\Driver",
  modifiedAt: 1700000000,
  messageCount: 2,
  warnings: [],
};
const provider = {
  config: {
    id: "provider",
    name: "Configured model",
    kind: "openai",
    model: "fixture",
    endpoint: "https://api.openai.com/v1",
    capabilities: {
      tools: true,
      vision: false,
      streaming: true,
      reasoning: false,
      structuredOutput: false,
      contextWindow: 32000,
      maxOutput: 4096,
      source: "fixture",
    },
    inputPrice: null,
    outputPrice: null,
  },
  hasKey: true,
};
const data: Bootstrap = {
  ...emptyState,
  projects: [
    { id: "wrong", name: "Other project", path: "/other", createdAt: 1 },
    {
      id: "matching",
      name: "Driver project",
      path: "\\\\?\\c:\\dev\\driver\\",
      createdAt: 1,
    },
  ],
  providers: [provider],
};
const copy: Session = {
  id: "copy",
  title: "Driver investigation",
  projectId: "matching",
  providerId: "provider",
  model: "fixture",
  status: "idle",
  createdAt: 1,
};
function props() {
  return {
    chat,
    data,
    currentProjectId: "wrong",
    currentProviderId: "provider",
    close: vi.fn(),
    canContinue: vi.fn(() => true),
    onContinue: vi.fn(),
    refresh: vi.fn(async () => {}),
  };
}
it("keeps external chats in a distinct compact section with real source icons", () => {
  const onOpen = vi.fn(),
    onViewAll = vi.fn();
  const chats = Array.from({ length: 10 }, (_, i) => ({
    ...chat,
    id: String(i),
    title: `Thread ${i}`,
    source: i % 2 ? ("claude" as const) : ("codex" as const),
    modifiedAt: i,
  }));
  const { container } = render(
    <ExternalChatSidebar chats={chats} onOpen={onOpen} onViewAll={onViewAll} />,
  );
  expect(screen.getByText("From other apps")).toBeInTheDocument();
  expect(screen.queryByText("Thread 0")).not.toBeInTheDocument();
  expect(screen.getByText("Thread 9")).toBeInTheDocument();
  expect(container.querySelector('img[src="/brands/openai.svg"]')).toBeTruthy();
  expect(
    container.querySelector('img[src="/brands/anthropic.svg"]'),
  ).toBeTruthy();
  fireEvent.click(screen.getByText("Thread 9"));
  expect(onOpen).toHaveBeenCalledWith(chats[9]);
  fireEvent.click(
    screen.getByRole("button", { name: "View all external chats" }),
  );
  expect(onViewAll).toHaveBeenCalledOnce();
});
it("filters external history separately from Desynced conversations", () => {
  render(
    <ExternalChatsSection
      chats={[
        chat,
        { ...chat, id: "claude", source: "claude", title: "PDB review" },
      ]}
      onOpen={() => {}}
      onRefresh={() => {}}
    />,
  );
  fireEvent.change(screen.getByLabelText("Search external chats"), {
    target: { value: "Claude" },
  });
  expect(screen.getByText("PDB review")).toBeInTheDocument();
  expect(screen.queryByText("Driver investigation")).not.toBeInTheDocument();
});
it("previews offline text safely and copies only after explicit continuation", async () => {
  vi.mocked(api).mockImplementation(async (action) => {
    if (action === "external.preview")
      return {
        chat,
        messages: [
          { role: "user", content: '<img src=x onerror="alert(1)">' },
          { role: "assistant", content: "Check exact symbols." },
        ],
        warnings: [],
      } as never;
    if (action === "external.import") return copy as never;
    throw Error("Unexpected action");
  });
  const p = props();
  render(<ExternalChatDialog {...p} />);
  expect(
    await screen.findByText('<img src=x onerror="alert(1)">'),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("dialog").querySelector(".external-transcript img"),
  ).toBeNull();
  expect(screen.getByLabelText("Project for copied chat")).toHaveTextContent(
    "Driver project",
  );
  expect(screen.getByLabelText("Provider for copied chat")).toHaveTextContent(
    "Configured model",
  );
  expect(api).toHaveBeenCalledWith("external.preview", { id: "external-1" });
  expect(
    vi.mocked(api).mock.calls.some(([action]) => action === "external.import"),
  ).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Continue in Desynced" }));
  await waitFor(() => expect(p.onContinue).toHaveBeenCalledWith(copy));
  expect(api).toHaveBeenCalledWith("external.import", {
    id: "external-1",
    projectId: "matching",
    providerId: "provider",
  });
  expect(p.refresh).toHaveBeenCalledOnce();
  expect(
    vi.mocked(api).mock.calls.some(([action]) => action === "agent.start"),
  ).toBe(false);
});
it("opens an existing local copy without duplicating its history", async () => {
  const copied = { ...chat, importedSessionId: "copy" };
  vi.mocked(api).mockResolvedValue({
    chat: copied,
    messages: [{ role: "user", content: "Original conversation" }],
    importable: false,
  } as never);
  const p = { ...props(), chat: copied, data: { ...data, sessions: [copy] } };
  render(<ExternalChatDialog {...p} />);
  const button = await screen.findByRole("button", {
    name: "Open existing copy",
  });
  await waitFor(() => expect(button).not.toBeDisabled());
  fireEvent.click(button);
  expect(p.onContinue).toHaveBeenCalledWith(copy);
  expect(
    vi.mocked(api).mock.calls.some(([action]) => action === "external.import"),
  ).toBe(false);
});
it("preserves an unsent draft by refusing continuation when the parent guard blocks it", async () => {
  vi.mocked(api).mockResolvedValue({
    chat,
    messages: [{ role: "user", content: "Original conversation" }],
  } as never);
  const p = { ...props(), canContinue: vi.fn(() => false) };
  render(<ExternalChatDialog {...p} />);
  const button = screen.getByRole("button", { name: "Continue in Desynced" });
  await waitFor(() => expect(button).not.toBeDisabled());
  fireEvent.click(button);
  expect(p.canContinue).toHaveBeenCalledOnce();
  expect(p.onContinue).not.toHaveBeenCalled();
  expect(
    vi.mocked(api).mock.calls.some(([action]) => action === "external.import"),
  ).toBe(false);
});
it("shows source truncation and actionable copy errors without dismissing the preview", async () => {
  vi.mocked(api).mockImplementation(async (action) => {
    if (action === "external.preview")
      return {
        chat,
        messages: [{ role: "assistant", content: "Visible excerpt" }],
        warnings: ["Source history was partial."],
        truncated: true,
      } as never;
    throw Error("The source chat could not be copied.");
  });
  const p = props();
  render(<ExternalChatDialog {...p} />);
  expect(await screen.findByText("Visible excerpt")).toBeInTheDocument();
  expect(screen.getByText("Source history was partial.")).toBeInTheDocument();
  expect(
    screen.getByText(/Preview shows the latest 1 visible messages/),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Continue in Desynced" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The source chat could not be copied.",
  );
  expect(p.onContinue).not.toHaveBeenCalled();
});

it("keeps incomplete sources preview-only instead of offering an import that cannot finish", async () => {
  vi.mocked(api).mockResolvedValue({
    chat,
    messages: [{ role: "user", content: "Visible excerpt" }],
    warnings: ["Saved history was incomplete."],
    truncated: true,
    importable: false,
  } as never);
  const p = props();
  render(<ExternalChatDialog {...p} />);
  await screen.findByText("Visible excerpt");
  const button = screen.getByRole("button", { name: "Continue in Desynced" });
  expect(button).toBeDisabled();
  expect(
    screen.getByText(/This source cannot be continued/),
  ).toBeInTheDocument();
  expect(
    screen.queryByText(/Continuing copies supported history/),
  ).not.toBeInTheDocument();
  fireEvent.click(button);
  expect(
    vi.mocked(api).mock.calls.some(([action]) => action === "external.import"),
  ).toBe(false);
});
it("keeps select focus across dialog updates and calls the latest close callback", async () => {
  vi.mocked(api).mockResolvedValue({
    chat,
    messages: [{ role: "user", content: "Original conversation" }],
    importable: true,
  } as never);
  const p = props();
  const view = render(<ExternalChatDialog {...p} />);
  await screen.findByText("Original conversation");
  const project = screen.getByLabelText("Project for copied chat");
  project.focus();
  fireEvent.keyDown(project, { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: "Other project" }));
  await waitFor(() => expect(project).toHaveFocus());
  expect(project).toHaveTextContent("Other project");
  const latestClose = vi.fn();
  view.rerender(<ExternalChatDialog {...p} close={latestClose} />);
  expect(project).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));
  expect(latestClose).toHaveBeenCalledOnce();
  expect(p.close).not.toHaveBeenCalled();
});

it("surfaces automatic discovery errors instead of implying there is simply no history", () => {
  render(
    <ExternalChatSidebar
      chats={[]}
      error="Permission denied while reading local history"
      onOpen={() => {}}
      onViewAll={() => {}}
    />,
  );
  expect(
    screen.getByText(/Some local history could not be read/),
  ).toHaveAttribute("title", "Permission denied while reading local history");
  expect(
    screen.queryByText(/Locally saved Codex and Claude Code chats appear here/),
  ).not.toBeInTheDocument();
});
