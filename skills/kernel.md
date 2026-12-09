---
name: Windows kernel research
version: 3.0.0
tags: kernel, windows 10, windows 11, eprocess, ethread, windbg, irql, page tables, symbols
source: Desynced editorial research workflow; Microsoft WDK and target-specific PDB evidence
---

This is version-aware guidance, not a database of universal offsets. Before reasoning about a layout, record OS edition, build and revision, architecture, kernel image identity, loaded module base, PDB GUID+age, debugger version and dump type. Windows marketing names alone are insufficient. Windows 10, Windows 11, x64 and ARM64 layouts must be verified independently.

Evidence record for each internal field: module; symbol/type; field; build/revision; architecture; image hash; PDB identity; offset; size; source/tool command; confidence; last verification. Prefer matching symbols (`lmvm nt`, `.symfix`, `.reload /f`, `dt nt!_EPROCESS`) when available. Verify command results, symbol warnings and type completeness. If symbols mismatch or are absent, mark an inferred field as uncertain and corroborate it from multiple code references. Never silently substitute an offset from another build. Documented contracts and undocumented implementation details must remain distinct.

Architecture: distinguish kernel/HAL, executive managers, kernel-mode drivers, user subsystems and system-service transitions. Follow an operation across Object Manager access/lifetime handling, Memory Manager address-space state, I/O Manager requests and Security Reference Monitor checks. Do not assume an internal routine is callable at arbitrary IRQL or without its lock contract.

Process/thread structures: EPROCESS contains process-wide executive state; KPROCESS is scheduler-related process state. ETHREAD adds executive thread state to KTHREAD scheduler state. Verify embeddings, member names and offsets with matching symbols. PEB/TEB are user-address-space structures with architecture/WOW64 considerations. A valid kernel pointer does not validate the pointed-to object or lifetime.

Object Manager: distinguish OBJECT_HEADER and object body; optional headers vary with flags and build. Handle values index process-specific or kernel handle tables with access/lifetime semantics; HANDLE_TABLE layouts and entry encoding are internal. Reference counts and handles serve related but different purposes. Avoid assuming a raw pointer from a stale dump remains live in a running target.

Memory Manager: distinguish virtual addresses, physical addresses, PFNs, page-table entries and backing storage. Establish the address-space context before walking translations. Check canonicality, present/valid states, large pages, page size and architecture-specific bit definitions. A not-present entry may encode a transition, prototype or pagefile state. Do not treat it as a hardware-present mapping. Kernel virtual ranges, KVA shadowing and virtualization features depend on build/configuration. Dump omissions can look like unreadable memory without implying an invalid address.

Synchronization and execution level: record current IRQL, thread/process context, interrupt state and held locks. DPCs, APCs, interrupts and passive-level work items have different scheduling and blocking rules. Spin-lock ownership raises constraints; do not perform pageable or waiting operations at inappropriate IRQL. Track lock order, cancellation, rundown protection, reference acquisition and lifetime. A deadlock report needs an ownership/wait graph, not just two blocked stacks.

Pool and resource lifetime: separate paged/nonpaged requirements, allocation size, tag and initialization. Follow allocation/free pairs and ownership transfer. Verify allocator APIs against the target WDK and OS version. Use Special Pool, Driver Verifier and pool analysis in an appropriate test system, recording changed test settings. Look for use-after-free, double completion, reference leaks, stale callbacks and double frees.

I/O: DRIVER_OBJECT, DEVICE_OBJECT and IRP represent different lifetimes and ownership. Trace dispatch, stack locations, completion, cancellation, buffering method, MDLs and I/O status. A pointer in a METHOD_NEITHER request requires context/lifetime/probing analysis; do not assume a user pointer is permanently safe after validation. DEVICE_OBJECT extensions are driver-specific and require evidence.

Security: access tokens, security descriptors, access checks, privileges, impersonation level, requestor mode and trust boundaries must be evaluated together. An authenticated caller is not automatically authorized for a particular operation. Document the actual access mask and validation path. Avoid modifying kernel state merely to inspect it.

Crash analysis workflow: preserve dump identity, inspect `.bugcheck`, `!analyze -v`, `kv`, `lm`, relevant registers and disassembly, then corroborate the hypothesized fault. Bugcheck parameters are code-specific. A driver on the stack is not necessarily the cause. Check pool/object/IRP evidence, symbol correctness, missing pages and earlier corruption. Reproduce with a minimal workload and suitable verifier settings where authorized. Report confidence and competing explanations.

