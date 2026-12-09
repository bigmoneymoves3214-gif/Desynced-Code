---
name: Windows symbols, ntoskrnl offsets and evidence
version: 1.0.0
checked: 2026-12-09
status: researched reference; target-specific runtime validation required
---

# Windows symbols, ntoskrnl offsets and evidence

## What an offset record means

- A structure offset is measured from the beginning of an object of a named type.
- A function RVA is measured from the loaded image base after image mapping.
- A file offset identifies bytes in the disk image, before section mapping.
- A physical address belongs to a particular physical-address namespace.
- A VMCS encoding names a processor-managed field; it is not a memory displacement.
- A VMCB offset identifies a byte location in an architectural control block.
- A register bit number identifies a position in a register, not a byte in RAM.
- Record the address kind before performing arithmetic.
- Preserve the original address text and debugger expression in evidence.
- Do not silently convert an RVA to a file position by subtracting ImageBase.
- Resolve the containing PE section and its virtual/raw ranges first.
- Never combine offsets from different machines merely because both say Windows 11.

## Identity worksheet

Record these fields before extracting a private layout:

- Guest VM identifier and checkpoint name.
- Windows product, edition and installation type.
- Architecture: x86, x64 or ARM64.
- Build number and servicing revision/UBR.
- ntoskrnl image version, size and SHA-256.
- Loaded module base and image range.
- PDB filename, GUID and age when available.
- Symbol acquisition path and exact debugger version.
- Dump type and capture time.
- Whether the address came from live memory or a saved dump.
- Whether the process address space was selected explicitly.
- The source command used to derive the field value.
- The confidence label and unresolved dependencies.

## Debugger acquisition

Use the debugger's symbol machinery instead of guessing a download URL.
Microsoft documents symbol matching and type display here:
[Symbols](https://learn.microsoft.com/en-us/windows-hardware/drivers/debugger/symbols),
[dt](https://learn.microsoft.com/en-us/windows-hardware/drivers/debuggercmds/dt--display-type-),
[lm](https://learn.microsoft.com/en-us/windows-hardware/drivers/debuggercmds/lm--list-loaded-modules-).

```text
.symfix C:\Symbols
.reload /f nt
vertarget
lmvm nt
dt nt!_EPROCESS
dt nt!_KPROCESS
dt nt!_KTHREAD
dt nt!_DRIVER_OBJECT
dt nt!_IRP
```

- Save the command transcript with the experiment artifacts.
- Inspect the reported symbol state before trusting a decoded type.
- Missing type data is an unresolved dependency, not a zero-length structure.
- Export symbols alone do not supply every private type.
- A type present in one public PDB may be absent in another.
- A successfully resolved symbol does not validate a stale object pointer.
- A stale object pointer can decode plausibly after allocator reuse.
- Confirm object identity through independent surrounding evidence.

## Promotion rules

Treat each candidate layout as a hypothesis until all applicable checks pass:

1. The image identity matches the captured target.
2. The symbol identity matches that image.
3. The type exists in that symbol set.
4. The requested field exists and has an interpretable type.
5. The field displacement fits inside the containing type.
6. Nested field arithmetic accounts for each containing object.
7. Pointer width matches the target architecture.
8. Bitfields are recorded with bit position and width.
9. Unions are decoded using the active state, not their first member.
10. Object lifetime and synchronization are sufficient for the observation.
11. A second observation supports the same interpretation.
12. The record states any missing evidence rather than filling it in.

## Windows 10 and 11 profiles

See [release reference values](../references/windows-offsets.md).
Those tables compare published x64 layouts for Windows 10 22H2 and Windows 11 24H2.
They are release profiles, not proof of the target's patched layout.
The existing EPROCESS example places UniqueProcessId at 0x440 versus 0x1d0.
The difference illustrates why an OS product label is an insufficient lookup key.
The example KPROCESS DirectoryTableBase field is 0x28 in both listed profiles.
Matching that field does not validate the remainder of either structure.
Do not extrapolate either x64 profile to ARM64 or WOW64 structures.

## Function and global offsets

- Obtain a function address from the matching module's symbols or disassembly.
- Record the runtime module base separately.
- Compute RVA only after checking that the address lies inside that module.
- Preserve whether the symbol names a thunk, forwarder, import slot or implementation.
- Compare disassembly across revisions before claiming semantic equivalence.
- A function retaining its name can change calling behavior or internal layout.
- Avoid treating a pattern scan hit as a verified symbol match.
- Record all pattern candidates and the rejection criteria.
- Stop when candidates remain ambiguous.
- No universal ntoskrnl function-RVA database is bundled here.

## Hyper-V private data

TLFS describes guest-visible interfaces; it is not a catalog of private hypervisor structures.
Do not invent offsets for hvix64.exe or hvax64.exe internal partition objects.
Private-image identity and matching symbols/disassembly are required for such work.
A private offset record must name the image, build, field and validation method.
Keep undocumented observations in a separate target-specific profile.
Never label a CPUID leaf, synthetic MSR or VMCS encoding as a Hyper-V object offset.

## Offset review questions

- What is the exact base object?
- Is the address virtual, physical, relative or encoded?
- Which architecture and build establish its interpretation?
- What prevents the object from disappearing during inspection?
- What selects the active union member?
- How is a tagged or encoded pointer decoded?
- What evidence would falsify this interpretation?
- What happens if the field moves in the next servicing update?
- Does a documented API provide the needed information instead?
- Is the result a read-only debugger observation or a production driver dependency?

## Confidence vocabulary

- Documented: architecture or API contract in a named specification.
- Reference-only: published external layout without exact target confirmation.
- Target-verified: matching target image, symbols and an independent observation.
- Hypothesis: plausible interpretation awaiting a discriminating experiment.
- Unknown: insufficient evidence; no numeric value should be fabricated.
