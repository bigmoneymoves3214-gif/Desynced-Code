import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { GlobalInstructions, ProjectGuidance } from "../src/components/Instructions";
import { api } from "../src/lib/api";
vi.mock("../src/lib/api", () => ({ native: true, api: vi.fn() }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
it("loads and saves persistent global instructions", async () => {
  vi.mocked(api).mockResolvedValueOnce("Use English").mockResolvedValueOnce("Use English. Run tests.");
  const notify = vi.fn(); render(<GlobalInstructions notify={notify} />);
  await screen.findByDisplayValue("Use English");
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Use English. Run tests." } });
  fireEvent.click(screen.getByRole("button", { name: "Save instructions" }));
  await waitFor(() => expect(api).toHaveBeenLastCalledWith("instructions.global", { value: "Use English. Run tests." }));
});
it("shows the files actually loaded, skipped-file warnings and candidate checks", async () => {
  vi.mocked(api).mockResolvedValueOnce({ files: ["AGENTS.md", "src/AGENTS.override.md"], checks: ["npm run test"], warnings: ["Skipped large instructions"] });
  const { container } = render(<ProjectGuidance id="p" />);
  container.querySelector("details")!.open = true;
  expect(await screen.findByText("src/AGENTS.override.md")).toBeVisible();
  expect(screen.getByText("npm run test")).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent("Skipped large instructions");
});
