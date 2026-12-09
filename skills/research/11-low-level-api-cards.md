---
name: Low-level Windows DDI and WHP API contract cards
version: 1.0.0
checked: 2026-12-09
status: researched reference; target-specific runtime validation required
---

# Low-level Windows DDI and WHP API contract cards

## How to use these cards

IRQL is a maximum/conditional contract, not a recommendation to run work at that level.
Validate the complete current documentation and WDK annotations before implementation.
The tests are proposed experiments for a disposable guest; none are claimed as executed here.
Keep reference/lifetime rules separate from the validity of embedded pointers.

## PsLookupProcessByProcessId

- Header family: `ntifs.h`.
- IRQL: <= APC_LEVEL.
- Contract: Lookup returns a referenced process object on success.
- Ownership: Release the successful reference with ObDereferenceObject.
- Failure concern: A stale or reused PID does not establish process identity.
- Proposed test: Terminate the target while the caller holds and later releases its reference.
- Capture: status/exception, actual byte count where relevant, target build and stack.
- Primary reference: [PsLookupProcessByProcessId](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/ntifs/nf-ntifs-pslookupprocessbyprocessid).

## KeStackAttachProcess

- Header family: `ntifs.h`.
- IRQL: < DISPATCH_LEVEL.
- Contract: Temporarily changes the current thread address-space attachment.
- Ownership: Pair each successful attachment with KeUnstackDetachProcess.
- Failure concern: Complex work inside the attached interval can create dependency problems.
- Proposed test: Exercise a failure inside the attached scope and verify detach still executes.
- Capture: status/exception, actual byte count where relevant, target build and stack.
- Primary reference: [KeStackAttachProcess](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/ntifs/nf-ntifs-kestackattachprocess).

## MmProbeAndLockPages

- Header family: `wdm.h`.
- IRQL: pageable <= APC_LEVEL; nonpageable <= DISPATCH_LEVEL.
- Contract: Validates access and locks the MDL-described pages; exceptions are possible.
- Ownership: Unlock only after a successful lock owned by this path.
- Failure concern: Locked physical pages do not keep the original virtual address stable.
- Proposed test: Unmap the original user range after locking and distinguish the system mapping.
- Capture: status/exception, actual byte count where relevant, target build and stack.
- Primary reference: [MmProbeAndLockPages](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/wdm/nf-wdm-mmprobeandlockpages).

## MmMapLockedPagesSpecifyCache

- Header family: `wdm.h`.
- IRQL: kernel <= DISPATCH_LEVEL; user <= APC_LEVEL.
- Contract: Maps MDL-described pages with the documented access/cache policy.
- Ownership: Unmap using the corresponding routine and correct process context.
- Failure concern: Kernel callers must use BugCheckOnFailure=false and handle failure.
- Proposed test: Force a mapping allocation failure and verify cleanup without a deliberate bugcheck.
- Capture: status/exception, actual byte count where relevant, target build and stack.
- Primary reference: [MmMapLockedPagesSpecifyCache](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/wdm/nf-wdm-mmmaplockedpagesspecifycache).

## MmMapIoSpaceEx

- Header family: `wdm.h`.
- IRQL: <= DISPATCH_LEVEL.
- Contract: Maps a physical resource range with selected protection flags.
- Ownership: Unmap the acquired range when the resource is no longer owned.
- Failure concern: A numeric physical address alone does not authorize device-register access.
- Proposed test: Stop/remove the device while outstanding register users are drained.
- Capture: status/exception, actual byte count where relevant, target build and stack.
- Primary reference: [MmMapIoSpaceEx](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/wdm/nf-wdm-mmmapiospaceex).

## ExAllocatePool2

- Header family: `wdm.h`.
- IRQL: <= DISPATCH_LEVEL; nonpaged allocation at DISPATCH_LEVEL.
- Contract: Allocates tagged pool; zero initialization is the default.
- Ownership: Release the allocation using the matching pool ownership path.
- Failure concern: A zero tag or invalid flags can fail allocation.
- Proposed test: Inject allocation failure at each initialization step and check rollback.
- Capture: status/exception, actual byte count where relevant, target build and stack.
- Primary reference: [ExAllocatePool2](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/wdm/nf-wdm-exallocatepool2).

