import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  CodeIntelligenceSettings,
  RepositoryMap,
} from "../src/components/CodeIntelligence";
import { api } from "../src/lib/api";
vi.mock("../src/lib/api", () => ({ native: true, api: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it("saves server configuration without starting a process", async () => {
  vi.mocked(api).mockResolvedValue([]);
  render(<CodeIntelligenceSettings notify={vi.fn()} />);
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Add server" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Add server" }));
  expect(screen.getByDisplayValue("clangd")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Save servers" }));
  await waitFor(() =>
    expect(api).toHaveBeenLastCalledWith("code.lsp", {
      servers: [{ language: "cpp", command: "clangd", args: [] }],
    }),
  );
});
it("keeps indexing on demand and shows limits and source links", async () => {
  vi.mocked(api).mockResolvedValue({
    symbols: [
      {
        path: "driver.cpp",
        symbol: { name: "DriverEntry", kind: "function", line: 7 },
        parseErrors: false,
      },
    ],
    filesScanned: 3,
    cacheHits: 2,
    limited: true,
    skippedFiles: 1,
  });
  const { container } = render(<RepositoryMap id="p" notify={vi.fn()} />);
  container.querySelector("details")!.open = true;
  expect(api).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Search symbols" }));
  const link = await screen.findByRole("button", {
    name: "DriverEntry · driver.cpp:7",
  });
  expect(screen.getByText(/Results limited/)).toBeVisible();
  fireEvent.click(link);
  await waitFor(() =>
    expect(api).toHaveBeenLastCalledWith("link.open", {
      projectId: "p",
      href: "driver.cpp",
    }),
  );
});
