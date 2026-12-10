import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ChatHistory } from "../src/components/ChatHistory";
import { api } from "../src/lib/api";
vi.mock("../src/lib/api", () => ({ api: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it("requires a second explicit confirmation with the affected paths before changing files", async () => {
  const onChange = vi.fn(async () => {});
  vi.mocked(api).mockResolvedValueOnce({
    token: "t",
    paths: ["src/model.rs"],
    messages: 3,
  });
  render(
    <ChatHistory
      id="s"
      message="m"
      active={false}
      onChange={onChange}
      notify={vi.fn()}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Revert to this message" }),
  );
  const checkbox = await screen.findByRole("checkbox");
  expect(checkbox).not.toBeChecked();
  fireEvent.click(checkbox);
  fireEvent.click(screen.getByRole("button", { name: "Review file revert" }));
  expect(
    screen.getByRole("dialog", { name: "Revert chat and file changes?" }),
  ).toHaveTextContent("src/model.rs");
  expect(api).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(api).toHaveBeenCalledTimes(1);
  vi.mocked(api)
    .mockResolvedValueOnce({
      token: "t2",
      paths: ["src/model.rs"],
      messages: 3,
    })
    .mockResolvedValueOnce({ draft: "Original request" });
  fireEvent.click(
    screen.getByRole("button", { name: "Revert to this message" }),
  );
  fireEvent.click(await screen.findByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Review file revert" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Revert chat and files" }),
  );
  await waitFor(() =>
    expect(onChange).toHaveBeenCalledWith(undefined, "Original request"),
  );
  expect(api).toHaveBeenLastCalledWith("chat.history", {
    id: "s",
    mode: "revert",
    message: "m",
    token: "t2",
    files: true,
  });
});
