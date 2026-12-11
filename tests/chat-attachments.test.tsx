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
vi.mock("../src/components/Terminal", () => ({ TerminalOutput: () => null }));
const previousScroll = HTMLElement.prototype.scrollIntoView;
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  HTMLElement.prototype.scrollIntoView = previousScroll;
});
it("reports pending and loaded attachments so navigation guards can preserve them", async () => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
  const changed = vi.fn();
  const props = {
    data: emptyState,
    project: { id: "p", name: "Project", path: "/project", createdAt: 1 },
    messages: [],
    streaming: "",
    events: [],
    draft: "",
    setDraft: vi.fn(),
    send: vi.fn(async () => false),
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
    onAttachmentsChange: changed,
  };
  const view = render(<Chat {...props} openContext={() => {}} />);
  expect(changed).toHaveBeenLastCalledWith(0);
  let finish!: (text: string) => void;
  const file = new File(["fixture"], "driver-notes.txt", {
    type: "text/plain",
  });
  Object.defineProperty(file, "text", {
    value: () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
  });
  fireEvent.change(view.container.querySelector('input[type="file"]')!, {
    target: { files: [file] },
  });
  expect(changed).toHaveBeenLastCalledWith(1);
  await act(async () => {
    finish("Notes for the debugging task.");
  });
  expect(await screen.findByText("driver-notes.txt")).toBeInTheDocument();
  expect(changed).toHaveBeenLastCalledWith(1);
  fireEvent.click(
    screen.getByRole("button", { name: "Remove driver-notes.txt" }),
  );
  await waitFor(() => expect(changed).toHaveBeenLastCalledWith(0));
  fireEvent.change(view.container.querySelector('input[type="file"]')!, {
    target: { files: [file] },
  });
  expect(changed).toHaveBeenLastCalledWith(1);
  await act(async () => {
    finish("Second attachment.");
  });
  await screen.findByText("driver-notes.txt");
  view.unmount();
  expect(changed).toHaveBeenLastCalledWith(0);
  HTMLElement.prototype.scrollIntoView = previousScroll;
});

it("builds attachment references without inlining file contents", async () => {
  const { attachmentPrompt, droppedFiles } =
    await import("../src/lib/attachments");
  const file = new File(["source"], "main.cpp");
  const files = await droppedFiles({
    items: [],
    files: [file],
  } as unknown as DataTransfer);
  expect(files.map((f) => f.name)).toEqual(["main.cpp"]);
  const prompt = attachmentPrompt({
    name: "sources",
    path: ".desynced/attachments/id/sources",
    directory: true,
  });
  expect(prompt).toContain("folder");
  expect(prompt).toContain("workspace tools");
  expect(prompt).not.toContain("source contents");
});
it("collects every batch in a dropped folder and keeps relative paths", async () => {
  const { droppedFiles } = await import("../src/lib/attachments");
  const entry = (name: string) => ({
    name,
    isFile: true,
    file: (done: (f: File) => void) => done(new File([name], name)),
  });
  const batches = [[entry("a.cpp")], [entry("b.h")], []];
  const folder = {
    name: "src",
    isDirectory: true,
    createReader: () => ({
      readEntries: (done: (v: unknown[]) => void) => done(batches.shift()!),
    }),
  };
  const result = await droppedFiles({
    items: [{ kind: "file", webkitGetAsEntry: () => folder }],
    files: [],
  } as unknown as DataTransfer);
  expect(result.map((f) => f.name)).toEqual(["src/a.cpp", "src/b.h"]);
});
