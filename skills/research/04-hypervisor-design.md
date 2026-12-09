---
name: Hypervisor implementation plan and architecture boundaries
version: 1.0.0
checked: 2026-12-09
status: researched reference; target-specific runtime validation required
---

# Hypervisor implementation plan and architecture boundaries

## Choose the implementation level

- WHP VMM: a userspace program using Windows Hypervisor Platform APIs.
- Nested VMM: experimental virtualization software inside a prepared VM.
- Bare-metal VMM: software responsible for platform and privileged state itself.
- Kernel extension: a Windows driver with Windows kernel execution contracts.
- These choices have different deployment, debugging and ownership obligations.
- Do not infer which level a project uses from the word hypervisor alone.
- Choose the smallest executable experiment that answers the current question.
- Record which layer owns physical devices and the final translation stage.

## Minimal milestones

1. Enumerate CPU and platform capabilities.
2. Save the complete capability report with the build artifacts.
3. Select a supported backend without assuming Intel and AMD equivalence.
4. Allocate state with explicit lifetime and alignment contracts.
5. Start one virtual processor with a known tiny instruction sequence.
6. Exit deliberately and verify the captured processor state.
7. Add guest RAM with a single documented mapping.
8. Add one deterministic port or memory-mapped device.
9. Add exception/event delivery with explicit validity rules.
10. Add a second processor and shared-memory synchronization.
11. Add invalidation and mapping changes under contention.
12. Add cancellation and teardown while a processor is running.
13. Add repeated creation/destruction and resource accounting.
14. Attempt a richer guest only after these invariants are tested.

## State inventory

- General-purpose registers.
- Instruction and stack pointers.
- Flags and architectural control registers.
- Segment selectors and hidden descriptor state where applicable.
- Descriptor tables and task state.
- Debug registers and guest debug policy.
- MSRs selected by the supported architecture.
- Floating-point/SIMD/extended processor state.
- Pending exceptions and interrupts.
- Interruptibility and activity state.
- Translation roots and address-space identifiers.
- Per-processor host continuation state.
- Timing state and migration policy.
- Device state and interrupt-controller state.
- Dirty-page or write-tracking state if implemented.

## Host continuation audit

After a guest exit, ask:

- Which stack receives control?
- Which register values are already saved by hardware?
- Which values remain the software exit stub's responsibility?
- Which address space interprets the continuation stack?
- Are logging buffers valid in that execution context?
- Can the handler reenter or fault?
- Are processor-local pointers still valid after migration?
- Does an error path restore the same state as the ordinary path?
- Can shutdown race a handler that still owns per-vCPU storage?
- Is there a deterministic timeout when a guest stops making progress?

## Intel, AMD and ARM are separate backends

Intel VMX uses processor-managed VMCS fields accessed through VMX instructions.
AMD SVM uses a VMCB layout with architectural byte offsets.
ARM virtualization uses exception levels and system-register-defined state.
The numeric namespaces are not interchangeable.
The availability of an architectural feature still requires runtime discovery.
Reserved encodings must not become a guessed cross-vendor abstraction.

Sources for the architecture boundary:
[Intel SDM catalog](https://www.intel.com/content/www/us/en/developer/articles/technical/intel-sdm.html),
[AMD APM catalog](https://docs.amd.com/v/u/en-US/24593_3.44_APM_Vol2),
[Arm virtualization](https://support.arm.com/documentation/102142/0100/Stage-2-translation).
The AMD documentation endpoint was discoverable but its complete current PDF was not retrievable in this session.
Selected VMCB facts are corroborated against the explicitly pinned Linux reference listed in the offset chapter.
This is a research plan, not a claim that a custom VMM has been executed here.

## Error taxonomy

- Unsupported capability: backend selection or configuration failed.
- Invalid control state: hardware/API refused the requested entry state.
- Guest exception: guest semantics, potentially expected by a test.
- Translation fault: a memory mapping or permission prevented access.
- Emulation failure: the VMM does not implement an encountered operation.
- Device error: virtual-device state or protocol failed.
- Host exception: the VMM itself faulted.
- Transport loss: orchestration cannot currently observe the guest.
- Watchdog timeout: progress was absent for a defined interval.
- Teardown failure: a resource remained owned after shutdown.

## Capability record

For every backend keep:

- CPU vendor, family/model and microcode version when observable.
- Virtualization-extension visibility.
- Nested-virtualization provider and configuration.
- Supported translation/page-size options.
- Supported invalidation mechanisms.
- Supported address widths.
- Exposed extended processor state.
- Interrupt virtualization capabilities.
- Hypervisor interface identity and feature bits.
- Backend/API version and SDK/header version.
- Disabled or unimplemented features.
- Known errata or platform restrictions reviewed.

## Implementation review gates

- Every guest address is range-checked in its own namespace.
- Every exit path has a bounded handling policy.
- Every allocated resource has exactly one teardown owner.
- Every asynchronous operation has a cancellation and join policy.
- Every retained pointer remains valid until all users leave.
- Every unsupported instruction has a deterministic result.
- Every architectural exception preserves its required metadata.
- Every retry has a finite bound and observable reason.
- Every test record states the exact guest and backend configuration.
- Every performance claim includes the workload and measurement interval.
