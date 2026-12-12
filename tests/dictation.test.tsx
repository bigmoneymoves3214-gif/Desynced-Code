import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useRef, useState } from "react";
import { DictationButton } from "../src/components/Dictation";

const mocks = vi.hoisted(() => ({
  api: vi.fn(async () => true),
  handler: null as null | ((event: any) => void),
}));
vi.mock("../src/lib/api", () => ({ api: mocks.api, native: true }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (_name: string, handler: typeof mocks.handler) => {
    mocks.handler = handler;
    return () => {
      if (mocks.handler === handler) mocks.handler = null;
    };
  },
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function Composer({ scope }: { scope: string }) {
  const [draft, setDraft] = useState("Review this");
  const input = useRef<HTMLTextAreaElement>(null);
  return (
    <>
      <textarea
        ref={input}
        aria-label="Draft"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
      />
      <DictationButton
        scope={scope}
        platform="macos"
        input={input}
        setDraft={setDraft}
        notify={vi.fn()}
      />
    </>
  );
}
it("inserts only the current recording's text and preserves typed edits", async () => {
  const view = render(<Composer scope="a" />);
  fireEvent.click(
    screen.getByRole("button", { name: "Transcribe microphone" }),
  );
  await waitFor(() =>
    expect(mocks.api).toHaveBeenCalledWith("dictation.start", {
      id: expect.any(String),
    }),
  );
  const [, { id }] = mocks.api.mock.calls[0] as unknown as [
    string,
    { id: string },
  ];
  const emit = (kind: string, text = "") =>
    mocks.handler?.({ payload: { id, kind, text } });
  await act(async () => emit("ready"));
  fireEvent.change(screen.getByLabelText("Draft"), {
    target: { value: "Review this file" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Stop dictation" }));
  expect(mocks.api).toHaveBeenCalledWith("dictation.stop", { id });
  await act(async () => emit("text", "and summarize the changes"));
  expect(screen.getByLabelText("Draft")).toHaveValue(
    "Review this file and summarize the changes",
  );
  view.rerender(<Composer scope="b" />);
  expect(mocks.api).toHaveBeenCalledWith("dictation.cancel", { id });
  await act(async () => emit("text", "late transcript"));
  expect(screen.getByLabelText("Draft")).toHaveValue(
    "Review this file and summarize the changes",
  );
});
