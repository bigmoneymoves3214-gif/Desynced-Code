---
name: Windows Hypervisor Platform implementation notebook
version: 1.0.0
checked: 2026-12-09
status: researched reference; target-specific runtime validation required
---

# Windows Hypervisor Platform implementation notebook

## Supported API path

WHP lets a userspace VMM manage partitions and virtual processors through Windows APIs.
It does not require private Hyper-V object offsets for its documented operations.
Its availability and optional features must be queried on the actual host.
The SDK's declarations define ABI layout; do not hand-copy an assumed native structure packing.

[WHP API overview](https://learn.microsoft.com/en-us/virtualization/api/hypervisor-platform/hypervisor-platform)
is the starting point for supported capabilities and architecture differences.

## Lifecycle

```text
query capability
create partition object
set required partition properties
setup partition
allocate and map guest RAM
create virtual processor
initialize processor state
run and handle exits
cancel/join running processors
release virtual processors
release partition and backing allocations
```

[WHvCreatePartition](https://learn.microsoft.com/en-us/virtualization/api/hypervisor-platform/funcs/whvcreatepartition)
creates an object that still needs configuration and setup.
[WHvSetupPartition](https://learn.microsoft.com/en-us/virtualization/api/hypervisor-platform/funcs/whvsetuppartition)
performs the setup transition.
Treat every failed step as a partial-construction rollback case.
Do not expose an incompletely configured partition to the run loop.

## Guest RAM ownership

- Allocate host backing with an explicit lifetime owner.
- Check the required alignment and supported mapping flags.
- Check guest start-plus-size arithmetic.
- Store the guest physical range separately from its host pointer.
- Keep backing alive while the hypervisor can reference it.
- Keep backing alive while an emulator can reference it.
- Prevent overlapping mappings unless the API and design explicitly allow them.
- Synchronize mapping changes against running virtual processors.
- Track which mappings actually succeeded.
- Release only those mappings during failure cleanup.

[WHvMapGpaRange](https://learn.microsoft.com/en-us/virtualization/api/hypervisor-platform/funcs/whvmapgparange)
maps caller-process storage into a partition's guest physical space.
That mapping does not construct the guest OS's own page tables.

## Virtual processor ownership

- Choose a stable virtual processor index.
- Verify it fits the configured processor count.
- Store the creating partition handle beside the index.
- Initialize registers for the selected guest execution mode.
- Keep extended processor state policy explicit.
- Allow only a controlled owner to run a given VP at a time.
- Coordinate cancellation with the thread that owns the blocking run call.
- Join that thread before releasing dependent storage.
- Record the final exit context before teardown.

[VP creation](https://learn.microsoft.com/en-us/virtualization/api/hypervisor-platform/funcs/whvcreatevirtualprocessor)
and [register initialization](https://learn.microsoft.com/en-us/virtualization/api/hypervisor-platform/funcs/whvsetvirtualprocessorregisters)
are separate operations.

## Exit dispatcher design

- Validate that the returned exit context fits the selected SDK ABI.
- Dispatch on the documented exit reason.
- Keep raw context bytes for unknown reasons.
- Decode memory-access exits using the reported access metadata.
- Decode I/O exits using port width and instruction context.
- Emulate only operations your backend explicitly supports.
- Preserve architectural exceptions instead of treating all exits as errors.
- Advance the instruction pointer only when the emulated instruction completed.
- Do not advance it again when retrying an instruction after mapping memory.
- Treat an unrecoverable or unsupported exit as a bounded error result.

[WHvRunVirtualProcessor](https://learn.microsoft.com/en-us/virtualization/api/hypervisor-platform/funcs/whvrunvirtualprocessor)
returns an exit context for the VMM to handle.
A successful API call is not proof that the guest workload succeeded.
The exit reason and guest-visible state establish the workload result.

## Cancellation test

1. Start a VP with a deterministic long-running instruction loop.
2. Confirm the runner thread reached the blocking execution call.
3. Request cancellation from another controlled thread.
4. Capture the returned exit context and API status.
5. Join the runner thread with a bounded application timeout.
6. Delete the VP only after the owner leaves the run call.
7. Repeat during simultaneous memory/device activity.
8. Check that all backing allocations remain valid until their last user exits.

[WHvCancelRunVirtualProcessor](https://learn.microsoft.com/en-us/virtualization/api/hypervisor-platform/funcs/whvcancelrunvirtualprocessor)
is an API-level cancellation request; application lifetime coordination is still necessary.

## First useful test guest

- A tiny known instruction image is easier to debug than an OS boot failure.
- Include one expected exit and a known register signature.
- Use a fixed guest RAM map documented in the test.
- Keep the instruction bytes in source control.
- Check the signature after exit.
- Repeat with an unmapped page to validate the fault path.
- Repeat after cancellation to validate resource cleanup.
- Introduce additional devices only after these tests are repeatable.
