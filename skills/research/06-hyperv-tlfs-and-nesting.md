---
name: Hyper-V TLFS, synthetic interfaces and nesting
version: 1.0.0
checked: 2026-12-09
status: researched reference; target-specific runtime validation required
---

# Hyper-V TLFS, synthetic interfaces and nesting

## Guest-visible contracts

TLFS specifies the interface exposed by a hypervisor to its guest software.
CPUID-based discovery, synthetic registers and hypercalls belong to this interface.
They do not reveal the layout of private host partition objects.
An interface identity should be checked before using interface-specific definitions.
Feature bits should gate optional behavior instead of an OS-version string.

[TLFS overview](https://learn.microsoft.com/en-us/virtualization/hyper-v-on-windows/reference/tlfs),
[feature discovery](https://learn.microsoft.com/en-us/virtualization/hyper-v-on-windows/tlfs/feature-discovery),
and [hypercall interface](https://learn.microsoft.com/en-us/virtualization/hyper-v-on-windows/tlfs/hypercall-interface)
are the primary contracts for this chapter.

## Discovery notebook

- Capture the ordinary CPU feature leaves.
- Capture the hypervisor-present indication where the architecture supplies one.
- Capture the supported hypervisor CPUID range.
- Record the vendor string separately from the interface identifier.
- Record interface-specific capabilities in raw and decoded form.
- Preserve unrecognized bits instead of assigning guessed names.
- Keep discovery and feature activation as separate operations.
- Repeat discovery in a nested guest; visibility can differ by layer.
- Record which hypervisor owns the immediate guest interface.
- Do not assume that a familiar vendor string permits every hypercall.

## Hypercall review worksheet

- Call code and documented interface revision.
- Required privilege or partition capability.
- Input buffer layout and alignment.
- Output buffer layout and alignment.
- Address namespace used by buffer references.
- Fixed-size versus repeated/ranged operation.
- Return status and partial-progress representation.
- Whether retry can repeat effects already completed.
- Whether cancellation is available at the interface level.
- Whether the operation can block, exit or fault.
- Which memory must remain valid during the operation.
- What evidence distinguishes unsupported from malformed input.

## Buffer validation strategy

1. Define the exact supported request shape.
2. Validate the entire fixed header before reading payload fields.
3. Check count-times-element-size multiplication.
4. Check offset-plus-length arithmetic.
5. Reject overlaps that the contract forbids.
6. Zero reserved fields when constructing a request.
7. Keep host pointers out of guest-visible buffers.
8. Bound repeated operation counts.
9. Preserve partial completion when reporting failure.
10. Do not retry blindly after an ambiguous transport loss.

## Nested virtualization terminology

L0 is the outer hypervisor running on physical hardware.
An experimental nested hypervisor is L1 relative to the guest it creates.
Its nested guest is L2.
Keep these names explicit in logs and memory-translation diagrams.
The outer host controls whether virtualization extensions are exposed to L1.
The exposed feature subset can differ from the physical CPU's full feature set.
[Hyper-V nesting](https://learn.microsoft.com/en-us/virtualization/hyper-v-on-windows/tlfs/nested-virtualization)
and [host requirements](https://learn.microsoft.com/en-us/windows-server/virtualization/hyper-v/nested-virtualization)
describe the supported environment.

## Desynced nested lab configuration

- Select a prepared Windows guest with no assigned physical/GPU devices.
- Enable Expose nested virtualization when creating that VM.
- Keep the outer VM's checkpoint before installing experimental components.
- Record the outer VM ID in each experiment.
- Record L1 capability discovery before starting an L2 guest.
- Keep L2 disk images under a clearly identified guest directory.
- Use the outer console to distinguish an L1 crash from an L2 crash.
- Preserve the outer guest's crash dump if L1 fails.
- Preserve L2 serial/debug output if only L2 fails.
- Restore the outer checkpoint only after those artifacts are collected.

## VTL and trust boundaries

Virtual Trust Levels are an additional Hyper-V/VSM concept.
They are not synonyms for x86 privilege rings or the L0/L1/L2 nesting hierarchy.
Access restrictions can differ across VTLs even inside one partition.
[VSM documentation](https://learn.microsoft.com/en-us/virtualization/hyper-v-on-windows/tlfs/vsm)
describes this interface boundary.
Do not interpret an inaccessible VTL-owned range as a broken ordinary pointer.
Record whether a failed access was expected under the configured trust policy.
Do not claim a private VTL layout from an unrelated ntoskrnl field offset.

## Failure separation

- Hyper-V module unavailable: host setup dependency.
- VM missing: configuration/inventory failure.
- Guest account rejected: authentication/authorization failure.
- PowerShell Direct unavailable: guest readiness or integration dependency.
- Nested capability absent: backend/platform constraint.
- L2 entry rejected: nested VMM configuration failure.
- L2 guest exception: investigate L2 context.
- L1 bugcheck: investigate the outer Windows guest dump.
- Host crash: collect host evidence separately; do not relabel it a guest failure.
- Transport timeout: outcome remains inconclusive until independent evidence exists.
