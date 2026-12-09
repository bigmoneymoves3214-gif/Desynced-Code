---
name: Windows internals
version: 3.0.0
tags: windows, nt, process, thread, peb, teb, token, handle, syscall
source: Desynced editorial reference; Microsoft platform documentation and matching symbols
---

Establish Windows build, architecture, process bitness, integrity level, token privileges and protection state. A user-mode API failure is not evidence of kernel corruption. Capture NTSTATUS or GetLastError at the failing boundary and translate with the matching error domain.

Understand subsystem boundaries: user-mode libraries, native system-service stubs, syscall transition, kernel services, executive managers and device drivers. A documented Win32 API, native NT API and internal kernel routine have different compatibility contracts. Do not infer universal syscall numbers from one build.

Processes provide address spaces, handles, tokens and resource ownership; threads provide execution state and scheduling. A process handle is neither an object pointer nor a PID. PIDs/TIDs can be reused. Handle access checks and object lifetime matter independently of handle numeric value. Tokens contain identity, groups, privileges and policy; a privilege being present does not prove it is enabled or sufficient.

PEB and TEB layouts depend on architecture and OS build and may differ under WOW64. Loader lists are mutable process data and can be inconsistent during initialization or shutdown. Image mapping, loader initialization, TLS setup, CRT initialization and application entry are separate stages; a successful map or thread creation does not prove successful DLL initialization.

Virtual memory: distinguish reservation, commitment, page protection, working set, mapped section, private page and copy-on-write state. Validate regions with current metadata. A pointer can become invalid between query and use. A remote address is meaningful only with the corresponding process address space. Account for ASLR, guard pages, NUMA, page size and architecture.

Diagnostics: identify the exact binary and build configuration, test whether logging was compiled in, verify the log path and its permissions, capture file-open errors and flush behavior. Absence of a log is inconclusive if failures are swallowed. Separate process launch success from initialization success using exit status, exceptions and explicit readiness signals.

References: https://learn.microsoft.com/en-us/windows/win32/procthread/processes-and-threads ; https://learn.microsoft.com/en-us/windows/win32/memory/virtual-memory ; Windows Internals and Microsoft symbol information matching the target build.

## Research intake and identity

For every investigation record: Windows edition and servicing channel; full build/revision; x64, x86 or ARM64; native versus WOW64 process; kernel image version/hash; loaded module base; matching PDB GUID and age; debugger version; live target versus dump; dump completeness; process context and current thread. Keep host and VM guest identities separate. Hypervisor presence is a configuration fact, not proof of a particular kernel layout.

Use `vertarget` and `lmvm nt` in WinDbg, then inspect relevant modules individually. In user mode, distinguish the kernel's architecture from the process architecture. Record whether the process is a packaged application, service, protected process, AppContainer or ordinary desktop application, because permissions and initialization paths differ.

## Address vocabulary and offset arithmetic

- File offset indexes bytes in the original image; RVA indexes an image-relative location; VA is meaningful only with a particular loaded image/address space.
- A field offset is relative to a specific structure instance. It is unrelated to a function's RVA within ntoskrnl. Never add an EPROCESS field offset to the kernel module base.
- `runtime VA = loaded module base + verified image RVA`. A preferred PE ImageBase is not the runtime base after ASLR.
- Structure size, member offset, member width, alignment and bitfield position are separate facts. A pointer-sized member does not imply every surrounding field is pointer-sized.
- An RVA can remain constant across two binaries by coincidence. Compare complete identities before reusing it.

Consult the built-in **Windows offset reference profiles** for sourced x64 examples. The profiles are research references, not a substitute for symbols from the current image.

## Processes: reconstruct state rather than trusting one list

Track creation, image mapping, initial thread creation, loader initialization, application entry and exit as separate milestones. Correlate process identity using PID plus creation time and image identity; PID reuse defeats a PID-only notebook. Parent PID fields describe creation ancestry, not a permanent ownership/security relationship.

When inspecting EPROCESS, distinguish process-wide executive state from the embedded scheduler process object. Derive member addresses from matching type information, then validate candidate values against independent facts such as a known image name, address-space metadata or a debugger process listing. A truncated `ImageFileName` is not a full path. A null PEB can be legitimate for certain process types/states and does not by itself prove damage.

Account for synchronization and rundown when reading a live target. A dump captures a point in time with its own missing-page limitations. An inconsistent linked list may be a transition, corruption, an incomplete acquisition or an interpretation error; do not choose a conclusion before checking those alternatives.

## Threads, TEB, stacks and exceptions

Distinguish ETHREAD executive state, KTHREAD scheduling state and TEB user-mode thread data. Current thread, owning process and currently attached address space can differ. APC state, wait state and a suspended debugger thread are not interchangeable descriptions.