## IoCallDriver

- Header family: `wdm.h`.
- IRQL: <= DISPATCH_LEVEL.
- Contract: Passes the request to the specified lower device object.
- Ownership: Respect pending and completion ownership across the call.
- Failure concern: A lower driver may complete the request before the call returns.
- Proposed test: Use a lower test device that alternates inline and delayed completion.
- Capture: status/exception, actual byte count where relevant, target build and stack.
- Primary reference: [IoCallDriver](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/wdm/nf-wdm-iocalldriver).

## IoCompleteRequest

- Header family: `wdm.h`.
- IRQL: <= DISPATCH_LEVEL.
- Contract: Completes an IRP through its completion chain.
- Ownership: Complete exactly once under the request ownership state machine.
- Failure concern: Do not complete an IRP while holding a spin lock.
- Proposed test: Race cancellation against normal completion and count final completions.
- Capture: status/exception, actual byte count where relevant, target build and stack.
- Primary reference: [IoCompleteRequest](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/wdm/nf-wdm-iocompleterequest).

## ProbeForRead

- Header family: `wdm.h`.
- IRQL: <= APC_LEVEL.
- Contract: Checks a user range and alignment and can raise an exception.
- Ownership: It acquires no lasting reference or immutable copy.
- Failure concern: Another thread can change the range after a successful probe.
- Proposed test: Modify nested input after validation and ensure the driver uses a captured copy.
- Capture: status/exception, actual byte count where relevant, target build and stack.
- Primary reference: [ProbeForRead](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/wdm/nf-wdm-probeforread).

## ObReferenceObjectByHandle

- Header family: `wdm.h`.
- IRQL: PASSIVE_LEVEL.
- Contract: Resolves a handle with requested access and optional expected object type.
- Ownership: Dereference the returned object after successful use.
- Failure concern: Use UserMode for handles supplied from user address space.
- Proposed test: Pass a valid handle of the wrong type and a handle lacking required rights.
- Capture: status/exception, actual byte count where relevant, target build and stack.
- Primary reference: [ObReferenceObjectByHandle](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/wdm/nf-wdm-obreferenceobjectbyhandle).

## MmCopyMemory

- Header family: `ntddk.h`.
- IRQL: <= APC_LEVEL.
- Contract: Copies virtual or physical source bytes into a nonpageable target buffer.
- Ownership: The caller owns the destination allocation and its bounds.
- Failure concern: Track status and NumberOfBytesTransferred; partial copies are meaningful.
- Proposed test: Copy across a valid-to-invalid page boundary and verify short-copy reporting.
- Capture: status/exception, actual byte count where relevant, target build and stack.
- Primary reference: [MmCopyMemory](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/ntddk/nf-ntddk-mmcopymemory).

## MmGetPhysicalAddress

- Header family: `ntddk.h`.
- IRQL: any IRQL with a valid nonpaged address.
- Contract: Resolves a valid nonpaged virtual address to its physical address.
- Ownership: It does not allocate storage or establish DMA ownership.
- Failure concern: It must not be used as a substitute for DMA address mapping.
- Proposed test: Compare CPU physical-address observation with the DMA API result without equating them.
- Capture: status/exception, actual byte count where relevant, target build and stack.
- Primary reference: [MmGetPhysicalAddress](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/ntddk/nf-ntddk-mmgetphysicaladdress).

## WHvCreatePartition

