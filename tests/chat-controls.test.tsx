import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { reconcileControls } from "../src/lib/chat-controls";
import { QueuedPrompts } from "../src/components/QueuedPrompts";
afterEach(cleanup);
const queued = { id: "q", text: "Please change direction", steering: true };
it("does not resurrect a consumed message when the steer response arrives after its consumption event", () => {
  const current = { s: { revision: 3, queue: [], goal: null } };
  expect(
    reconcileControls(current, {
      s: { revision: 2, queue: [queued], goal: null },
    }),
  ).toEqual(current);
  expect(
    reconcileControls(current, {
      s: { revision: 4, queue: [{ ...queued, id: "new" }], goal: null },
    }).s.queue[0].id,
  ).toBe("new");
  expect(
    reconcileControls(current, { s: { queue: [queued], goal: null } }),
  ).toEqual(current);
});
it("keeps X usable during a pending steer and independently removes another queued message", async () => {
  let finish!: () => void;
  const action = vi.fn((_id, mode) =>
    mode === "steer"
      ? new Promise<void>((resolve) => {
          finish = resolve;
        })
      : Promise.resolve(),
  );
  render(
    <QueuedPrompts
      queue={[
        { ...queued, steering: false },
        { ...queued, id: "other", steering: false },
      ]}
      action={action}
      notify={vi.fn()}
      waitingForTool={false}
    />,
  );
  fireEvent.click(screen.getAllByRole("button", { name: "Steer" })[0]);
  const remove = screen.getAllByRole("button", {
    name: "Remove queued message",
  });
  expect(remove[0]).toBeEnabled();
  expect(remove[1]).toBeEnabled();
  fireEvent.click(remove[0]);
  fireEvent.click(remove[1]);
  await waitFor(() => expect(action).toHaveBeenCalledWith("q", "remove"));
  expect(action).toHaveBeenCalledWith("other", "remove");
  finish();
});
it("explains the current-tool boundary while still allowing cancellation", () => {
  render(
    <QueuedPrompts
      queue={[queued]}
      action={vi.fn()}
      notify={vi.fn()}
      waitingForTool
    />,
  );
  expect(
    screen.getByRole("button", { name: "After current tool" }),
  ).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Remove queued message" }),
  ).toBeEnabled();
});
