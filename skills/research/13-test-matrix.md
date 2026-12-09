---
name: Driver and hypervisor experiment matrix
version: 1.0.0
checked: 2026-12-09
status: researched reference; target-specific runtime validation required
---

# Driver and hypervisor experiment matrix

## Test status and use

These are original proposed engineering experiments, not a report that they ran.
Run crash-oriented cases only in the configured disposable guest.
Select the cases relevant to the actual driver/backend and record unsupported cases explicitly.
Each result needs the exact binary hash, guest checkpoint and build identity.
Use the API and architecture chapters for the underlying contracts.

## D01: Allocation failure during initialization

- Preconditions: A driver with instrumented acquisition steps.
- Action: Fail each allocation in turn before public readiness.
- Expected invariant: Every earlier acquisition is released once; no device accepts requests prematurely.
- Retain: Pool tags, acquisition log, returned NTSTATUS and remaining objects.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## D02: Inline lower-driver completion

- Preconditions: A two-layer test device with a controllable lower path.
- Action: Alternate synchronous completion with delayed completion.
- Expected invariant: The upper layer never touches a completed/freed request.
- Retain: IRP ownership transitions, pending flags and completion count.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## D03: Cancel versus completion

- Preconditions: One queued request and a deterministic cancellation barrier.
- Action: Release cancellation and normal completion from different workers.
- Expected invariant: Exactly one final completion and no use after ownership transfer.
- Retain: Both worker traces and the final request status.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## D04: Unload with outstanding work

- Preconditions: A driver that can queue deferred work.
- Action: Request unload/removal while a worker owns device context.
- Expected invariant: Teardown waits or rejects coherently; no worker accesses released state.
- Retain: Reference counts, worker join result and unload duration.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## D05: User range changed after probe

- Preconditions: A METHOD_NEITHER test request in the guest.
- Action: Change or unmap the range after the driver validates it.
- Expected invariant: Access faults become bounded request failures; decisions use captured values.
- Retain: Exception/status and the exact timing barrier.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## D06: Length multiplication overflow

- Preconditions: An IOCTL containing count and element size fields.
- Action: Supply count values that overflow the decoder arithmetic.
- Expected invariant: The request is rejected before allocation or pointer derivation.
- Retain: Raw request, checked arithmetic result and response length.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## D07: Output tail disclosure

- Preconditions: A variable-size response structure.
- Action: Request more output capacity than the initialized payload needs.
- Expected invariant: Only initialized bytes are reported as valid response data.
- Retain: Returned byte count and a hex capture of the response.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## D08: Object handle type mismatch

- Preconditions: A device command accepting a user handle.
- Action: Supply a valid handle to the wrong object type.
- Expected invariant: The expected-type check rejects it without treating it as another object.
- Retain: Handle origin, requested access and returned status.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## D09: Insufficient handle rights

- Preconditions: An operation with explicit object access requirements.
- Action: Pass a handle opened without those rights.
- Expected invariant: Access checks fail before the privileged action.
- Retain: Handle rights, requestor mode and object-reference status.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## D10: Short memory copy

- Preconditions: Two adjacent guest pages with only the first readable.
- Action: Copy a range crossing the boundary.
- Expected invariant: The caller uses status and transferred length without reading an unfilled tail.
- Retain: Requested bytes, transferred bytes and destination initialization.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## D11: MDL lock rollback

- Preconditions: A request path that allocates and locks an MDL.
- Action: Cause the probe/lock operation to raise an exception.
- Expected invariant: The descriptor is released without unlocking pages that never locked.
- Retain: Exception record and per-resource ownership state.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## D12: Mapping allocation failure

- Preconditions: A path mapping already locked pages.
- Action: Inject failure at the mapping allocation boundary.
- Expected invariant: The caller handles a null result and retains a valid cleanup path.
- Retain: MDL state, map result, unlock and free events.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## D13: Duplicate completion detection

- Preconditions: A test request with independent error and success paths.
- Action: Force a late error after the success path takes ownership.
- Expected invariant: The losing path does not complete the same IRP again.
- Retain: Completion-owner token and assertion/Verifier output.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## D14: Repeated load and unload

- Preconditions: A non-PnP legacy test driver that supports unload.
- Action: Repeat load/test/unload with a fixed iteration budget.
- Expected invariant: Objects, pool allocations and callbacks do not accumulate.
- Retain: Per-iteration resource counts and tested binary hash.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## D15: Wrong-architecture driver

- Preconditions: A disposable guest and a deliberately mismatched binary.
- Action: Attempt normal guest deployment.
- Expected invariant: Installation rejection is reported as a load failure, never as a successful test.
- Retain: Guest architecture, PE machine type and installer/service status.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## D16: INF without matching hardware

- Preconditions: An INF package intended for a specific device ID.
- Action: Stage/install the package in a guest without that device.
- Expected invariant: Package staging is distinguished from device start and exercised behavior.
- Retain: pnputil output, device inventory and package identity.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## L01: Guest bugcheck and restart

- Preconditions: A prepared VM with dump prerequisites satisfied.
- Action: Run an explicitly crash-oriented test inside the guest.
- Expected invariant: Fresh guest evidence is collected; host transport loss is not the sole classifier.
- Retain: Bugcheck event, dump hash, boot identities and checkpoint name.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## L02: Transport disconnect without crash

- Preconditions: A healthy guest with a running test.
- Action: Interrupt remoting without requesting a bugcheck.
- Expected invariant: Outcome remains inconclusive unless independent evidence establishes more.
- Retain: Transport error, later boot identity and System events.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## L03: Guest restart without bugcheck

