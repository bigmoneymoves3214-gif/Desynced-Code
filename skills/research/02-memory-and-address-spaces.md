---
name: Memory translation, address spaces and low-level inspection
version: 1.0.0
checked: 2026-12-09
status: researched reference; target-specific runtime validation required
---

# Memory translation, address spaces and low-level inspection

## Keep the namespaces explicit

- User VA: address interpreted through a selected process address space.
- Kernel VA: address interpreted through the relevant kernel translation context.
- Guest VA: virtual address used by guest software.
- Guest PA: address produced by guest page translation.
- Host PA: address produced after the virtualization translation stage.
- Host userspace VA: address of a VMM backing allocation.
- Device logical address: address supplied through the platform DMA interface.
- These namespaces can contain identical numbers while naming different storage.
- Include a namespace in every memory dump annotation.
- Include the processor/partition context when an address is context-dependent.

## A translation investigation

1. Start with a known object and a documented observation method.
2. Select the process context that owns the virtual address.
3. Determine whether the capture includes the relevant translation pages.
4. Record the active paging mode and supported physical-address width.
5. Decode each level with the architecture's entry format.
6. Stop at a valid leaf, including a supported large-page leaf.
7. Keep page offsets separate from page-frame bits.
8. Check reserved bits before interpreting an entry as valid.
9. Check access and execution permissions at every applicable stage.
10. Record which stage produced a fault or refused the access.
11. Treat a missing dump page as missing evidence.
12. Compare the result with a debugger-supported translation command.

[WinDbg !pte](https://learn.microsoft.com/en-us/windows-hardware/drivers/debuggercmds/-pte)
helps inspect Windows paging state.
[Debugger contexts](https://learn.microsoft.com/en-us/windows-hardware/drivers/debugger/controlling-threads-and-processes)
explain why the selected process changes address interpretation.

## Four-level x64 example

For a conventional 4 KiB, four-level translation with a 48-bit canonical VA:

```text
PML4 index = (va >> 39) & 0x1ff
PDPT index = (va >> 30) & 0x1ff
PD index   = (va >> 21) & 0x1ff
PT index   = (va >> 12) & 0x1ff
page byte  = va & 0xfff
```

These arithmetic expressions do not select the correct root automatically.
They do not handle every supported paging mode or every large-page leaf.
They do not make a nonresident page resident.
They do not validate software-defined Windows PTE states.
Do not hardcode a self-map base copied from another machine.
Use target symbols/debugger support to investigate Windows-specific translation structures.
Intel's architecture manuals define hardware translation; Windows adds software state around it.
[Architecture manuals](https://www.intel.com/content/www/us/en/developer/articles/technical/intel-sdm.html).

## Process and object lifetime

- A PID can be reused after process termination.
- A process lookup reference protects object lifetime, not arbitrary application state.
- An object reference does not make every embedded pointer permanent.
- A handle and an object pointer have different ownership rules.
- A borrowed pointer should not escape the scope that keeps it valid.
- An address-space attachment changes context; it does not validate user buffers.
- A user allocation can be unmapped or modified concurrently.
- A mapping can remain numerically identical while its backing pages change.
- Capture a bounded copy when the task needs a stable value.
- Track partial copies and exceptions as first-class outcomes.

## MDL investigation

- Identify who allocated the MDL.
- Identify who owns the described buffer.
- Determine whether pages are already locked or inherently nonpageable.
- Distinguish the original user VA from a system mapping of those pages.
- Record the process context needed to remove a user mapping.
- Track successful lock/map transitions independently.
- Unlock only pages that this path successfully locked.
- Unmap only mappings that this path successfully created.
- Free the descriptor only after its owned resources are released.
- Do not confuse freeing the MDL with freeing the underlying allocation.

See [MmProbeAndLockPages](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/wdm/nf-wdm-mmprobeandlockpages)
and [MmMapLockedPagesSpecifyCache](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/wdm/nf-wdm-mmmaplockedpagesspecifycache).
Successful locking secures physical pages, not the continued validity of the original VA.
Probe/lock can raise exceptions and needs the documented IRQL and exception handling.

## Memory-reading failure categories

- Invalid address: the target namespace has no valid mapping.
- Wrong context: the address belongs to a different process or partition.
- Nonresident capture: the dump does not contain needed pages.
- Short copy: only a prefix of the requested range was available.
- Lifetime race: the owner disappeared or repurposed storage.
- Protection failure: permissions reject the operation.
- Device range: ordinary RAM access semantics do not apply.
- Translation mismatch: paging mode or entry width was decoded incorrectly.
- Integer overflow: size or end-address computation wrapped.
- Stale profile: a field was read using another build's layout.

## Cache and MMIO questions

- Was the resource assigned to this device by PnP?
- Is the range RAM, ROM or MMIO?
- Which cache attributes does the resource require?
- Does another mapping already impose a cache type?
- What access widths and ordering does the device support?
- Are register side effects triggered by a read?
- Is a barrier required before notifying hardware?
- Is the mapping lifetime bounded by device start/stop?
- Does removal wait for outstanding register users?
- Has the failure been reproduced without physical passthrough?

[Mapped device memory](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/wdm/nf-wdm-mmmapiospaceex)
uses an explicit physical resource and protection contract.
[MmGetPhysicalAddress](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/ntddk/nf-ntddk-mmgetphysicaladdress)
is not a substitute for the DMA mapping APIs.

## Recommended evidence bundle

- Exact address and namespace.
- Allocation owner and lifetime.
- Translation root and process context.
- Requested byte range and actual byte count.
- Page size and leaf level.
- Entry bytes before decoding.
- Interpreted permissions.
- Fault/status code and exception context.
- Target build and symbol identity.
- Reproduction sequence and concurrency conditions.
