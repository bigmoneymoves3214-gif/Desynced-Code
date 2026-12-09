---
name: IRQL, I/O contracts and driver lifetime analysis
version: 1.0.0
checked: 2026-12-09
status: researched reference; target-specific runtime validation required
---

# IRQL, I/O contracts and driver lifetime analysis

## Analyze contracts together

A pointer can be non-null and still be unusable at the current IRQL.
A request can contain valid lengths and still lack authorization.
A handle can be valid and still grant insufficient access.
A completion can succeed and still free storage that another path is using.
Record execution level, ownership, trust and state for every important edge.

[Hardware priorities](https://learn.microsoft.com/en-us/windows-hardware/drivers/kernel/managing-hardware-priorities)
and [dispatch IRQLs](https://learn.microsoft.com/en-us/windows-hardware/drivers/kernel/dispatch-routines-and-irqls)
define the execution constraints.

## Per-routine worksheet

- Entry source: dispatch, callback, ISR, DPC, work item or dedicated thread.
- Maximum IRQL permitted by every called DDI.
- Whether the code and accessed data are pageable.
- Thread/process context requirements.
- Locks already held at entry.
- Locks acquired before calling out.
- Whether waiting is legal at that point.
- Whether completion can occur inline.
- Whether removal/unload can race the routine.
- Which reference prevents destruction.
- Which failure path releases that reference.
- Which instrumented test exercises that failure path.

## IRQL review

- DISPATCH_LEVEL code must not rely on pageable storage being faulted in.
- A spin-lock critical section must remain short and bounded.
- Do not call arbitrary callbacks while holding a lock without a contract.
- A higher-priority execution level does not solve lifetime races.
- Restore the prior IRQL; do not lower to a guessed value.
- A zero-timeout poll differs from a blocking wait.
- Interrupt affinity and processor count affect observed races.
- Moving work to a passive worker changes timing and ownership obligations.
- Keep cancellation and removal work out of long spin-lock sections.
- Annotate assumptions that static analysis can check.

## I/O transfer models

For each IOCTL, record its CTL_CODE method and access bits.
The buffer transport method does not replace device ACL checks.
The access bits do not define a complete semantic authorization policy.
Treat offsets and lengths inside the payload as independent untrusted fields.
Validate arithmetic before deriving a pointer into the request buffer.
Handle zero-length input/output explicitly.
Use fixed-width fields for a stable cross-architecture wire format.
Specify structure version and total message length.
Never serialize native pointers as a portable protocol.

[Neither I/O](https://learn.microsoft.com/en-us/windows-hardware/drivers/kernel/using-neither-buffered-nor-direct-i-o)
requires particular care with user addresses and execution context.
Probe success is not a permanent guarantee against later modification.
Copy nested user values before making decisions that depend on them.

## IRP state machine

- Identify the owner before and after each transition.
- Record whether the dispatch path returns pending.
- Record who marks the IRP pending.
- Record whether lower completion can run before dispatch returns.
- Ensure only one path completes the request.
- Ensure the losing cancel/completion path relinquishes ownership.
- Keep a reference for every asynchronous user of request storage.
- Do not inspect an IRP after final completion unless ownership permits it.
- Avoid completing while holding a spin lock.
- Exercise immediate completion and delayed completion separately.
- Exercise cancellation before queueing and after dequeueing separately.
- Exercise device removal while requests are outstanding.

[IoCallDriver](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/wdm/nf-wdm-iocalldriver)
and [IoCompleteRequest](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/wdm/nf-wdm-iocompleterequest)
are separate ownership boundaries.

## Initialization rollback

Write down every successful acquisition in order:

1. Registry/configuration data.
2. Device object or framework device.
3. Device interface or symbolic name.
4. Queues and work items.
5. Interrupt registration.
6. Memory mappings and DMA resources.
7. Timers and threads.
8. Notifications and callbacks.
9. Public readiness flag.

For each failure edge, release only acquired resources in dependency order.
Do not publish readiness before all required components exist.
A partially initialized device must reject requests coherently.
A registry write succeeding does not prove a device is ready.
A service being registered does not prove its DriverEntry succeeded.
A successful load does not prove the unload path is correct.

## Unload/removal ordering

- Stop accepting new requests.
- Prevent new callbacks from acquiring transient references.
- Cancel timers and deferred work using their documented synchronization.
- Drain outstanding I/O and references.
- Stop device activity before unmapping its registers.
- Free callback-visible data after callback completion is guaranteed.
- Remove public names after the access policy no longer permits new opens.
- Record any request that cannot be drained.
- Avoid a teardown wait that depends on the lock currently held.
- Repeat load/unload and surprise-removal scenarios in a disposable guest.

## Debugger entry points

```text
!drvobj \Driver\YourDriver 7
!devstack <device-object>
!irp <irp-address> 1
!analyze -v
```

The placeholders above must be replaced with addresses from the current capture.
[Driver object inspection](https://learn.microsoft.com/en-us/windows-hardware/drivers/debuggercmds/-drvobj),
[device stack inspection](https://learn.microsoft.com/en-us/windows-hardware/drivers/debuggercmds/-devstack),
and [IRP inspection](https://learn.microsoft.com/en-us/windows-hardware/drivers/debuggercmds/-irp)
provide complementary views.
A dispatch pointer indicates code ownership, not the history of every request.
A stack frame alone does not establish the first corrupting write.
