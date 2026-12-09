---
name: ARM64 virtualization and cross-architecture research
version: 1.0.0
checked: 2026-12-09
status: researched reference; target-specific runtime validation required
---

# ARM64 virtualization and cross-architecture research

## Architecture identity

A Windows release name does not identify its processor architecture.
An x64 EPROCESS profile cannot be applied to ARM64 by changing pointer width alone.
A VMCS encoding has no direct ARM system-register equivalent.
A VMCB byte layout is not an ARM virtualization context layout.
Start with architecture-specific symbols, headers and execution rules.

## Two-stage translation vocabulary

Stage 1 translates a guest virtual address into an intermediate physical address.
Stage 2 applies the hypervisor-controlled translation toward physical storage.
VTTBR_EL2 and VTCR_EL2 participate in configuring stage-2 translation.
Supported granules, address sizes and optional features must be discovered.
VMID width depends on supported architecture features and configuration.

[Arm stage-2 guide](https://support.arm.com/documentation/102142/0100/Stage-2-translation)
and [VTTBR_EL2 register reference](https://support.arm.com/documentation/ddi0601/2026-09/AArch64-Registers/VTTBR-EL2--Virtualization-Translation-Table-Base-Register)
are the architecture references for those facts.
Do not flatten all current and future register variants into one hardcoded mask.

## Portability worksheet

- Target architecture and execution state.
- Compiler target and ABI.
- Endianness assumptions in on-disk and wire formats.
- Pointer size and alignment.
- Page granules supported by the selected translation regime.
- Virtual and physical address widths.
- Register variants enabled by discovered features.
- Exception-level context of the code.
- Guest-versus-host address namespace.
- Cache maintenance and memory ordering requirements.
- Interrupt-controller interface.
- Debugger support and symbol availability.

## What to port as an abstraction

- Checked guest address ranges.
- Backing allocation ownership.
- Per-vCPU lifecycle states.
- An exit-event envelope with architecture-specific payload.
- An experiment/evidence manifest.
- Bounded retries and cancellation.
- A capability set that can express unsupported behavior.
- A test harness with backend-specific expectations.

## What to keep backend-specific

- Register identifiers and their bitfields.
- Translation-table entry decoding.
- Entry/exit control initialization.
- Exception syndrome decoding.
- Interrupt injection rules.
- State save/restore implementation.
- Cache maintenance primitives.
- Translation invalidation operations.
- Processor feature discovery.
- Errata workarounds.

## Windows on ARM research intake

1. Capture the actual Windows architecture from the guest.
2. Acquire matching ntoskrnl symbols for that image.
3. Inspect the desired types instead of importing x64 offsets.
4. Capture the SDK/WDK versions used by the test binary.
5. Check each API's architecture availability.
6. Query runtime capability even when the declaration compiles.
7. Keep unsupported results distinct from test failures.
8. Store the ARM result beside the x64 result with separate identities.

## Test cases that reveal accidental x64 assumptions

- A serialized pointer accidentally truncated to 32 bits.
- A structure containing a native-size field in a supposed stable wire format.
- An instruction decoder invoked on the wrong architecture.
- A page walker hardcoded to a 4 KiB granule.
- A fault handler expecting x86 exception numbering.
- A register table using Intel encodings as array offsets.
- A context serializer omitting architecture-specific state.
- A dump reader assuming identical Windows private type layouts.
- A test harness treating compilation as proof of backend availability.
- A log that prints addresses without an architecture/namespace label.

## Scope of this implementation

Desynced's current VM provider is Windows Hyper-V with PowerShell Direct.
This macOS build does not create or run a Windows Hyper-V guest locally.
ARM research material does not imply an implemented ARM custom hypervisor backend.
Guest driver binaries must match the Windows guest's supported architecture.
The research pack intentionally leaves unknown private ARM Windows offsets unresolved.