For a stack investigation identify stack bounds, current SP, architecture-specific unwind data, frame-pointer policy, stack switching and exception dispatch context. Optimized code may omit frames or use tail calls. A return address within a module proves only that the address falls in that range; confirm that it is plausible executable code and belongs to the correct image version.

For user-mode failures collect exception code, exception address, exception parameters, thread context and loaded modules before analyzing a backtrace. Separate first-chance notification from an unhandled exception. A loader failure, CRT initializer failure and DllMain returning false have different evidence and error propagation.

## PEB/TEB, loader metadata and WOW64

Recover PEB/TEB types from target-specific symbols where possible. Distinguish process parameters, loader data, heap metadata, activation contexts and thread-local storage. Loader lists can change during module loading/unloading; list membership alone is not a complete execution history.

WOW64 analysis requires both native and 32-bit views. Do not read a 32-bit pointer with an 8-byte stride or infer a native TEB layout from the 32-bit TEB. Confirm the debugger's effective machine and address context before interpreting pointers. The presence of a compatibility layer does not mean all APIs and exception transitions follow native x64 conventions.

## Memory manager investigation

Separate reservation, commitment, residency, protection and backing object. A committed page can be nonresident; a mapped region can be copy-on-write; a readable region can become invalid before a later read. Record region boundaries and protection at the time of the observation.

For a process mapping, correlate VAD information, section/file relationships, working-set/page-state evidence and actual bytes. A VAD describes a range and allocation metadata, not a guarantee that every page is resident or unchanged. File-backed executable pages can diverge from disk through relocation, imports, copy-on-write or modification. Explain each difference rather than labeling all divergence the same way.

For page-table interpretation, establish architecture, address-space root, page size and valid entry encoding. Hardware-present PTE bits and software-managed not-present states require different interpretations. Physical memory offsets are not virtual offsets. Large-page mappings change the walk termination and page-offset calculation. Validate translations using a debugger's memory facilities before trusting a handwritten decoder.

## Objects, handles and security

A handle is an index/encoded value interpreted in a handle-table context; it is not an object-body address. Track granted access, object type, handle attributes, ownership, duplication and close/reference lifetime. Handle counts and pointer/reference counts answer different questions.

Tokens encode identity and authorization state. Inspect token type, impersonation level, enabled/disabled privileges, groups, integrity and restrictions together. A privilege's presence does not prove enablement, and enablement does not bypass every policy or protected-object constraint. Use documented access-check behavior to explain a failure before attributing it to an undocumented field.

OBJECT_HEADER optional metadata, fast references and internal pointer encodings must be interpreted from the matching layout and code. Do not apply a universal mask to every apparent pointer. Preserve raw values alongside decoded hypotheses so conclusions can be revisited.

## Native API and subsystem boundaries

Trace Win32 → native API → system-service transition → kernel service as separate layers. Wrapper-level parameter validation can differ from kernel validation. NTSTATUS and Win32 last-error values are separate domains; capture and translate the value returned by the actual failing layer.

Do not hardcode syscall numbers by product name. Record the exact ntdll/kernel build and architecture when studying stubs. Compiler optimizations, inlining, forwarding, API-set resolution and hotpatching can change the visible call path. Follow the target's actual imports, exports and control flow.

## Evidence-driven examples

**Missing initialization log:** verify the compile-time diagnostic flag, actual log destination, parent directory, access rights, return values, buffering and final process status. Add a readiness signal to distinguish process creation from successful initialization. A missing log with ignored open errors is inconclusive.

**A suspicious EPROCESS field:** identify the current kernel/PDB, dump the field through `dt`, inspect the computed address and width, compare the value with an independent process observation, then record the result with build identity. Do not import a Windows 10 offset into Windows 11 merely because nearby fields look plausible.

**A failing file operation:** establish path normalization, current directory, reparse points, share modes, desired access, create disposition, ACLs and partial-read/write semantics. Capture the first failing error and distinguish source-open failure, destination-create failure and final rename/replace failure.

## Required output

Report the observed behavior, exact image/build context, relevant addresses with their basis, commands/tool results, interpretation, confidence, unresolved alternatives and a reproducible verification step. When exporting offsets, include source and field width, and mark whether the target's PDB actually confirmed them.

## Expanded research library

- [Symbols and exact-build offset identity](research/01-symbols-and-offsets.md).
- [Address spaces, paging and MDLs](research/02-memory-and-address-spaces.md).
- [IRQL, I/O and lifetime contracts](research/03-irql-io-and-driver-lifetimes.md).
- [Low-level Windows API cards](research/11-low-level-api-cards.md).
- [Driver crash laboratory](research/12-driver-crash-lab.md).
- [Driver and hypervisor test matrix](research/13-test-matrix.md).
- [Intel VMCS encodings](research/09-intel-vmcs-fields.md) and [AMD VMCB byte offsets](research/10-amd-vmcb-offsets.md).

Read the relevant chapter when investigating a concrete field/API; do not confuse architectural encodings with Windows private structure offsets.
