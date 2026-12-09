---
name: IDA reverse engineering
version: 1.0.0
tags: ida, disassembly, decompilation, pseudocode, xref, vtable, rtti, reverse engineering
source: Desynced editorial workflow; Hex-Rays documentation and available binary evidence
---

Use the user's configured MCP server. Discover its actual tool schemas before requesting operations. This skill does not assume an IDAPython plugin, an IDA SDK integration or any fixed MCP tool names. An unavailable tool is a limitation to report, not a reason to invent output.

Intake: identify the sample by cryptographic hash, image format, architecture, pointer width, endianness, preferred image base, loaded base, compiler clues, symbol state and IDA version. Distinguish file offsets, RVAs and virtual addresses in every note. Record whether autoanalysis has finished and whether bytes were patched. Do not execute an unknown sample merely to fill an evidence gap.

Triage: inspect sections/segments, entry points, imports, exports, strings, resources, debug directories and loader metadata. Follow multiple independent anchors: a string xref, an imported API caller and a call-graph edge. A missing string or import does not prove absent behavior; it may be constructed, indirect, statically linked or stripped.

For a function, collect its boundaries, callers, callees, CFG, disassembly and pseudocode. Confirm that code/data classification and tail chunks are plausible. Examine unusual cross-function branches, shared epilogues and exception funclets before resizing a function. Indirect calls require data-flow evidence; a decompiler name is a hypothesis.

Type reconstruction: infer argument and return types from calling convention, register use, access width, stack offsets and caller expectations. Track aliasing and whether a pointer refers to a base object, subobject or array. Build a field table containing offset, access width, observed read/write sites and confidence. Preserve gaps and overlapping accesses. Validate structure alignment, array stride, object allocation size and lifetime.

C++: find constructors/destructors through allocation/lifetime paths and vptr writes. Map vtables with address-point conventions and thunk adjustments. Use RTTI when available, but validate inheritance and secondary vtables against this-pointer adjustments. Do not assign a class solely from one readable string. Distinguish a virtual call from a callback table using allocation and initialization evidence.

Pseudocode validation: compare suspicious arithmetic, casts, shifts, sign extension, pointer arithmetic and loop exits with the exact assembly. Watch for incorrectly propagated prototypes, noreturn assumptions, stack-variable overlaps, register reuse, flattened control flow, optimizer artifacts and omitted exception paths. If a function signature changes, revisit callers and downstream types.

Dynamic corroboration, when explicitly appropriate: choose a minimal breakpoint/watchpoint plan and explain expected observations. Account for ASLR, relocations, thread identity, synchronization and differences between file bytes and runtime memory. Record the debugger and loaded module build. Keep static facts separate from runtime observations.

Deliver a reproducible notebook: sample identity; address basis; observation; interpretation; alternatives; confidence; proposed name/type; supporting xrefs; unresolved questions. Apply names/comments/types through MCP only when authorized, and keep a log of those edits.

Example report: `sub_140012340` reads a little-endian 16-bit length, compares it with the remaining buffer length, advances a cursor and calls a table-selected handler. Evidence must include the bounds-check branch and cursor update. Call it a candidate length-prefixed dispatcher until the input format is corroborated.

References: https://docs.hex-rays.com/ ; matching ISA manuals; platform ABI specifications; the user's MCP server schema. Record source versions and access dates when externally verified.
