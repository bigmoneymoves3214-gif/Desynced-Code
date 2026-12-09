import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react";
import { CreateVM } from "../src/components/CreateVM";
import { api } from "../src/lib/api";
vi.mock("../src/lib/api", () => ({
  api: vi.fn(),
  chooseDirectory: vi.fn().mockResolvedValue("C:\\VMs"),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn().mockResolvedValue("C:\\Windows.iso"),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it("creates an ISO-backed VM with native resource keys and reports installation required", async () => {
  vi.mocked(api).mockImplementation(async (action) =>
    action === "vm.inventory"
      ? { switches: [] }
      : { target: { id: "guest-1" }, installationRequired: true },
  );
  const created = vi.fn().mockResolvedValue(undefined),
    close = vi.fn();
  render(<CreateVM close={close} created={created} notify={() => {}} />);
  fireEvent.click(screen.getAllByRole("button", { name: "Choose…" })[0]);
  await waitFor(() =>
    expect(screen.getByLabelText("Windows ISO")).toHaveValue("C:\\Windows.iso"),
  );
  fireEvent.click(screen.getAllByRole("button", { name: "Choose…" })[1]);
  await waitFor(() =>
    expect(screen.getByLabelText("VM storage")).toHaveValue("C:\\VMs"),
  );
  fireEvent.click(screen.getByLabelText(/Expose nested virtualization/));
  fireEvent.click(screen.getByRole("button", { name: "Create VM" }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith("vm.create", {
      config: expect.objectContaining({
        sourceKind: "iso",
        sourcePath: "C:\\Windows.iso",
        storageDirectory: "C:\\VMs",
        memoryGib: 8,
        diskGib: 80,
        nestedVirtualization: true,
      }),
    }),
  );
  await waitFor(() =>
    expect(created).toHaveBeenCalledWith({ id: "guest-1" }, true),
  );
  expect(close).toHaveBeenCalled();
});
it("retains the creation form and surfaces a native creation failure", async () => {
  vi.mocked(api).mockImplementation(async (action) => {
    if (action === "vm.inventory") return { switches: [] };
    throw new Error("Hyper-V access denied");
  });
  const notify = vi.fn(),
    close = vi.fn();
  render(<CreateVM close={close} created={vi.fn()} notify={notify} />);
  fireEvent.submit(
    screen.getByRole("button", { name: "Create VM" }).closest("form")!,
  );
  await waitFor(() =>
    expect(notify).toHaveBeenCalledWith(
      expect.stringContaining("Hyper-V access denied"),
      true,
    ),
  );
  expect(close).not.toHaveBeenCalled();
});
