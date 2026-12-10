export interface BinarySection {
  name: string;
  rva: number;
  virtualSize: number;
  rawOffset: number;
  rawSize: number;
  entropy: number;
  permissions: string;
  entropyScope?: string;
  entropySampleBytes?: number;
}
export interface BinaryReport {
  name: string;
  size: number;
  sha256: string;
  kind: string;
  machine: string | null;
  imageBase: string | null;
  entryRva: string | null;
  entryVa: string | null;
  sizeOfHeaders: number;
  subsystem: string | null;
  timestamp: number | null;
  characteristics: string[];
  security: string[];
  sections: BinarySection[];
  directories: {
    name: string;
    rva: number;
    size: number;
    addressKind?: string;
  }[];
  imports: { library: string; symbols: string[] }[];
  exports: {
    ordinal: number;
    name: string | null;
    rva: number;
    forwarder: string | null;
  }[];
  pdb: { path: string; guid: string; age: number } | null;
  warnings: string[];
}
export interface HexPage {
  offset: number;
  totalSize: number;
  bytes: number[];
}
export interface StringScan {
  matches: {
    offset: number;
    text: string;
    encoding: string;
    textTruncated?: boolean;
  }[];
  truncated: boolean;
  scannedBytes: number;
  totalSize?: number;
  characterSet?: string;
}
export interface Workflow {
  id: string;
  name: string;
  prompt: string;
  projectId?: string | null;
}
export const builtInWorkflows: Workflow[] = [
  {
    id: "builtin-crash-triage",
    name: "Crash dump triage",
    prompt:
      "Help me triage a Windows crash dump in this project. First locate available dumps and build information, and ask me to identify the target dump if there is more than one. Establish the exact Windows build, architecture, dump type, symbol path and matching image/PDB identities before interpreting internal structures or offsets. Use an available debugger/MCP only when actually connected. Analyze the bugcheck, faulting context, stack, modules and relevant driver lifetime/IRQL evidence. Distinguish observations from hypotheses and missing memory in partial dumps. Produce a short findings report with reproducible debugger commands and next experiments. Do not install/load drivers or change host settings.",
  },
  {
    id: "builtin-symbol-check",
    name: "Symbols & build identity",
    prompt:
      "Audit symbol and build identity for the Windows binaries in this project. Identify PE architecture, image base, debug/PDB paths, CodeView GUID and age when present, and hashes. Compare identities with available PDBs and exact target Windows build; do not infer an offset match from a filename or OS marketing version. Report stale/missing symbols and explain how to verify the matching symbols in the available debugger. Keep this task read-only.",
  },
  {
    id: "builtin-build-triage",
    name: "CMake / WDK build triage",
    prompt:
      "Inspect this project's build configuration and diagnose its Windows native/WDK build. Detect the documented toolchain, architecture, SDK/WDK versions, generator and configurations from real files before choosing commands. Start with a read-only inventory and report missing prerequisites. Use a separate build output folder; run a suitable build/test command only through normal permissions. Preserve existing user changes. Explain compiler/linker failures with exact source locations and propose or apply focused fixes as the task requires. Driver loading/testing must use an explicitly configured disposable Windows VM with a checkpoint, never the host; stop and ask if no suitable guest is available.",
  },
  {
    id: "builtin-etw-review",
    name: "ETW / performance review",
    prompt:
      "Help me investigate Windows performance using the traces and source in this project. Identify available ETL traces, target build, capture settings, symbols and the symptom first. Use installed trace-analysis tools when available; state missing tooling instead of fabricating trace results. Correlate measured CPU, scheduling, I/O and latency evidence with relevant source, keeping timestamps and limitations explicit. Produce a focused report and a bounded follow-up capture plan. Do not start a new system-wide capture, enable providers, or change host tracing configuration without explaining the intended scope and following the normal approval policy.",
  },
  {
    id: "builtin-driver-experiment",
    name: "Driver VM experiment",
    prompt:
      "Plan and run a reproducible driver experiment using this project's explicitly configured disposable Windows VM. First verify the guest identity/build/architecture, available checkpoint, driver hash and build provenance, dump configuration and recovery plan. Keep all driver installation/loading and test commands inside that guest. Preserve the host and do not use a host-shell fallback. Record commands, exit codes, fresh bugcheck/event/dump evidence and hashes. Classify completed, failed, crashed and inconclusive outcomes separately; lack of a dump does not prove that no crash occurred. Collect evidence before restoring the checkpoint, and explain any unavailable guest capability rather than simulating it.",
  },
];
const U64_MAX = (1n << 64n) - 1n;
export function parseAddress(input: string): bigint {
  const text = input.trim();
  if (!/^(?:0x[0-9a-f]+|[0-9]+)$/i.test(text))
    throw new Error("Enter a non-negative decimal number or hex with 0x.");
  const value = BigInt(text);
  if (value > U64_MAX) throw new Error("Address exceeds the 64-bit range.");
  return value;
}
export function hexAddress(value: bigint | number): string {
  return "0x" + BigInt(value).toString(16).toUpperCase();
}
export type AddressKind = "rva" | "va" | "file";
export interface AddressResult {
  rva: bigint | null;
  va: bigint | null;
  file: bigint | null;
  section: string | null;
  note: string;
}
export function convertAddress(
  kind: AddressKind,
  input: string,
  baseInput: string,
  report?: BinaryReport | null,
): AddressResult {
  const value = parseAddress(input),
    base = parseAddress(baseInput);
  let rva: bigint;
  let section: BinarySection | undefined;
  if (kind === "file") {
    if (!report || report.kind === "Binary")
      throw new Error("Open a PE image to map a file offset.");
    if (value >= BigInt(report.size))
      throw new Error("File offset is outside this file.");
    const rawMatches = report.sections.filter(
      (s) =>
        value >= BigInt(s.rawOffset) &&
        value < BigInt(s.rawOffset) + BigInt(s.rawSize),
    );
    const inHeaders = value < BigInt(report.sizeOfHeaders);
    if (rawMatches.length > 1 || (inHeaders && rawMatches.length > 0))
      throw new Error(
        "File offset maps to overlapping headers or sections; mapping is ambiguous.",
      );
    if (inHeaders) rva = value;
    else {
      const matches = rawMatches;
      section = matches[0];
      if (!section)
        return {
          rva: null,
          va: null,
          file: value,
          section: null,
          note: "File bytes are outside mapped headers and sections (for example, an overlay).",
        };
      rva = BigInt(section.rva) + value - BigInt(section.rawOffset);
    }
  } else {
    if (kind === "va" && value < base)
      throw new Error("Virtual address is below the selected image base.");
    rva = kind === "va" ? value - base : value;
  }
  if (rva > 0xffffffffn) throw new Error("PE RVAs must fit in 32 bits.");
  const va = base + rva;
  if (va > U64_MAX)
    throw new Error("Image base plus RVA exceeds the 64-bit address range.");
  if (report?.kind === "PE32" && va > 0xffffffffn)
    throw new Error("PE32 virtual addresses must fit in 32 bits.");
  const result: AddressResult = {
    rva,
    va,
    file: null,
    section: section?.name || null,
    note: "Open a PE image to resolve a file offset. The base may be replaced with the module's actual runtime base.",
  };
  if (!report || report.kind === "Binary") return result;
  const matches = report.sections.filter(
    (s) =>
      rva >= BigInt(s.rva) &&
      rva < BigInt(s.rva) + BigInt(Math.max(s.virtualSize, s.rawSize)),
  );
  if (
    matches.length > 1 ||
    (rva < BigInt(report.sizeOfHeaders) && matches.length > 0)
  )
    throw new Error(
      "RVA maps to overlapping headers or sections; mapping is ambiguous.",
    );
  if (rva < BigInt(report.sizeOfHeaders)) {
    if (rva < BigInt(report.size)) {
      result.file = rva;
      result.section = "Headers";
      result.note = "Mapped PE headers.";
    } else
      result.note = "The header address is beyond the file's available bytes.";
    return result;
  }
  section = matches[0];
  if (!section) {
    result.note = "RVA is outside mapped headers and sections.";
    return result;
  }
  result.section = section.name;
  const delta = rva - BigInt(section.rva),
    file = BigInt(section.rawOffset) + delta;
  if (delta >= BigInt(section.rawSize))
    result.note = "Virtual-only section bytes have no file offset.";
  else if (file >= BigInt(report.size))
    result.note = "Section raw data points beyond the available file bytes.";
  else {
    result.file = file;
    result.note =
      "Mapped using this image's section table. A runtime base must be supplied for a relocated module.";
  }
  return result;
}
export function formatHexPage(page: HexPage): string {
  const lines: string[] = [];
  for (let start = 0; start < page.bytes.length; start += 16) {
    const row = page.bytes.slice(start, start + 16);
    lines.push(
      (page.offset + start).toString(16).toUpperCase().padStart(8, "0") +
        "  " +
        row
          .map((v) => v.toString(16).toUpperCase().padStart(2, "0"))
          .join(" ")
          .padEnd(47) +
        "  " +
        row
          .map((v) => (v >= 32 && v <= 126 ? String.fromCharCode(v) : "."))
          .join(""),
    );
  }
  return lines.join("\n");
}