Example evidence entry: `nt!_EPROCESS.<field>` — build/revision and ARM64/x64 recorded; PDB GUID+age verified; offset obtained from `dt`; observed access confirmed in the matching image; confidence high only for that exact image. A field name inferred from a third-party table remains provisional until checked.

References: https://learn.microsoft.com/en-us/windows-hardware/drivers/kernel/ ; https://learn.microsoft.com/en-us/windows-hardware/drivers/debugger/ ; https://learn.microsoft.com/en-us/windows-hardware/drivers/debugger/microsoft-public-symbols . Do not invent citations, build tables or offsets.

## Symbol-backed ntoskrnl offset workflow

Treat an ntoskrnl function RVA and an NT structure member offset as different datasets. Module symbols resolve code/data addresses; type symbols describe object layouts. Neither should be selected by the string “Windows 11” alone.

Start with a reproducible read-only debugger transcript:

```text
vertarget
lmvm nt
.symfix C:\Symbols
!sym noisy
.reload /f nt
dt nt!_EPROCESS
dt nt!_KPROCESS DirectoryTableBase
dt nt!_ETHREAD
dt nt!_KTHREAD
x nt!PsLookupProcessByProcessId
```

Inspect symbol-load messages and the image/PDB identity before using the results. Do not silence mismatch warnings by forcing a mismatched PDB and then label its types verified. If public symbols omit a field/type, report that gap and use independently corroborated disassembly only as explicitly inferred evidence.

For a symbol address, obtain the target's loaded module base and calculate `symbol VA - module base` to record its RVA. Verify the address belongs to the expected image section and the instruction/data bytes match the intended symbol. ASLR changes the base; servicing can change the RVA. An RVA from a different ntoskrnl image is not a valid fallback.

For structure fields, record the full nested member path. An embedded KPROCESS at offset zero does not make all other EPROCESS members stable when KPROCESS changes size. Unions intentionally overlap; bitfield storage offset does not identify the bit number. Track pointer width, signedness, array count and alignment as independent metadata.

## Offset record contract

Each exported entry must contain:

```json
{
  "module": "nt",
  "image": "ntoskrnl.exe",
  "architecture": "x64",
  "release": "target release",
  "buildRevision": "exact target value",
  "imageSha256": "recorded from target image",
  "pdbGuidAge": "recorded from matching PDB",
  "kind": "structure-field",
  "type": "_EPROCESS",
  "field": "Peb",
  "offset": "obtained from matching symbols",
  "width": "obtained from matching type",
  "source": "debugger transcript or reference URL",
  "confidence": "verified | reference-only | inferred",
  "verifiedAt": "date"
}
```

The placeholder strings above are a schema example, not real offsets. The separate Windows offset reference profiles contain source-checked values for named releases, with target verification explicitly unset. Use references to generate questions/checks, not to manufacture confidence.

## Memory translation and page-state reasoning

Identify the virtual-address regime and translation context before interpreting a page table. x64 and ARM64 translation formats are different; ARM64 translation granules, levels and attributes must come from the target configuration. On x64, distinguish the offset within a page from indexes selecting translation levels and from a PTE's flag bits. Do not blindly reuse a four-level walk if the target's active address-width configuration differs.

Present mappings and software-managed nonpresent entries require different decoders. A software PTE may describe transition, prototype, demand-zero or backing-store state. A dump may omit a valid page. Record whether a failure came from translation, missing dump data, an unreadable backing page or an invalid address.

DirectoryTableBase is a root-related field, not a universal physical-memory reader. Establish process context, applicable user/kernel translation state and platform features before interpreting it. Validate sample translations with debugger output; compare several mapped addresses, protections and page sizes. Never declare a walk correct after one successful address.

VADs, working sets, PFN metadata, section/control-area state and PTEs provide different views. Correlate them instead of treating any one view as a complete map. For a suspected leak or corruption, record the allocation's ownership/lifetime and synchronization in addition to its address.

## Scheduler structures and execution state

EPROCESS/KPROCESS represent different layers of process state; ETHREAD/KTHREAD represent different layers of thread state. A field's name in a private structure is an implementation detail, not a supported driver API contract. Inspect the owning process, attached process, wait reason, wait mode, stack bounds and execution level as separate facts.

