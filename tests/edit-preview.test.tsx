import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { EditPreview } from "../src/components/EditPreview";
import { api } from "../src/lib/api";
vi.mock("../src/lib/api", () => ({
  api: vi
    .fn()
    .mockImplementation(async (action) =>
      action === "change.diff"
        ? "--- a/main.ts\n+++ b/main.ts\n@@ -1,1 +1,1 @@\n-old\n+new\n"
        : true,
    ),
  isRunning: () => false,
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const change = {
  id: "edit-1",
  sessionId: "s",
  path: "src/main.ts",
  before: "old\n",
  after: "new\n",
  status: "pending",
  createdAt: 1,
};
it("expands a file row inline into colored additions/removals and reviews the real snapshot", async () => {
  const refresh = vi.fn().mockResolvedValue(undefined);
  render(
    <EditPreview
      change={change}
      disabled={false}
      refresh={refresh}
      notify={() => {}}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Review src/main.ts" }));
  await waitFor(() =>
    expect(
      screen
        .getByRole("region", { name: "Diff for src/main.ts" })
        .querySelector(".diff-line.add"),
    ).toHaveTextContent("new"),
  );
  expect(
    screen
      .getByRole("region", { name: "Diff for src/main.ts" })
      .querySelector(".diff-line.remove"),
  ).toHaveTextContent("old");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Review src/main.ts" }),
  ).toHaveAttribute("aria-expanded", "true");
  fireEvent.click(screen.getByRole("button", { name: "Revert" }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith("change.review", {
      id: "edit-1",
      accept: false,
    }),
  );
  expect(refresh).toHaveBeenCalled();
});
it("blocks restoring a snapshot while the agent is still running", async () => {
  render(
    <EditPreview
      change={change}
      disabled
      refresh={vi.fn()}
      notify={() => {}}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Review src/main.ts" }));
  expect(screen.getByRole("button", { name: "Revert" })).toBeDisabled();
});

it("collapses and reopens the same inline diff, retaining its selected view", async () => {
  render(
    <EditPreview
      change={change}
      disabled={false}
      refresh={vi.fn()}
      notify={() => {}}
    />,
  );
  const toggle = screen.getByRole("button", { name: "Review src/main.ts" });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("region")).not.toBeInTheDocument();
  fireEvent.click(toggle);
  const region = screen.getByRole("region", { name: "Changes to src/main.ts" });
  expect(toggle.getAttribute("aria-controls")).toBe(region.id);
  fireEvent.click(screen.getByRole("button", { name: "Split" }));
  expect(
    screen.getByRole("region", { name: "Split diff for src/main.ts" }),
  ).toHaveTextContent("old");
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("region")).not.toBeInTheDocument();
  fireEvent.click(toggle);
  expect(screen.getByRole("button", { name: "Split" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith("change.diff", { id: change.id }),
  );
});
