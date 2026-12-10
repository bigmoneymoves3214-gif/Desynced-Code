import {
  fireEvent,
  render,
  screen,
  cleanup,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DispatchEntry } from "../src/components/DispatchEntry";
vi.mock("../src/lib/dispatch", async () => ({
  ...(await vi.importActual<typeof import("../src/lib/dispatch")>(
    "../src/lib/dispatch",
  )),
  remote: true,
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it("pairs into the desktop workspace, shows actual context usage, sends a prompt and opens its diff", async () => {
  let paired = false;
  const session = {
    id: "s",
    title: "Fixture chat",
    projectId: "p",
    providerId: "provider",
    model: "fixture",
    status: "idle",
    createdAt: 1,
  };
  const requests: { path: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", async (path: string, options?: RequestInit) => {
    const body = options?.body ? JSON.parse(String(options.body)) : undefined;
    requests.push({ path, body });
    const json = (value: unknown, status = 200) => ({
      ok: status === 200,
      status,
      json: async () => value,
    });
    if (path === "/api/pair") {
      paired = true;
      return json({ paired: true });
    }
    if (!paired) return json({ error: "Pair this device" }, 401);
    if (path === "/api/state")
      return json({
        projects: [{ id: "p", name: "Sample project" }],
        providers: [
          {
            id: "provider",
            name: "Test model",
            kind: "openai",
            model: "fixture",
            contextWindow: 32000,
          },
        ],
        sessions: [session],
        permissionMode: "ask",
      });
    if (path === "/api/chats/s")
      return json({
        session,
        messages: [
          {
            id: "m",
            role: "assistant",
            createdAt: 1,
            content: 'Reviewed the file. <img src=x onerror="alert(1)">',
            usage: { inputTokens: 310, outputTokens: 12, estimatedCost: null },
          },
        ],
        approvals: [],
        changes: [{ id: "c", path: "sample.txt", status: "pending" }],
        preview: "",
      });
    if (path === "/api/chats/s/prompt") return json({ started: true });
    if (path === "/api/changes/c")
      return json({
        path: "sample.txt",
        diff: "--- a/sample.txt\n+++ b/sample.txt\n@@ -1 +1 @@\n-old\n+new",
      });
    throw Error("Unexpected request " + path);
  });
  const view = render(<DispatchEntry />);
  fireEvent.change(await screen.findByLabelText("Pairing code"), {
    target: { value: "123456" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Connect" }));
  const recent = await screen.findByRole("button", { name: "Fixture chat" });
  expect(requests).toContainEqual({
    path: "/api/pair",
    body: { code: "123456", name: "My phone" },
  });
  fireEvent.click(recent);
  await screen.findByText(/Reviewed the file/);
  expect(view.container.querySelector(".markdown img")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Open context details" }));
  expect(screen.getByRole("tooltip")).toHaveTextContent("322/32k");
  expect(await screen.findByText("310 input tokens")).toBeVisible();
  expect(screen.getByText("32,000")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Close context" }));
  fireEvent.change(screen.getByLabelText("Message your coding agent"), {
    target: { value: "Review this change" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send request" }));
  await waitFor(() =>
    expect(requests).toContainEqual({
      path: "/api/chats/s/prompt",
      body: { prompt: "Review this change" },
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Review changes" }));
  await screen.findByRole("heading", { name: "Change review" });
  await waitFor(() =>
    expect(view.container.querySelector(".diff-list")).toHaveTextContent("new"),
  );
  expect(view.container.querySelector(".diff-list script")).toBeNull();
});