- Preconditions: A prepared guest and active experiment.
- Action: Restart Windows through a normal guest operation.
- Expected invariant: Changed boot identity does not become a confirmed driver bugcheck.
- Retain: Boot timestamps, shutdown events and absence/presence of dump evidence.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## L04: Event-query permission failure

- Preconditions: A guest account lacking the required observation rights.
- Action: Attempt a lab probe.
- Expected invariant: The failed query cannot produce a clean observation result.
- Retain: Query error, account identity and classifier output.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## L05: Crash dump exceeds collection budget

- Preconditions: A fresh guest dump larger than maxMiB.
- Action: Collect with a deliberately smaller byte budget.
- Expected invariant: The dump is listed as skipped and never claimed as copied.
- Retain: Manifest skipped list, byte budget and collected file hashes.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## L06: Restore before collection

- Preconditions: A run whose guest has uncollected evidence.
- Action: Review the restore action before choosing recovery.
- Expected invariant: The workflow makes discard behavior explicit; analysis records missing evidence.
- Retain: Checkpoint identity, collection manifest state and recovery decision.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## H01: Known first exit

- Preconditions: One virtual processor and a tiny deterministic guest image.
- Action: Execute to a deliberately selected exit.
- Expected invariant: Exit reason and register signature match the test definition.
- Retain: Instruction bytes, register state and raw exit context.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## H02: Invalid initial guest state

- Preconditions: A disposable nested VMM configuration.
- Action: Submit one intentionally inconsistent state field.
- Expected invariant: Entry refusal is separated from an ordinary guest exception.
- Retain: Capabilities, initialization values and exact API/hardware status.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## H03: Unsupported optional feature

- Preconditions: A backend lacking one optional feature.
- Action: Request that feature through the configuration layer.
- Expected invariant: The request fails before using unsupported state or instructions.
- Retain: Capability bit, requested setting and bounded error result.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## H04: Mapping boundary read

- Preconditions: A mapped page followed by an unmapped range.
- Action: Read the final mapped byte and the first unmapped byte.
- Expected invariant: The first access succeeds and the second reports the correct fault namespace.
- Retain: Guest address, map generation, access type and exit metadata.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## H05: Write permission removal

- Preconditions: A page that is initially writable.
- Action: Remove write permission with the backend-required synchronization.
- Expected invariant: Subsequent writes obey the new permission on every active vCPU.
- Retain: Mapping generations, invalidation evidence and per-vCPU outcomes.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## H06: Execute permission fault

- Preconditions: A guest code page with execute permission removed.
- Action: Attempt to execute a known instruction on that page.
- Expected invariant: The reported access is an execute fault, not a fabricated guest page fault.
- Retain: Instruction address, translation stages and raw exit context.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## H07: Backing replacement under contention

- Preconditions: Two vCPUs accessing a shared guest page.
- Action: Replace backing using the designed lifetime/invalidation protocol.
- Expected invariant: No stale backing is reclaimed while a processor or emulator still uses it.
- Retain: Generation transition, reference lifetime and observed data signatures.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## H08: Address-range overflow

- Preconditions: A mapping API wrapper with checked arithmetic.
- Action: Request a start and size whose end exceeds the supported range.
- Expected invariant: Validation rejects the request before a backend call or allocation.
- Retain: Original operands, address width and checked error.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## H09: Repeated VP cancellation

- Preconditions: A VP executing a deterministic long-running loop.
- Action: Cancel, join and destroy it repeatedly.
- Expected invariant: No execution owner survives deletion and no backing is freed early.
- Retain: Run/cancel results, join duration and resource counts.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## H10: Unknown exit reason

- Preconditions: An exit dispatcher with a diagnostic injection hook.
- Action: Feed an unrecognized reason into the decoder harness.
- Expected invariant: Raw context is preserved and handling stops with a bounded diagnostic.
- Retain: Raw reason, decoder version and unsupported-result record.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## H11: Instruction-pointer retry

- Preconditions: A memory-access exit recoverable by supplying backing.
- Action: Resolve the mapping then resume the guest instruction.
- Expected invariant: The instruction is neither skipped nor executed twice.
- Retain: RIP before/after, memory side effect count and exit history.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## H12: Event delivery while blocked

- Preconditions: A guest with a known interruptibility window.
- Action: Queue a supported interrupt while delivery is blocked.
- Expected invariant: Delivery waits under the architecture contract instead of being lost or duplicated.
- Retain: Pending-event state, block state and guest acknowledgement.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## H13: Nested capability mismatch

- Preconditions: An L1 lab guest with restricted exposed features.
- Action: Compare physical-host assumptions with L1 discovery.
- Expected invariant: Backend decisions use L1-visible features rather than host marketing specifications.
- Retain: Outer VM configuration, L1 discovery and rejected options.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## H14: Large-page split

- Preconditions: A large mapping with known data at its boundaries.
- Action: Split it into smaller mappings and alter one child permission.
- Expected invariant: Only the selected child changes and neighboring data remains stable.
- Retain: Old/new roots, boundary addresses and invalidation record.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## H15: Two-processor teardown

- Preconditions: A partition with two independently running VPs.
- Action: Cancel one while the other is handling a device exit, then shut down both.
- Expected invariant: Shared state remains valid until both owners have joined.
- Retain: Owner transitions, outstanding references and final allocation count.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.

## H16: Architecture decoder mismatch

- Preconditions: A capture tagged with ARM64 identity.
- Action: Attempt to send it to an x64-only register/translation decoder.
- Expected invariant: The decoder rejects the mismatch before interpreting fields.
- Retain: Architecture tag, selected backend and validation error.
- Result fields: observed behavior, duration, outcome and unresolved evidence.
- Failure follow-up: identify the first violated invariant before changing the implementation.
- Recovery: collect relevant logs/dumps before restoring the experiment checkpoint.