- Interface: Windows Hypervisor Platform userspace API.
- ABI source: installed SDK declarations, never a guessed structure layout.
- Contract: Creates the partition object before hypervisor setup.
- Proposed test: Use an RAII owner that deletes a partially configured partition.
- Check: HRESULT and operation-specific returned context.
- Capture: SDK version, capabilities, partition properties and VP identity.
- Cleanup: preserve ownership through partial-construction failure.
- Primary reference: [WHvCreatePartition](https://learn.microsoft.com/en-us/virtualization/api/hypervisor-platform/funcs/whvcreatepartition).

## WHvSetPartitionProperty

- Interface: Windows Hypervisor Platform userspace API.
- ABI source: installed SDK declarations, never a guessed structure layout.
- Contract: Configures a named property with a typed buffer and size.
- Proposed test: Reject a mismatched property payload size before calling the API.
- Check: HRESULT and operation-specific returned context.
- Capture: SDK version, capabilities, partition properties and VP identity.
- Cleanup: preserve ownership through partial-construction failure.
- Primary reference: [WHvSetPartitionProperty](https://learn.microsoft.com/en-us/virtualization/api/hypervisor-platform/funcs/whvsetpartitionproperty).

## WHvSetupPartition

- Interface: Windows Hypervisor Platform userspace API.
- ABI source: installed SDK declarations, never a guessed structure layout.
- Contract: Transitions the configured object into an initialized hypervisor partition.
- Proposed test: Test a missing required property and verify deterministic rollback.
- Check: HRESULT and operation-specific returned context.
- Capture: SDK version, capabilities, partition properties and VP identity.
- Cleanup: preserve ownership through partial-construction failure.
- Primary reference: [WHvSetupPartition](https://learn.microsoft.com/en-us/virtualization/api/hypervisor-platform/funcs/whvsetuppartition).

## WHvMapGpaRange

- Interface: Windows Hypervisor Platform userspace API.
- ABI source: installed SDK declarations, never a guessed structure layout.
- Contract: Maps host-process backing into a guest physical range.
- Proposed test: Keep backing allocated until all mappings and users are released.
- Check: HRESULT and operation-specific returned context.
- Capture: SDK version, capabilities, partition properties and VP identity.
- Cleanup: preserve ownership through partial-construction failure.
- Primary reference: [WHvMapGpaRange](https://learn.microsoft.com/en-us/virtualization/api/hypervisor-platform/funcs/whvmapgparange).

## WHvCreateVirtualProcessor

- Interface: Windows Hypervisor Platform userspace API.
- ABI source: installed SDK declarations, never a guessed structure layout.
- Contract: Creates a VP identified by partition and index.
- Proposed test: Test an out-of-range or duplicate index and preserve the returned error.
- Check: HRESULT and operation-specific returned context.
- Capture: SDK version, capabilities, partition properties and VP identity.
- Cleanup: preserve ownership through partial-construction failure.
- Primary reference: [WHvCreateVirtualProcessor](https://learn.microsoft.com/en-us/virtualization/api/hypervisor-platform/funcs/whvcreatevirtualprocessor).

## WHvSetVirtualProcessorRegisters

- Interface: Windows Hypervisor Platform userspace API.
- ABI source: installed SDK declarations, never a guessed structure layout.
- Contract: Sets named registers from the SDK-defined value representation.
- Proposed test: Test a known register signature and read it back before running.
- Check: HRESULT and operation-specific returned context.
- Capture: SDK version, capabilities, partition properties and VP identity.
- Cleanup: preserve ownership through partial-construction failure.
- Primary reference: [WHvSetVirtualProcessorRegisters](https://learn.microsoft.com/en-us/virtualization/api/hypervisor-platform/funcs/whvsetvirtualprocessorregisters).

## WHvRunVirtualProcessor

- Interface: Windows Hypervisor Platform userspace API.
- ABI source: installed SDK declarations, never a guessed structure layout.
- Contract: Runs a VP until an exit is returned to the caller.
- Proposed test: Decode exit reason before claiming the guest instruction sequence succeeded.
- Check: HRESULT and operation-specific returned context.
- Capture: SDK version, capabilities, partition properties and VP identity.
- Cleanup: preserve ownership through partial-construction failure.
- Primary reference: [WHvRunVirtualProcessor](https://learn.microsoft.com/en-us/virtualization/api/hypervisor-platform/funcs/whvrunvirtualprocessor).

## WHvCancelRunVirtualProcessor

- Interface: Windows Hypervisor Platform userspace API.
- ABI source: installed SDK declarations, never a guessed structure layout.
- Contract: Requests interruption of a running VP.
- Proposed test: Join the execution owner before deleting the VP or its backing state.
- Check: HRESULT and operation-specific returned context.
- Capture: SDK version, capabilities, partition properties and VP identity.
- Cleanup: preserve ownership through partial-construction failure.
- Primary reference: [WHvCancelRunVirtualProcessor](https://learn.microsoft.com/en-us/virtualization/api/hypervisor-platform/funcs/whvcancelrunvirtualprocessor).
