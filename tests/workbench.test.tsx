import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Workbench } from "../src/components/Workbench";
import { api, chooseBinaryFile, emptyState } from "../src/lib/api";
import {
  builtInWorkflows,
  convertAddress,
  formatHexPage,
  parseAddress,
  type BinaryReport,
  type Workflow,
} from "../src/lib/workbench";
vi.mock("../src/lib/api", async () => ({
  ...(await vi.importActual<typeof import("../src/lib/api")>("../src/lib/api")),
  native: true,
  api: vi.fn(),
  chooseBinaryFile: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const report: BinaryReport = {
  name: "fixture.sys",
  size: 0x2000,
  sha256: "fixture-sha256",
  kind: "PE32+",
  machine: "AMD64",
  imageBase: "0xFFFFF80000000000",
  entryRva: "0x1000",
  entryVa: "0xFFFFF80000001000",
  sizeOfHeaders: 0x400,
  subsystem: "Native",
  timestamp: 0,
  characteristics: ["Executable"],
  security: ["ASLR"],
  directories: [],
  imports: [{ library: "KERNEL32.dll", symbols: ["ExitProcess"] }],
  exports: [],
  pdb: { path: "<script>pdb</script>", guid: "fixture-guid", age: 1 },
  warnings: [],
  sections: [
    {
      name: ".text",
      rva: 0x1000,
      virtualSize: 0x800,
      rawOffset: 0x400,
      rawSize: 0x200,
      entropy: 4.5,
      permissions: "R-X",
    },
  ],
};
describe("address translation", () => {
  it("preserves kernel VAs beyond Number's integer precision", () => {
    const address = convertAddress(
      "rva",
      "0x1011",
      "0xFFFFF80000000000",
      report,
    );
    expect(address.va).toBe(0xfffff80000001011n);
    expect(address.file).toBe(0x411n);
    expect(
      convertAddress("va", "0xFFFFF80000001011", "0xFFFFF80000000000", report)
        .rva,
    ).toBe(0x1011n);
    expect(parseAddress("18446744073709551615")).toBe(0xffffffffffffffffn);
  });
  it("distinguishes headers, virtual tails and overlays", () => {
    expect(convertAddress("file", "512", "0x140000000", report)).toMatchObject({
      rva: 512n,
      file: 512n,
      section: "Headers",
    });
    expect(
      convertAddress("rva", "0x1600", "0x140000000", report),
    ).toMatchObject({ rva: 0x1600n, file: null, section: ".text" });
    expect(
      convertAddress("file", "0x1800", "0x140000000", report),
    ).toMatchObject({ rva: null, va: null, file: 0x1800n });
  });
  it("rejects overflow, underflow, invalid syntax and ambiguous mappings", () => {
    expect(() => parseAddress("-1")).toThrow(/non-negative/);
    expect(() => parseAddress("0x10000000000000000")).toThrow(/64-bit/);
    expect(() => convertAddress("rva", "0x100000000", "0x0", report)).toThrow(
      /32 bits/,
    );
    expect(() => convertAddress("va", "1", "2", report)).toThrow(/below/);
    expect(() =>
      convertAddress("rva", "1", "0xFFFFFFFFFFFFFFFF", report),
    ).toThrow(/64-bit/);
    expect(() => convertAddress("file", "0x2000", "0", report)).toThrow(
      /outside/,
    );
    expect(() =>
      convertAddress("rva", "0x1001", "0", {
        ...report,
        sections: [
          ...report.sections,
          { ...report.sections[0], name: ".overlap" },
        ],
      }),
    ).toThrow(/ambiguous/);
  });
  it("rejects header/section overlap in both address directions", () => {
    const overlapping = {
      ...report,
      sections: [{ ...report.sections[0], rva: 0x200, rawOffset: 0x200 }],
    };
    expect(() => convertAddress("rva", "0x220", "0", overlapping)).toThrow(
      /ambiguous/,
    );
    expect(() => convertAddress("file", "0x220", "0", overlapping)).toThrow(
      /ambiguous/,
    );
  });
  it("prints hex pages at their actual file offsets", () => {
    expect(
      formatHexPage({ offset: 0x30, totalSize: 0x40, bytes: [0x41, 0, 0xff] }),
    ).toContain("00000030  41 00 FF");
    expect(
      formatHexPage({ offset: 0x30, totalSize: 0x40, bytes: [0x41, 0, 0xff] }),
    ).toContain("A..");
  });
});
describe("workbench UI", () => {
  it("reads a selected binary and keeps embedded data inert", async () => {
    vi.mocked(chooseBinaryFile).mockResolvedValue("/fixtures/fixture.sys");
    vi.mocked(api).mockImplementation(async (action) => {
      if (action === "binary.inspect") return report as never;
      if (action === "binary.hex")
        return {
          offset: 0,
          totalSize: report.size,
          bytes: [0x4d, 0x5a],
        } as never;
      if (action === "binary.strings")
        return {
          matches: [
            {
              offset: 20,
              text: '<img src=x onerror="alert(1)">',
              encoding: "ASCII",
            },
          ],
          scannedBytes: report.size,
          truncated: false,
        } as never;
      return [] as never;
    });
    const onUse = vi.fn();
    const { container } = render(
      <Workbench data={emptyState} notify={() => {}} onUse={onUse} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Open binary" }));
    await screen.findByText("fixture-sha256");
    expect(api).toHaveBeenCalledWith("binary.inspect", {
      path: "/fixtures/fixture.sys",
    });
    expect(screen.getByText("<script>pdb</script>")).toBeInTheDocument();
    expect(container.querySelector("script")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Hex" }));
    await screen.findByText(/00000000\s+4D 5A/);
    fireEvent.click(screen.getByRole("tab", { name: "Strings" }));
    fireEvent.click(screen.getByRole("button", { name: "Extract strings" }));
    expect(
      await screen.findByText('<img src=x onerror="alert(1)">'),
    ).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
    expect(api).not.toHaveBeenCalledWith("agent.start", expect.anything());
  });
  it("uses presets as drafts and saves editable project workflows", async () => {
    let saved: Workflow[] = [];
    vi.mocked(api).mockImplementation(async (action, payload) => {
      if (action === "workflow.save") {
        saved = [payload?.workflow as Workflow];
        return true as never;
      }
      if (action === "workflow.list") return saved as never;
      return true as never;
    });
    const onUse = vi.fn();
    render(
      <Workbench
        data={{
          ...emptyState,
          projects: [
            { id: "p", name: "Driver project", path: "/project", createdAt: 1 },
          ],
        }}
        notify={() => {}}
        onUse={onUse}
      />,
    );
    fireEvent.click(screen.getByRole("tab", { name: "Workflows" }));
    await waitFor(() => expect(api).toHaveBeenCalledWith("workflow.list"));
    fireEvent.click(screen.getAllByRole("button", { name: "Use in chat" })[0]);
    expect(onUse).toHaveBeenCalledWith(builtInWorkflows[0].prompt, undefined);
    expect(api).not.toHaveBeenCalledWith("agent.start", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "New workflow" }));
    const dialog = screen.getByRole("dialog", { name: "Save workflow" });
    fireEvent.change(within(dialog).getByLabelText("Name"), {
      target: { value: "Rebuild checked driver" },
    });
    fireEvent.keyDown(within(dialog).getByLabelText("Project"), {
      key: "ArrowDown",
    });
    fireEvent.click(
      await screen.findByRole("option", { name: "Driver project" }),
    );
    fireEvent.change(within(dialog).getByLabelText("Task prompt"), {
      target: { value: "Build in the configured VM and report diagnostics." },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save workflow" }),
    );
    await screen.findByRole("heading", { name: "Rebuild checked driver" });
    expect(api).toHaveBeenCalledWith("workflow.save", {
      workflow: expect.objectContaining({
        name: "Rebuild checked driver",
        projectId: "p",
        prompt: "Build in the configured VM and report diagnostics.",
      }),
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Use in chat" })[0]);
    expect(onUse).toHaveBeenLastCalledWith(
      "Build in the configured VM and report diagnostics.",
      "p",
    );
  });
});
