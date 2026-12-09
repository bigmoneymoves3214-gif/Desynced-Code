import React from "react";
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { DispatchSettings } from "../src/components/DispatchSettings";
import { api } from "../src/lib/api";
vi.mock("../src/lib/api", async () => ({
  ...(await vi.importActual<typeof import("../src/lib/api")>("../src/lib/api")),
  native: true,
  api: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it("enables Dispatch through native IPC and generates a pairing code", async () => {
  vi.mocked(api).mockImplementation(async (action) => {
    if (action === "dispatch.status")
      return { enabled: false, port: 43821, devices: [] } as never;
    return {
      enabled: true,
      port: 43821,
      addresses: ["http://192.168.1.5:43821"],
      devices: [],
      pairing:
        action === "dispatch.pair"
          ? { code: "123456", expiresAt: Math.floor(Date.now() / 1000) + 120 }
          : null,
    } as never;
  });
  render(<DispatchSettings notify={() => {}} />);
  await waitFor(() => expect(api).toHaveBeenCalledWith("dispatch.status"));
  fireEvent.click(screen.getByRole("button", { name: "Enable Dispatch" }));
  await screen.findByText("http://192.168.1.5:43821");
  expect(api).toHaveBeenCalledWith("dispatch.enable", {
    enabled: true,
    port: 43821,
  });
  fireEvent.click(screen.getByRole("button", { name: "Generate code" }));
  expect(await screen.findByLabelText("Pairing code")).toHaveTextContent(
    "123456",
  );
  fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith("dispatch.enable", {
      enabled: false,
      port: 43821,
    }),
  );
});
it("phone pairing, prompts and diff rendering keep model output as text", async () => {
  vi.useFakeTimers();
  document.body.innerHTML = readFileSync(
    "src-tauri/dispatch/index.html",
    "utf8",
  );
  let paired = false;
  const requests: {
    path: string;
    body: Record<string, unknown> | undefined;
  }[] = [];
  const snapshot = {
    session: { id: "s", status: "idle" },
    messages: [
      {
        id: "m",
        role: "assistant",
        content: '<img src=x onerror="alert(1)">hello',
      },
    ],
    preview: "",
    approvals: [],
    changes: [{ id: "c", path: "a.txt", status: "pending" }],
  };
  const fetch = vi.fn(async (path: string, options?: RequestInit) => {
    const body = options?.body ? JSON.parse(String(options.body)) : undefined;
    requests.push({ path, body });
    let value: unknown = {};
    let status = 200;
    if (path === "/api/pair") {
      paired = true;
      value = { paired: true };
    } else if (!paired) {
      status = 401;
      value = { error: "Pair this device" };
    } else if (path === "/api/state")
      value = {
        projects: [{ id: "p", name: "Project" }],
        providers: [{ id: "provider", name: "Model", model: "fixture" }],
        sessions: [{ id: "s", title: "Chat" }],
        permissionMode: "ask",
      };
    else if (path === "/api/chats/s") value = snapshot;
    else if (path === "/api/changes/c")
      value = {
        path: "a.txt",
        diff: "--- a.txt\n+++ a.txt\n-old\n+<script>new</script>",
      };
    return { ok: status < 400, status, json: async () => value };
  });
  vi.stubGlobal("fetch", fetch);
  HTMLDialogElement.prototype.showModal = vi.fn();
  new Function(readFileSync("src-tauri/dispatch/app.js", "utf8"))();
  await vi.advanceTimersByTimeAsync(0);
  (document.getElementById("pair-code") as HTMLInputElement).value = "123456";
  fireEvent.submit(document.getElementById("pair-form")!);
  await vi.advanceTimersByTimeAsync(0);
  expect(requests).toContainEqual({
    path: "/api/pair",
    body: { code: "123456", name: "My phone" },
  });
  fireEvent.change(document.getElementById("chats")!, {
    target: { value: "s" },
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(document.querySelector("#messages img")).toBeNull();
  expect(document.getElementById("messages")).toHaveTextContent(
    '<img src=x onerror="alert(1)">hello',
  );
  fireEvent.click(document.querySelector(".change")!);
  await vi.advanceTimersByTimeAsync(0);
  expect(document.querySelector("#diff .added")).toHaveTextContent(
    "+<script>new</script>",
  );
  expect(document.querySelector("#diff script")).toBeNull();
  (document.getElementById("prompt") as HTMLTextAreaElement).value =
    "Fix this on my computer";
  fireEvent.submit(document.getElementById("prompt-form")!);
  await vi.advanceTimersByTimeAsync(0);
  expect(requests).toContainEqual({
    path: "/api/chats/s/prompt",
    body: { prompt: "Fix this on my computer" },
  });
});