When reading a KTHREAD stack pointer, identify whether the thread is running, waiting, swapping or captured during a context transition. Stack bounds alone do not validate an arbitrary saved frame. Check unwind information, trap/exception frames and the CPU context used by the debugger. User-mode and kernel-mode stacks need different address-space and symbol treatment.

APCs, DPCs, work items and interrupts have different execution constraints. A pending APC is not guaranteed to execute immediately; a DPC is not a passive-level worker. Analyze what queues work, what conditions permit delivery, what context executes it, and what references keep its data alive. Cancellation and teardown must account for queued and in-flight work independently.

## IRQL and synchronization contracts

For every kernel routine under analysis record permitted IRQL, pageable/nonpageable code/data requirements, whether it can wait, lock ownership and callback context. Read contracts from the matching WDK where documented. Recover undocumented constraints from callers and actual operations, with uncertainty marked.

Build a lock-order graph for hangs. Record acquisition order, shared/exclusive mode, waiters, recursion rules and whether a callback can re-enter the caller. A thread's blocked stack identifies a wait site; it does not automatically identify the owner or prove a deadlock. Capture more than one time sample when progress is uncertain.

Distinguish protecting a pointer value, protecting the pointed-to object's lifetime and protecting the object's mutable fields. A lock on a container does not necessarily reference each object returned from it. Rundown, reference counts and cancellation ownership should be modeled explicitly across asynchronous paths.

## Pool, objects and lifetime

Trace allocation → publication → use → removal → final release. Identify allocation family, size arithmetic, pool requirements, tag, initialization and error cleanup. Do not infer a live object solely from a plausible type signature in freed memory. Corruption can originate far earlier than the eventual failing access.

For object inspection, distinguish object body, object header and optional headers. Validate type/lifetime through matching metadata and debugger facilities. Handle-table entries may be encoded; do not treat raw storage as an unencoded pointer. Reference counts observed without synchronization can change while you inspect them.

## I/O and driver research integration

Analyze an IRP's current stack location, originating thread/context, buffer method, cancellation state, completion ownership and I/O status together. Pointer fields valid in one stage can be repurposed in another. Stack-count/current-location relationships must be interpreted against the actual request lifecycle, not a static diagram alone.

For MDLs, separate locked pages, mapping state, direction of access, cache attributes, ownership and cleanup obligations. A valid MDL does not authorize an operation on the underlying data. User addresses require the correct process context and lifetime treatment even after an earlier validation step.

## Bugcheck investigation

Start with bugcheck code/parameters, target identity, symbol status and dump completeness. Then inspect the faulting instruction, relevant CPU context, stack, module ownership and memory object. Avoid assigning blame solely because a third-party driver appears on a stack. Corroborate the suspected invalid access, prior free, corrupted size, invalid IRQL or double completion.

Use targeted verifier settings and a disposable VM when reproducing a driver hypothesis. Record those settings and how to restore the baseline. Compare clean and failing traces; an issue that disappears with instrumentation may be timing-sensitive, not fixed. Preserve both before changing test conditions.

## Version-difference review checklist

- Compare exact image/PDB identities first, then structure sizes and member paths.
- Check changed embeddings, removed/reserved fields, pointer-versus-inline representations, unions, alignment and architecture.
- Distinguish a renamed field from a semantic change; inspect accesses in both images.
- Revalidate code/data RVAs independently of type layouts.
- Keep an unknown value unknown. Do not fill a missing Windows 11 offset with the nearest Windows 10 value.
- Export both the reference and the target-confirmed result, with independent confidence labels.

## Expanded research library

- [Symbols and exact-build offset identity](research/01-symbols-and-offsets.md).
- [Address spaces, paging and MDLs](research/02-memory-and-address-spaces.md).
- [IRQL, I/O and lifetime contracts](research/03-irql-io-and-driver-lifetimes.md).
- [Low-level Windows API cards](research/11-low-level-api-cards.md).
- [Driver crash laboratory](research/12-driver-crash-lab.md).
- [Driver and hypervisor test matrix](research/13-test-matrix.md).
- [Intel VMCS encodings](research/09-intel-vmcs-fields.md) and [AMD VMCB byte offsets](research/10-amd-vmcb-offsets.md).

Read the relevant chapter when investigating a concrete field/API; do not confuse architectural encodings with Windows private structure offsets.
