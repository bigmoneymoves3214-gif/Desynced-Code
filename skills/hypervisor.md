---
name: Hypervisor architecture and implementation
version: 1.0.0
tags: VMX, VMCS, SVM, VMCB, EPT, NPT, Hyper-V, TLFS, WHP, ARM64, nested virtualization
---

Use this skill to research, implement or debug virtualization software.
Begin by identifying the intended layer: WHP userspace VMM, nested VMM, Windows driver or bare-metal implementation.
Capture the target CPU/backend capabilities before choosing control fields or instructions.
Use the research chapters as scoped references; retrieve the relevant chapter rather than inserting the entire pack into every model request.

## Required distinctions

- VMCS numbers are field encodings, not byte offsets into the VMCS allocation.
- Legacy VMCB offsets are byte displacements with a named architectural profile.
- Windows private structure offsets require an exact image/symbol identity.
- TLFS synthetic interfaces do not expose private Hyper-V host object layouts.
- Guest VA, guest PA, host PA and host process VA are distinct namespaces.
- L0/L1/L2 nesting, privilege rings and VTLs describe different hierarchies.
- A supported instruction declaration does not prove runtime feature availability.
- A successful hypervisor API call does not prove the guest workload succeeded.

## Research route

1. [Implementation milestones](research/04-hypervisor-design.md).
2. [Translation and invalidation](research/05-ept-npt-and-invalidation.md).
3. [Hyper-V interfaces and nesting](research/06-hyperv-tlfs-and-nesting.md).
4. [WHP lifecycle](research/07-windows-hypervisor-platform.md).
5. [ARM64 portability](research/08-arm64-and-portability.md).
6. [Intel field encodings](research/09-intel-vmcs-fields.md).
7. [AMD byte offsets](research/10-amd-vmcb-offsets.md).
8. [API contracts](research/11-low-level-api-cards.md).
9. [Discriminating experiments](research/13-test-matrix.md).

## Implementation discipline

Keep each architecture backend's state and invalidation rules explicit.
Start with one VP and a tiny deterministic guest image before adding an OS boot path.
Define ownership for every VM, VP, mapping, backing allocation and asynchronous worker.
Separate instruction failure, entry failure, guest exception, emulation failure and orchestration transport loss.
Preserve raw exit context before decoding it.
Bound retries and record partial progress.
Test cancellation and partial-construction rollback as deliberately as ordinary execution.
Do not reclaim mapping storage until all processors and emulators have released it.
Use a prepared nested guest for experimental driver/VMM execution.
Collect guest evidence before restoring a checkpoint.

## Required result

State the backend, architecture, capabilities, image/build identity and exact experiment.
Label numeric values as documented, reference-only, target-verified, hypothesis or unknown.
Link the source and record what was actually executed.
Do not fill missing private Hyper-V offsets with invented constants.
