import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { Chat } from "../src/components/Chat";
import { emptyState } from "../src/lib/api";
const mocks = vi.hoisted(() => ({
  api: vi.fn(),
  drop: null as null | ((event: any) => void),
  unlisten: vi.fn(),
  open: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: mocks.open }));
vi.mock("../src/lib/api", async (original) => ({
  ...(await original<any>()),
  native: true,
  api: mocks.api,
}));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({
    onDragDropEvent: async (callback: any) => {
      mocks.drop = callback;
      return mocks.unlisten;
    },
  }),
}));
vi.mock("../src/components/Terminal", () => ({ TerminalOutput: () => null }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
function setup(draft = "") {
  const props = {
    data: { ...emptyState, hostPlatform: "macos" },
    project: { id: "p", name: "Project", path: "/project", createdAt: 1 },
    messages: [],
    streaming: "",
    events: [],
    draft,
    setDraft: vi.fn(),
    send: vi.fn(async () => true),
    cancel: vi.fn(),
    addProject: vi.fn(),
    chooseProject: vi.fn(),
    providerId: "",
    chooseProvider: vi.fn(),
    chooseEffort: vi.fn(async () => {}),
    choosePermission: vi.fn(async () => {}),
    enabledSkills: [],
    chooseSkills: vi.fn(async () => {}),
    refresh: vi.fn(async () => {}),
    settings: vi.fn(),
    changes: vi.fn(),
    notify: vi.fn(),
    openContext: vi.fn(),
  };
  return { ...render(<Chat {...props} />), props };
}
it("handles native file/folder drops, sends references, and cleans up the listener", async () => {
  mocks.api.mockResolvedValue({
    attachments: [
      {
        name: "sources",
        path: ".desynced/attachments/id/sources",
        directory: true,
      },
      { name: "main.cpp", path: "main.cpp" },
    ],
    warnings: [],
  });
  const view = setup();
  await act(async () =>
    mocks.drop?.({
      payload: {
        type: "drop",
        paths: ["/external/sources", "/project/main.cpp"],
      },
    }),
  );
  expect(await screen.findByText("sources")).toBeInTheDocument();
  expect(mocks.api).toHaveBeenCalledWith("attachment.import", {
    projectId: "p",
    paths: ["/external/sources", "/project/main.cpp"],
  });
  fireEvent.click(screen.getByRole("button", { name: "Send request" }));
  await waitFor(() =>
    expect(view.props.send).toHaveBeenCalledWith(
      expect.stringContaining(
        'User-attached folder: ".desynced/attachments/id/sources"',
      ),
    ),
  );
  view.unmount();
  expect(mocks.unlisten).toHaveBeenCalled();
});
it("pastes copied files and preserves normal text replacement", async () => {
  mocks.api.mockImplementation(async (action: string) =>
    action === "attachment.clipboard"
      ? { paths: ["/external/folder"], text: "" }
      : {
          attachments: [
            {
              name: "folder",
              path: ".desynced/attachments/id/folder",
              directory: true,
            },
          ],
          warnings: [],
        },
  );
  const view = setup("before after");
  const input = screen.getByRole("textbox", {
    name: "Message your coding agent",
  }) as HTMLTextAreaElement;
  fireEvent.keyDown(input, { key: "v", metaKey: true });
  expect(await screen.findByText("folder")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Remove folder" }));
  mocks.api.mockResolvedValue({ paths: [], text: "replacement" });
  input.setSelectionRange(0, 6);
  fireEvent.keyDown(input, { key: "v", metaKey: true });
  await waitFor(() =>
    expect(view.props.setDraft).toHaveBeenCalledWith("replacement after"),
  );
});
it("does not add a late import into a different chat", async () => {
  let finish!: (v: unknown) => void;
  mocks.api.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const view = setup();
  await act(async () =>
    mocks.drop?.({ payload: { type: "drop", paths: ["/external/folder"] } }),
  );
  view.rerender(
    <Chat
      {...view.props}
      project={{ id: "other", name: "Other", path: "/other", createdAt: 1 }}
    />,
  );
  await act(async () =>
    finish({ attachments: [{ name: "late", path: "late" }], warnings: [] }),
  );
  expect(screen.queryByText("late")).not.toBeInTheDocument();
});

it("clears old project references when switching the workspace", async () => {
  mocks.api.mockResolvedValue({
    attachments: [{ name: "old", path: "old.txt" }],
    warnings: [],
  });
  const view = setup();
  await act(async () =>
    mocks.drop?.({ payload: { type: "drop", paths: ["/project/old.txt"] } }),
  );
  expect(await screen.findByText("old")).toBeInTheDocument();
  view.rerender(
    <Chat
      {...view.props}
      project={{ id: "other", name: "Other", path: "/other", createdAt: 1 }}
    />,
  );
  expect(screen.queryByText("old")).not.toBeInTheDocument();
});

it("ignores a file picker opened in a workspace that has since changed", async () => {
  let finish!: (paths: string[]) => void;
  mocks.open.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  mocks.api.mockResolvedValue({
    attachments: [{ name: "late", path: "late.txt" }],
    warnings: [],
  });
  const view = setup();
  fireEvent.click(screen.getByRole("button", { name: "Attach files" }));
  view.rerender(
    <Chat
      {...view.props}
      project={{ id: "other", name: "Other", path: "/other", createdAt: 1 }}
    />,
  );
  await act(async () => finish(["/external/late.txt"]));
  expect(mocks.api).not.toHaveBeenCalled();
  expect(screen.queryByText("late")).not.toBeInTheDocument();
});
