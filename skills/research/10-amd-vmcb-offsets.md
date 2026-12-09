---
name: AMD legacy VMCB byte offsets and validation notes
version: 1.0.0
checked: 2026-12-09
status: researched reference; target-specific runtime validation required
---

# AMD legacy VMCB byte offsets and validation notes

## Offset base and limitations

The offsets below are bytes from the beginning of a conventional legacy SVM VMCB.
The save area begins at VMCB + 0x400.
Entries named save.* below are already absolute VMCB-relative offsets.
Do not add 0x400 a second time.
Widths are storage widths; combined event/exit fields include their adjacent high/error storage.
The intercept region shown covers the six words in the pinned reference, not every future extension.

[Linux v6.12 SVM definitions](https://raw.githubusercontent.com/torvalds/linux/v6.12/arch/x86/include/asm/svm.h)
corroborate the packed layout used for these selected reference facts.
[AMD APM Volume 2](https://docs.amd.com/v/u/en-US/24593_3.44_APM_Vol2)
is the architecture authority to consult for feature-dependent semantics.
The current complete AMD PDF was not fetched successfully; no claim of current-revision completeness is made.
SEV-ES/SNP VMSA layouts and protection semantics are separate; do not apply this legacy table blindly.
These notes are proposed validation work, not recorded hardware test results.

### intercepts

- Byte offset from VMCB base: `0x000`.
- Storage size: 24 bytes.
- Role: interception words.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Test one selected intercept at a time; retain the exit code and guest instruction.
- Record: raw bytes, SVM capability report and exit context.

### pause_filter_thresh

- Byte offset from VMCB base: `0x03c`.
- Storage size: 2 bytes.
- Role: pause-filter threshold.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Enable only with capability support; compare pause-heavy and ordinary loops.
- Record: raw bytes, SVM capability report and exit context.

### pause_filter_count

- Byte offset from VMCB base: `0x03e`.
- Storage size: 2 bytes.
- Role: pause-filter count.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Keep the count separate from the threshold when reporting configuration.
- Record: raw bytes, SVM capability report and exit context.

### iopm_base_pa

- Byte offset from VMCB base: `0x040`.
- Storage size: 8 bytes.
- Role: I/O permission map address.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Validate backing lifetime and test both selected and neighboring ports.
- Record: raw bytes, SVM capability report and exit context.

### msrpm_base_pa

- Byte offset from VMCB base: `0x048`.
- Storage size: 8 bytes.
- Role: MSR permission map address.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Exercise read and write behavior separately for an implemented MSR.
- Record: raw bytes, SVM capability report and exit context.

### tsc_offset

- Byte offset from VMCB base: `0x050`.
- Storage size: 8 bytes.
- Role: time offset.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Check monotonic behavior across a controlled exit and reentry.
- Record: raw bytes, SVM capability report and exit context.

### asid

- Byte offset from VMCB base: `0x058`.
- Storage size: 4 bytes.
- Role: address-space identifier.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Check identifier allocation and the flush policy when reusing it.
- Record: raw bytes, SVM capability report and exit context.

### tlb_ctl

- Byte offset from VMCB base: `0x05c`.
- Storage size: 1 bytes.
- Role: translation invalidation request.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Verify a remapped page after the requested invalidation completes.
- Record: raw bytes, SVM capability report and exit context.

### int_ctl

- Byte offset from VMCB base: `0x060`.
- Storage size: 4 bytes.
- Role: virtual interrupt controls.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Record raw controls beside the pending-event state.
- Record: raw bytes, SVM capability report and exit context.

### int_vector

- Byte offset from VMCB base: `0x064`.
- Storage size: 4 bytes.
- Role: virtual interrupt vector.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Test a known guest handler and preserve its delivery acknowledgement.
- Record: raw bytes, SVM capability report and exit context.

### int_state

- Byte offset from VMCB base: `0x068`.
- Storage size: 4 bytes.
- Role: interruptibility state.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Distinguish a blocked interrupt from a dropped interrupt.
- Record: raw bytes, SVM capability report and exit context.

### exit_code

- Byte offset from VMCB base: `0x070`.
- Storage size: 8 bytes.
- Role: combined exit-code storage.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Retain the raw value before mapping it to a named reason.
- Record: raw bytes, SVM capability report and exit context.

### exit_info_1

- Byte offset from VMCB base: `0x078`.
- Storage size: 8 bytes.
- Role: exit-specific information.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Decode only under the matching exit-code contract.
- Record: raw bytes, SVM capability report and exit context.

### exit_info_2

- Byte offset from VMCB base: `0x080`.
- Storage size: 8 bytes.
- Role: additional exit-specific information.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Keep it paired with exit_info_1 and the original guest instruction.
- Record: raw bytes, SVM capability report and exit context.

### exit_int_info

- Byte offset from VMCB base: `0x088`.
- Storage size: 8 bytes.
- Role: exit interruption metadata and error storage.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Check the validity/type fields before decoding an event.
- Record: raw bytes, SVM capability report and exit context.

### nested_ctl

- Byte offset from VMCB base: `0x090`.
- Storage size: 8 bytes.
- Role: nested paging controls.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Validate NPT support and the nested page-table root together.
- Record: raw bytes, SVM capability report and exit context.

### event_inj

- Byte offset from VMCB base: `0x0a8`.
- Storage size: 8 bytes.
- Role: event descriptor and error storage.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Test valid exception delivery and reject an inconsistent event description.
- Record: raw bytes, SVM capability report and exit context.

### nested_cr3

- Byte offset from VMCB base: `0x0b0`.
- Storage size: 8 bytes.
- Role: nested translation root.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Keep this address separate from the guest operating system CR3.
- Record: raw bytes, SVM capability report and exit context.

### clean

- Byte offset from VMCB base: `0x0c0`.
- Storage size: 4 bytes.
- Role: VMCB clean-state hints.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: When changing a state category, review its required clean-bit update.
- Record: raw bytes, SVM capability report and exit context.

### next_rip

- Byte offset from VMCB base: `0x0c8`.
- Storage size: 8 bytes.
- Role: next-instruction address reporting.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Use only when the exit and capability define a meaningful value.
- Record: raw bytes, SVM capability report and exit context.

### insn_len

- Byte offset from VMCB base: `0x0d0`.
- Storage size: 1 bytes.
- Role: instruction-byte count.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Check the reported count before consuming the captured byte array.
- Record: raw bytes, SVM capability report and exit context.

### insn_bytes

- Byte offset from VMCB base: `0x0d1`.
- Storage size: 15 bytes.
- Role: captured instruction bytes.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Use a bounded decoder and retain the original count.
- Record: raw bytes, SVM capability report and exit context.

### save.es

- Byte offset from VMCB base: `0x400`.
- Storage size: 16 bytes.
- Role: saved ES segment descriptor state.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Decode selector, attributes, limit and base as distinct fields.
- Record: raw bytes, SVM capability report and exit context.

### save.cs

- Byte offset from VMCB base: `0x410`.
- Storage size: 16 bytes.
- Role: saved CS segment descriptor state.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Check the guest execution mode against code-segment attributes.
- Record: raw bytes, SVM capability report and exit context.

### save.ss

- Byte offset from VMCB base: `0x420`.
- Storage size: 16 bytes.
- Role: saved SS segment descriptor state.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Test guest stack accesses under the intended privilege context.
- Record: raw bytes, SVM capability report and exit context.

### save.fs

- Byte offset from VMCB base: `0x440`.
- Storage size: 16 bytes.
- Role: saved FS segment descriptor state.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Keep the base distinct from the visible selector.
- Record: raw bytes, SVM capability report and exit context.

### save.gs

- Byte offset from VMCB base: `0x450`.
- Storage size: 16 bytes.
- Role: saved GS segment descriptor state.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Verify per-thread guest state after a context transition.
- Record: raw bytes, SVM capability report and exit context.

### save.gdtr

- Byte offset from VMCB base: `0x460`.
- Storage size: 16 bytes.
- Role: saved global descriptor table state.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Validate the guest table range before guest execution uses it.
- Record: raw bytes, SVM capability report and exit context.

### save.idtr

- Byte offset from VMCB base: `0x480`.
- Storage size: 16 bytes.
- Role: saved interrupt descriptor table state.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Deliver a known exception and verify the intended handler runs.
- Record: raw bytes, SVM capability report and exit context.

### save.tr

- Byte offset from VMCB base: `0x490`.
- Storage size: 16 bytes.
- Role: saved task register state.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Validate the task-state segment backing and descriptor metadata.
- Record: raw bytes, SVM capability report and exit context.

### save.cpl

- Byte offset from VMCB base: `0x4cb`.
- Storage size: 1 bytes.
- Role: guest current privilege level.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Check consistency with the selected guest segment state.
- Record: raw bytes, SVM capability report and exit context.

### save.efer

- Byte offset from VMCB base: `0x4d0`.
- Storage size: 8 bytes.
- Role: guest extended feature state.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Check paging-mode prerequisites and unsupported bits.
- Record: raw bytes, SVM capability report and exit context.

### save.cr4

- Byte offset from VMCB base: `0x548`.
- Storage size: 8 bytes.
- Role: guest control register four.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Keep supported features and guest-enabled features separate.
- Record: raw bytes, SVM capability report and exit context.

### save.cr3

- Byte offset from VMCB base: `0x550`.
- Storage size: 8 bytes.
- Role: guest translation root.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Do not substitute nested_cr3; they describe different stages.
- Record: raw bytes, SVM capability report and exit context.

### save.cr0

- Byte offset from VMCB base: `0x558`.
- Storage size: 8 bytes.
- Role: guest control register zero.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Verify the intended protected/paging state before entry.
- Record: raw bytes, SVM capability report and exit context.

### save.dr7

- Byte offset from VMCB base: `0x560`.
- Storage size: 8 bytes.
- Role: guest debug controls.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Test guest debug state separately from host debugger settings.
- Record: raw bytes, SVM capability report and exit context.

### save.rflags

- Byte offset from VMCB base: `0x570`.
- Storage size: 8 bytes.
- Role: guest flags.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Check reserved/fixed behavior using the matching architecture contract.
- Record: raw bytes, SVM capability report and exit context.

### save.rip

- Byte offset from VMCB base: `0x578`.
- Storage size: 8 bytes.
- Role: guest instruction pointer.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Confirm it addresses mapped executable guest memory.
- Record: raw bytes, SVM capability report and exit context.

### save.rsp

- Byte offset from VMCB base: `0x5d8`.
- Storage size: 8 bytes.
- Role: guest stack pointer.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Confirm stack bounds and guest translation context.
- Record: raw bytes, SVM capability report and exit context.

### save.rax

- Byte offset from VMCB base: `0x5f8`.
- Storage size: 8 bytes.
- Role: saved guest accumulator.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Test a known register signature across an exit/reentry cycle.
- Record: raw bytes, SVM capability report and exit context.

### save.lstar

- Byte offset from VMCB base: `0x608`.
- Storage size: 8 bytes.
- Role: guest long-mode syscall target.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Keep it within the guest state policy rather than copying host addresses.
- Record: raw bytes, SVM capability report and exit context.

### save.cr2

- Byte offset from VMCB base: `0x640`.
- Storage size: 8 bytes.
- Role: guest fault-address state.
- Profile: legacy SVM reference, with feature-specific interpretation required.
- Validation experiment: Correlate it with the actual guest fault being injected or observed.
- Record: raw bytes, SVM capability report and exit context.

## Layout implementation checks

- Use explicit fixed-width fields in any local diagnostic decoder.
- Add compile-time size and offsetof checks against the intended profile.
- Keep reserved bytes visible so accidental packing changes are caught.
- Do not serialize native compiler padding as a stable diagnostic format.
- Bounds-check every read from an external VMCB capture.
- Preserve raw bytes when a newer feature is not understood.
- Do not use an Intel field encoding as an AMD byte displacement.
- Separate ordinary legacy state from encrypted/protected guest state.
