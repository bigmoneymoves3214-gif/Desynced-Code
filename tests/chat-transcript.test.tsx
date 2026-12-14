import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ChatTranscript } from "../src/components/ChatTranscript";
import { groupTranscript } from "../src/lib/transcript";
import type { Bootstrap, Message, Session } from "../src/lib/types";
import { api } from "../src/lib/api";
vi.mock("../src/lib/api", () => ({ api: vi.fn() }));
vi.mock("../src/components/Markdown", () => ({
  Markdown: ({ text }: { text: string }) => <div>{text}</div>,
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const message = (id: string, role: string, content: string): Message => ({
  id,
  role,
  content,
  sessionId: "s",
  toolCalls: [],
  toolCallId: null,
  createdAt: 1,
  usage: { inputTokens: 0, outputTokens: 0, estimatedCost: null },
});
const user = message("u", "user", "Fix the issue");
const first = {
  ...message("a", "assistant", "Checking the source"),
  toolCalls: [
    { id: "t", name: "execute_command", arguments: { command: "npm test" } },
  ],
};
const second = {
  ...message("b", "assistant", "Checking again"),
  toolCalls: [
    { id: "t2", name: "read_file", arguments: { path: "README.md" } },
  ],
};
const final = message("f", "assistant", "Fixed and tested.");
const props = {
  session: { id: "s" } as Session,
  author: { model: "deepseek-chat", provider: "deepseek" },
  data: { changes: [] } as unknown as Bootstrap,
  toolResults: new Map(),
  refresh: vi.fn(async () => {}),
  notify: vi.fn(),
  onHistoryChange: vi.fn(async () => {}),
  active: false,
  streaming: "",
  status: "Working…",
};
it("groups tool steps under one model heading and keeps the final answer outside collapsed activity", () => {
  const { container } = render(
    <ChatTranscript {...props} messages={[user, first, second, final]} />,
  );
  expect(screen.getAllByText("deepseek-chat")).toHaveLength(1);
  const activity = container.querySelector(".run-activity")!;
  expect(activity).not.toHaveAttribute("open");
  expect(activity).toHaveTextContent("npm test");
  expect(container.querySelector(".final-answer")).toHaveTextContent(
    "Fixed and tested.",
  );
  expect(screen.getByText("Branch chat")).toBeVisible();
  expect(container.querySelectorAll(".run-step")).toHaveLength(2);
});
it("keeps the active run and expanded activity mounted when a streamed answer arrives", () => {
  const { container, rerender } = render(
    <ChatTranscript {...props} active messages={[user, first]} />,
  );
  const activity = container.querySelector("details") as HTMLDetailsElement;
  activity.open = true;
  rerender(
    <ChatTranscript
      {...props}
      active
      streaming="The result is"
      messages={[user, first, second]}
    />,
  );
  expect(container.querySelector("details")).toBe(activity);
  expect(activity.open).toBe(true);
  expect(screen.getAllByText("deepseek-chat")).toHaveLength(1);
  expect(screen.getByText("The result is")).toBeVisible();
});
it("branches the finished chat from its final answer", async () => {
  const branch = { id: "branch" };
  vi.mocked(api).mockResolvedValueOnce(branch);
  render(<ChatTranscript {...props} messages={[user, first, final]} />);
  fireEvent.click(screen.getByText("Branch chat"));
  await waitFor(() =>
    expect(props.onHistoryChange).toHaveBeenCalledWith(branch, undefined),
  );
  expect(api).toHaveBeenCalledWith(
    "chat.history",
    expect.objectContaining({ id: "s", message: "f", mode: "branch" }),
  );
});
it("keeps screenshots in the run but separates real steering messages and followups", () => {
  const screenshot = {
    ...message("image", "user", "Evidence"),
    observation: true,
  };
  const tool = { ...message("tool", "tool", "{}"), toolCallId: "t" };
  const steer = message("steer", "user", "Use another approach");
  const groups = groupTranscript(
    [user, first, tool, screenshot, steer, final],
    false,
  );
  expect(groups.map((g) => g.kind)).toEqual([
    "user",
    "assistant",
    "user",
    "assistant",
  ]);
  expect(groups[1].messages.map((m) => m.id)).toEqual(["a", "image"]);
  expect(groupTranscript([user], true)[1].id).toBe(
    groupTranscript([user, first], true)[1].id,
  );
});

it("shows the web query and linked sources without rendering markup from results", () => {
  const search = {
    ...first,
    toolCalls: [
      { id: "web", name: "web_search", arguments: { query: "Tokio docs" } },
    ],
  };
  const results = [
    {
      title: "Tutorial",
      url: "https://tokio.rs/tokio/tutorial",
      snippet: "<b>untrusted</b>",
    },
    { title: "Unsafe", url: "javascript:alert(1)" },
    { title: "File", url: "file:///tmp/local" },
  ];
  const { container } = render(
    <ChatTranscript
      {...props}
      messages={[user, search, final]}
      toolResults={new Map([["web", { result: { results } }]])}
    />,
  );
  fireEvent.click(container.querySelector(".run-activity > summary")!);
  fireEvent.click(screen.getByText("Tokio docs"));
  expect(screen.getByRole("link", { name: "Tutorial" })).toHaveAttribute(
    "href",
    results[0].url,
  );
  expect(screen.getByText("tokio.rs")).toBeVisible();
  expect(screen.getByText("<b>untrusted</b>")).toBeVisible();
  expect(screen.queryByText("Unsafe")).toBeNull();
  expect(screen.queryByText("File")).toBeNull();
});
