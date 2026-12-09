---
name: Driver analysis
version: 3.0.0
tags: driver, wdm, kmdf, ioctl, irp, device, dispatch
source: Desynced editorial reference; Microsoft WDK contracts
---

Identify WDM/KMDF/UMDF model, target OS/architecture, driver signing state and build symbols. Map DriverEntry, unload, dispatch functions, AddDevice and framework callbacks from actual evidence. Framework-generated code can obscure driver-owned behavior.

For each IOCTL, record device type, access bits, buffering method, function number, accepted lengths, output initialization and requestor context. Trace trust boundaries from the caller's handle access to request validation and final resource access. Validate input/output lengths, arithmetic, offsets, alignment and every pointer lifetime. Distinguish buffered I/O, direct I/O and METHOD_NEITHER; an MDL does not independently prove semantic authorization.

Model IRP ownership explicitly: who may cancel, complete, queue, retain or free each request, and under which lock/IRQL. Check completion exactly once and lifetime through asynchronous work. For remove/unload paths, account for pending I/O, references, work items, timers and callbacks. A successful unload requires teardown synchronization.

Use targeted fault injection and verifier settings in a test environment to reproduce a specific hypothesis. Preserve the original sample, dump, build and symbols. Avoid drawing conclusions from pseudocode alone; corroborate critical branches and accesses in assembly.

Example: an output length check of `count * sizeof(entry)` is insufficient if multiplication can wrap. Establish the operand widths in assembly and test boundary values against checked arithmetic.

References: https://learn.microsoft.com/en-us/windows-hardware/drivers/ ; https://learn.microsoft.com/en-us/windows-hardware/drivers/kernel/introduction-to-i-o-control-codes

## Driver intake and implementation model

Identify the image hash, PE machine, subsystem, linker/compiler clues, imports, signing metadata, loaded base, image version and matching PDB. Determine whether the component is WDM, KMDF, UMDF, a file-system/minifilter, network component or another framework-backed driver. The framework changes ownership and callback contracts; a generic dispatch model cannot be applied to every driver.

Map initialization, device creation/attachment, symbolic links or interfaces, dispatch/callback registration, queue configuration, timers/work items and unload/removal. For framework drivers, distinguish framework glue from driver-owned callbacks before reconstructing behavior. An export name or familiar constant is an anchor, not proof of the entire model.

## DRIVER_OBJECT and DEVICE_OBJECT interpretation

Use matching symbols or documented WDK members for inspection. Record the image range behind DriverStart/DriverSize, driver name, device chain, dispatch table and relevant unload/start routines. Validate that candidate function pointers resolve to plausible executable locations, allowing documented/framework forwarding or stubs rather than assuming every pointer must land in the same image.

DRIVER_OBJECT is partially opaque; published members and internal loader metadata have different contracts. DriverSection is not a universal structure type that can be cast identically across builds. DEVICE_OBJECT extensions are driver-specific: recover their allocation size, initialization, ownership and access sites before assigning a layout.

The built-in Windows offset reference profiles include a cited Windows 11 24H2 x64 DRIVER_OBJECT layout. Treat it as a reference and verify the actual target. Dispatch-table element offsets depend on both the table field and pointer width; do not copy x64 arithmetic into x86.

## Device exposure and authorization

Map how a caller obtains a handle: device namespace/interface, device security, requested/granted access, share mode and create/open dispatch. Separate handle-open authorization from authorization of each operation. A successfully opened device is not proof that a caller is allowed to perform every IOCTL.

For an IOCTL record its raw value, decoded fields, symbolic name if supported, buffering method and access requirement. Cross-check custom definitions with the caller and dispatch code. Do not infer the full contract from a CTL_CODE name alone; aliases, versioning and variable-length payloads can change semantics.

## Request contract worksheet

For every request, write down:

1. Entry point and dispatch/framework callback.
2. Caller/requestor mode and current process/thread context.
3. Required handle access and operation-specific authorization.
4. Input/output lengths, element counts, offset arithmetic and alignment.
5. Buffer ownership, mapping, direction and lifetime.
6. Synchronization, IRQL and pageable/nonpageable constraints.
7. Queueing, cancellation, completion and teardown ownership.
8. Exact status and bytes-returned behavior on every exit path.

Use that worksheet to compare successful and failing paths. An error return with partially initialized output, an incorrect Information length or a swallowed downstream failure is a distinct bug from a buffer overflow.

## Buffered, direct and neither I/O

For buffered I/O, identify the system buffer's input/output use and validate all declared lengths before accessing or returning bytes. Do not leak uninitialized portions when output lengths exceed initialized data. Preserve the distinction between input data consumed and output data produced.

