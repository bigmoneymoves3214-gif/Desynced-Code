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
