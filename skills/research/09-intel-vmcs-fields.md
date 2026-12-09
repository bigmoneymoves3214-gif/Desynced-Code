---
name: Intel VMCS encoding reference and validation notes
version: 1.0.0
checked: 2026-12-09
status: researched reference; target-specific runtime validation required
---

# Intel VMCS encoding reference and validation notes

## Numeric namespace and provenance

These are Intel VMCS field encodings, not offsets into the VMCS allocation.
Use processor-supported access instructions and validate capabilities.
The VMCS allocation is processor-managed; do not cast its bytes to a guessed field struct.
The names below follow a pinned corroborating header's spelling.

Sources: [Intel SDM Volume 3D, Appendix B](https://cdrdv2-public.intel.com/843859/332831-sdm-vol-3d-dec-24.pdf),
[Linux v6.12 VMX architectural definitions](https://raw.githubusercontent.com/torvalds/linux/v6.12/arch/x86/include/asm/vmx.h).
No Linux implementation functions or comments are copied into this reference.
Numeric identifiers are reference facts; the validation notes are proposed engineering checks.
Runtime execution of these experiments has not been performed in this workspace.

## Selected fields

### GUEST_ES_SELECTOR

- Encoding: `0x0800`.
- Width class: 16-bit.
- Role: guest segment selector.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Compare the selector against the descriptor state in the same capture.
- Evidence to retain: raw field value, capability report and entry/exit status.

### GUEST_CS_SELECTOR

- Encoding: `0x0802`.
- Width class: 16-bit.
- Role: guest code selector.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Confirm the selected execution mode agrees with the code descriptor.
- Evidence to retain: raw field value, capability report and entry/exit status.

### GUEST_SS_SELECTOR

- Encoding: `0x0804`.
- Width class: 16-bit.
- Role: guest stack selector.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Check the stack state together with privilege and segment attributes.
- Evidence to retain: raw field value, capability report and entry/exit status.

### GUEST_FS_SELECTOR

- Encoding: `0x0808`.
- Width class: 16-bit.
- Role: guest FS selector.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Do not infer FS base from the selector value alone.
- Evidence to retain: raw field value, capability report and entry/exit status.

### GUEST_GS_SELECTOR

- Encoding: `0x080a`.
- Width class: 16-bit.
- Role: guest GS selector.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Record GS selector and GS base separately.
- Evidence to retain: raw field value, capability report and entry/exit status.

### GUEST_TR_SELECTOR

- Encoding: `0x080e`.
- Width class: 16-bit.
- Role: guest task selector.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Validate the task-state descriptor type before entry.
- Evidence to retain: raw field value, capability report and entry/exit status.

### HOST_CS_SELECTOR

- Encoding: `0x0c02`.
- Width class: 16-bit.
- Role: host continuation code selector.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Confirm the exit continuation uses the intended host code context.
- Evidence to retain: raw field value, capability report and entry/exit status.

### HOST_TR_SELECTOR

- Encoding: `0x0c0c`.
- Width class: 16-bit.
- Role: host task selector.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Check the descriptor backing remains alive for the entire run.
- Evidence to retain: raw field value, capability report and entry/exit status.

### IO_BITMAP_A

- Encoding: `0x2000`.
- Width class: 64-bit.
- Role: I/O interception bitmap address.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Exercise an intercepted low port and a neighboring unselected port.
- Evidence to retain: raw field value, capability report and entry/exit status.

### IO_BITMAP_B

- Encoding: `0x2002`.
- Width class: 64-bit.
- Role: second I/O bitmap address.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Test the boundary between bitmap coverage ranges.
- Evidence to retain: raw field value, capability report and entry/exit status.

### MSR_BITMAP

- Encoding: `0x2004`.
- Width class: 64-bit.
- Role: MSR interception bitmap address.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Test read and write interception independently for a supported MSR.
- Evidence to retain: raw field value, capability report and entry/exit status.

### VM_EXIT_MSR_STORE_ADDR

- Encoding: `0x2006`.
- Width class: 64-bit.
- Role: exit store-list address.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Check list count, allocation length and permitted entries together.
- Evidence to retain: raw field value, capability report and entry/exit status.

### VM_EXIT_MSR_LOAD_ADDR

- Encoding: `0x2008`.
- Width class: 64-bit.
- Role: exit load-list address.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Validate host restoration using a known non-destructive test state.
- Evidence to retain: raw field value, capability report and entry/exit status.

### VM_ENTRY_MSR_LOAD_ADDR

- Encoding: `0x200a`.
- Width class: 64-bit.
- Role: entry load-list address.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Inject a deliberately rejected configuration only in a disposable test.
- Evidence to retain: raw field value, capability report and entry/exit status.

### TSC_OFFSET

- Encoding: `0x2010`.
- Width class: 64-bit.
- Role: guest time offset control.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Compare a measured delta before and after a controlled offset change.
- Evidence to retain: raw field value, capability report and entry/exit status.

### EPT_POINTER

- Encoding: `0x201a`.
- Width class: 64-bit.
- Role: EPT translation configuration.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Validate root alignment and supported configuration before enabling it.
- Evidence to retain: raw field value, capability report and entry/exit status.

### GUEST_PHYSICAL_ADDRESS

- Encoding: `0x2400`.
- Width class: 64-bit.
- Role: exit-reported guest physical address.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Use it only for an exit reason that defines this field.
- Evidence to retain: raw field value, capability report and entry/exit status.

### VMCS_LINK_POINTER

- Encoding: `0x2800`.
- Width class: 64-bit.
- Role: VMCS link field.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Initialize it according to the selected VMCS-shadowing configuration.
- Evidence to retain: raw field value, capability report and entry/exit status.

### GUEST_IA32_PAT

- Encoding: `0x2804`.
- Width class: 64-bit.
- Role: guest PAT state.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Keep the PAT policy consistent with guest memory-type emulation.
- Evidence to retain: raw field value, capability report and entry/exit status.

### GUEST_IA32_EFER

- Encoding: `0x2806`.
- Width class: 64-bit.
- Role: guest EFER state.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Check consistency with paging mode and entry controls.
- Evidence to retain: raw field value, capability report and entry/exit status.

### HOST_IA32_PAT

- Encoding: `0x2c00`.
- Width class: 64-bit.
- Role: host PAT state.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Verify that the exit path restores the expected host memory policy.
- Evidence to retain: raw field value, capability report and entry/exit status.

### HOST_IA32_EFER

- Encoding: `0x2c02`.
- Width class: 64-bit.
- Role: host EFER state.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Compare the intended continuation mode with saved host state.
- Evidence to retain: raw field value, capability report and entry/exit status.

### PIN_BASED_VM_EXEC_CONTROL

- Encoding: `0x4000`.
- Width class: 32-bit.
- Role: pin-based controls.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Derive supported control combinations from capability information.
- Evidence to retain: raw field value, capability report and entry/exit status.

### CPU_BASED_VM_EXEC_CONTROL

- Encoding: `0x4002`.
- Width class: 32-bit.
- Role: primary processor controls.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Enable only controls supported by the actual nested or physical CPU.
- Evidence to retain: raw field value, capability report and entry/exit status.

### EXCEPTION_BITMAP

- Encoding: `0x4004`.
- Width class: 32-bit.
- Role: exception interception selection.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Generate one expected exception and verify whether it exits or is delivered.
- Evidence to retain: raw field value, capability report and entry/exit status.

### PAGE_FAULT_ERROR_CODE_MASK

- Encoding: `0x4006`.
- Width class: 32-bit.
- Role: page-fault filter mask.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Test both matching and nonmatching error-code patterns.
- Evidence to retain: raw field value, capability report and entry/exit status.

### PAGE_FAULT_ERROR_CODE_MATCH

- Encoding: `0x4008`.
- Width class: 32-bit.
- Role: page-fault filter comparison.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Record the mask and comparison together in the test manifest.
- Evidence to retain: raw field value, capability report and entry/exit status.

### CR3_TARGET_COUNT

- Encoding: `0x400a`.
- Width class: 32-bit.
- Role: CR3 target configuration count.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Check the count against configured slots before entry.
- Evidence to retain: raw field value, capability report and entry/exit status.

### VM_EXIT_CONTROLS

- Encoding: `0x400c`.
- Width class: 32-bit.
- Role: exit controls.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Audit each selected host-state restoration dependency.
- Evidence to retain: raw field value, capability report and entry/exit status.

### VM_EXIT_MSR_STORE_COUNT

- Encoding: `0x400e`.
- Width class: 32-bit.
- Role: exit store-list entry count.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Reject a count whose byte size exceeds the allocated list.
- Evidence to retain: raw field value, capability report and entry/exit status.

### VM_EXIT_MSR_LOAD_COUNT

- Encoding: `0x4010`.
- Width class: 32-bit.
- Role: exit load-list entry count.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Test zero entries and the maximum supported application bound.
- Evidence to retain: raw field value, capability report and entry/exit status.

### VM_ENTRY_CONTROLS

- Encoding: `0x4012`.
- Width class: 32-bit.
- Role: entry controls.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Check guest mode, MSR loading and interrupt injection coherently.
- Evidence to retain: raw field value, capability report and entry/exit status.

### VM_ENTRY_MSR_LOAD_COUNT

- Encoding: `0x4014`.
- Width class: 32-bit.
- Role: entry load-list entry count.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Do not reuse a host list count for a different guest allocation.
- Evidence to retain: raw field value, capability report and entry/exit status.

### VM_ENTRY_INTR_INFO_FIELD

- Encoding: `0x4016`.
- Width class: 32-bit.
- Role: event injection descriptor.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Validate event type, vector and validity before injection.
- Evidence to retain: raw field value, capability report and entry/exit status.

### VM_ENTRY_EXCEPTION_ERROR_CODE

- Encoding: `0x4018`.
- Width class: 32-bit.
- Role: injected exception error code.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Supply an error code only when the selected event requires it.
- Evidence to retain: raw field value, capability report and entry/exit status.

### VM_ENTRY_INSTRUCTION_LEN

- Encoding: `0x401a`.
- Width class: 32-bit.
- Role: injected software-event instruction length.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Keep software-event metadata distinct from ordinary exit instruction length.
- Evidence to retain: raw field value, capability report and entry/exit status.

### SECONDARY_VM_EXEC_CONTROL

- Encoding: `0x401e`.
- Width class: 32-bit.
- Role: secondary processor controls.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Check the enabling primary control and all dependent capabilities.
- Evidence to retain: raw field value, capability report and entry/exit status.

### VM_INSTRUCTION_ERROR

- Encoding: `0x4400`.
- Width class: 32-bit.
- Role: instruction-failure diagnostic.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Read it only when the VMX instruction failure category makes it meaningful.
- Evidence to retain: raw field value, capability report and entry/exit status.

### VM_EXIT_REASON

- Encoding: `0x4402`.
- Width class: 32-bit.
- Role: exit reason.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Preserve the raw value before decoding flags and basic reason.
- Evidence to retain: raw field value, capability report and entry/exit status.

### VM_EXIT_INTR_INFO

- Encoding: `0x4404`.
- Width class: 32-bit.
- Role: exit interruption metadata.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Check validity before interpreting the vector or event type.
- Evidence to retain: raw field value, capability report and entry/exit status.

### VM_EXIT_INTR_ERROR_CODE

- Encoding: `0x4406`.
- Width class: 32-bit.
- Role: exit exception error code.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Interpret it only when the interruption metadata reports an error code.
- Evidence to retain: raw field value, capability report and entry/exit status.

### IDT_VECTORING_INFO_FIELD

- Encoding: `0x4408`.
- Width class: 32-bit.
- Role: event delivery-in-progress metadata.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Keep a partially delivered event distinct from a newly injected event.
- Evidence to retain: raw field value, capability report and entry/exit status.

### IDT_VECTORING_ERROR_CODE

- Encoding: `0x440a`.
- Width class: 32-bit.
- Role: vectoring error code.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Correlate it with valid vectoring metadata in the same exit.
- Evidence to retain: raw field value, capability report and entry/exit status.

### VM_EXIT_INSTRUCTION_LEN

- Encoding: `0x440c`.
- Width class: 32-bit.
- Role: exit instruction length.
- Address kind: field identifier, never a RAM byte offset.
- Validation experiment: Advance guest execution only after successful emulation, never blindly.
- Evidence to retain: raw field value, capability report and entry/exit status.

## Failure triage

- Separate instruction failure from VM-entry failure and ordinary guest exits.
- Preserve the original flags/status before running logging code.
- Do not report an instruction-error field for a failure that does not define it.
- Check all required host-state fields before testing richer guest behavior.
- Validate control dependencies as one configuration, not one bit at a time.
- Store the exact CPU or nested-backend capability report beside the failure.
- Unsupported fields should produce a bounded diagnostic rather than guessed values.