For direct I/O, inspect the first/control buffer separately from the MDL-backed data buffer. Track how pages were locked, how they are mapped, whether the driver reads or writes, mapping failure behavior and cleanup. A successful mapping says nothing about the semantic validity or authorization of the request contents.

For METHOD_NEITHER/user pointers, validate execution context, address range, access direction, exception handling and lifetime. A pointer checked earlier can become invalid later; asynchronous processing changes the problem. Copy or otherwise preserve necessary request data under an appropriate contract rather than treating one validation as permanent ownership.

## Length and layout recovery

Recover actual operand widths from assembly. Check `count * stride`, `offset + length`, header-plus-array sizing, signed/unsigned conversion, truncation and alignment rounding independently. Validate both minimum and maximum lengths. Variable-length structures may use a trailing array, embedded offsets or version fields; infer the scheme from all consumers.

Build field tables with offset, size, access type, read/write sites and confidence. A constant offset in one dispatch path may address a versioned substructure. Confirm structure packing and pointer width against the actual caller/driver pair. Cross-bitness callers require explicit pointer/structure conversion where the contract uses pointer-sized fields.

## IRP lifecycle and stack locations

Establish who owns the IRP at each point: caller, current driver, lower driver, queue, completion routine or framework. Follow stack-location setup, forwarding, pending marking, completion invocation and final status. Do not complete a request twice, use it after completion, or free resources still referenced by a lower stack.

Cancellation is a race among request completion, queued ownership and cancellation handling. Identify the lock/serialization mechanism and exact transfer of ownership. A cancellation flag is state, not by itself proof that a particular routine owns cleanup. Test cancel-before-queue, cancel-while-queued, cancel-during-execution and cancel-after-completion boundaries.

## Initialization, unload and PnP/power

Every successful initialization step needs a corresponding cleanup path when a later step fails. Track partially created devices, interfaces, allocated extensions, callbacks, worker threads, lookaside structures and synchronization objects. An unload routine should not assume DriverEntry reached its final line.

For PnP/removal and power transitions, identify which requests can arrive, which queues stop, what work must drain and what state is retained. Teardown must account for callbacks and asynchronous work already in flight. Do not solve a lifetime race by adding an arbitrary sleep.

## Debugger notebook

```text
lmvm targetdriver
!drvobj targetdriver 7
dt nt!_DRIVER_OBJECT
dt nt!_DEVICE_OBJECT
!irp <request-address>
dt nt!_IRP <request-address>
```

Resolve the actual module/driver name and address through available debugger/MCP evidence before issuing address-based commands. Check extension availability and symbol status. Commands shown here are investigation templates, not output from a particular target.

When a dispatch pointer looks wrong, capture the table field, index, pointer width, raw pointer, module ownership, relevant disassembly and initialization write site. Do not interpret an indirect table as a vtable merely because its entries point to code.

## Failure patterns to test

- Length validation accepts a wrapped product or sum.
- Output Information exceeds initialized output bytes.
- Cleanup frees a buffer while queued work still references it.
- A lower driver returns failure but the upper driver reports success.
- Pending/completion ownership changes on an uncommon error path.
- An initialization failure leaves a registered callback or live worker.
- A cancellation path races the normal completion path.
- A 32-bit caller's structure is parsed with native pointer-width offsets.
- The dump/PDB does not match the tested driver build.

## Reproduction and verification

Use a disposable Windows VM, preserve a checkpoint and record OS/driver/WDK identities. Test a focused hypothesis with an appropriate workload and debugger/verifier evidence. Avoid broad verifier settings without a recovery plan; record how to return the VM to its previous state. A timeout or transport disconnect does not prove a guest command stopped.

Report the exact request/trigger, affected entry path, root cause, ownership/length/IRQL evidence, targeted fix, meaningful regression test and remaining uncertainty. Distinguish a static finding, a reproducible crash and a verified correction.

## Expanded research library

- [Symbols and exact-build offset identity](research/01-symbols-and-offsets.md).
- [Address spaces, paging and MDLs](research/02-memory-and-address-spaces.md).
- [IRQL, I/O and lifetime contracts](research/03-irql-io-and-driver-lifetimes.md).
- [Low-level Windows API cards](research/11-low-level-api-cards.md).
- [Driver crash laboratory](research/12-driver-crash-lab.md).
- [Driver and hypervisor test matrix](research/13-test-matrix.md).
- [Intel VMCS encodings](research/09-intel-vmcs-fields.md) and [AMD VMCB byte offsets](research/10-amd-vmcb-offsets.md).

Read the relevant chapter when investigating a concrete field/API; do not confuse architectural encodings with Windows private structure offsets.
