---
name: Windows offset reference profiles
version: 1.0.0
tags: windows, ntoskrnl, offsets, EPROCESS, KPROCESS, KTHREAD, DRIVER_OBJECT, IRP, symbols, PDB
source: Vergilius Project release-specific x64 layouts; links below
checked: 2026-12-09
confidence: reference-only; exact target PDB and servicing revision not verified
---

# Windows 10/11 x64 reference layouts

These values were checked against the named reference pages. They are structure-relative offsets for those published release profiles, not ntoskrnl function RVAs. They do not establish that a particular patched target uses the same layout. Resolve the target's exact image/PDB first. No ARM64/x86 values are implied.

## EPROCESS comparison

| Member / size | Windows 10 22H2 x64 | Windows 11 24H2 x64 |
|---|---:|---:|
| sizeof(_EPROCESS) | 0xa40 | 0x840 |
| Pcb | 0x0 | 0x0 |
| ProcessLock | 0x438 | 0x1c8 |
| UniqueProcessId | 0x440 | 0x1d0 |
| ActiveProcessLinks | 0x448 | 0x1d8 |
| Token | 0x4b8 | 0x248 |
| Peb | 0x550 | 0x2e0 |
| ObjectTable | 0x570 | 0x300 |
| ImageFileName | 0x5a8 | 0x338 |
| ThreadListHead | 0x5e0 | 0x370 |
| ActiveThreads | 0x5f0 | 0x380 |
| VadRoot | 0x7d8 | 0x558 |

Sources: [Windows 10 22H2 EPROCESS](https://www.vergiliusproject.com/kernels/x64/windows-10/22h2/_EPROCESS), [Windows 11 24H2 EPROCESS](https://www.vergiliusproject.com/kernels/x64/windows-11/24h2/_EPROCESS). These are data-layout references. Pointer encodings, object lifetime and synchronization still require target-specific interpretation.

## KPROCESS comparison

| Member / size | Windows 10 22H2 x64 | Windows 11 24H2 x64 |
|---|---:|---:|
| sizeof(_KPROCESS) | 0x438 | 0x1c8 |
| Header | 0x0 | 0x0 |
| ProfileListHead | 0x18 | 0x18 |
| DirectoryTableBase | 0x28 | 0x28 |
| ThreadListHead | 0x30 | 0x30 |
| ProcessLock | 0x40 | 0x40 |

Sources: [Windows 10 22H2 KPROCESS](https://www.vergiliusproject.com/kernels/x64/windows-10/22h2/_KPROCESS), [Windows 11 24H2 KPROCESS](https://www.vergiliusproject.com/kernels/x64/windows-11/24h2/_KPROCESS). Matching one member across releases does not validate the rest of the object.

## Windows 11 24H2 x64 KTHREAD

| Member / size | Offset / bytes |
|---|---:|
| sizeof(_KTHREAD) | 0x4c0 |
| Header | 0x0 |
| InitialStack | 0x28 |
| StackLimit | 0x30 |
| StackBase | 0x38 |
| KernelStack | 0x58 |
| StateSaveArea | 0x60 |

Source: [KTHREAD](https://www.vergiliusproject.com/kernels/x64/windows-11/24h2/_KTHREAD). Saved execution state needs thread/context validation before interpretation.

## Windows 11 24H2 x64 DRIVER_OBJECT

| Member / size | Offset / bytes |
|---|---:|
| sizeof(_DRIVER_OBJECT) | 0x150 |
| DeviceObject | 0x8 |
| DriverStart | 0x18 |
| DriverSize | 0x20 |
| DriverSection | 0x28 |
| DriverName | 0x38 |
| DriverInit | 0x58 |
| DriverUnload | 0x68 |
| MajorFunction | 0x70 |

Source: [DRIVER_OBJECT](https://www.vergiliusproject.com/kernels/x64/windows-11/24h2/_DRIVER_OBJECT). Consult the WDK for documented member contracts; internal members remain version-dependent.

## Windows 11 24H2 x64 IRP

| Member / size | Offset / bytes |
|---|---:|
| sizeof(_IRP) | 0xd0 |
| MdlAddress | 0x8 |
| AssociatedIrp.SystemBuffer | 0x18 |
| IoStatus | 0x30 |
| RequestorMode | 0x40 |
| StackCount | 0x42 |
| CurrentLocation | 0x43 |
| Cancel | 0x44 |
| CancelRoutine | 0x68 |
| UserBuffer | 0x70 |
| Tail.Overlay.CurrentStackLocation | 0xb8 |

Source: [IRP](https://www.vergiliusproject.com/kernels/x64/windows-11/24h2/_IRP). Union members and stack-location state depend on the request lifecycle.

## Windows 11 24H2 x64 OBJECT_HEADER

| Member / size | Offset / bytes |
|---|---:|
| sizeof(_OBJECT_HEADER) | 0x38 |
| PointerCount | 0x0 |
| HandleCount / NextToFree | 0x8 |
| Lock | 0x10 |
| TypeIndex | 0x18 |

Source: [OBJECT_HEADER](https://www.vergiliusproject.com/kernels/x64/windows-11/24h2/_OBJECT_HEADER). Optional headers and object-body interpretation require the matching target layout.

## Obtaining real ntoskrnl symbol RVAs

There is no universal RVA table for “Windows 10/11.” Record the exact kernel image hash/version and PDB GUID+age, inspect `lmvm nt`, resolve a symbol with `x nt!SymbolName`, and subtract the loaded module base. Confirm symbol identity and section boundaries. For fields use `dt nt!_TYPE Member` on the same target. Store the resulting record with source transcript, architecture, exact servicing revision, timestamp and confidence. Unresolved symbols remain unresolved rather than being filled with a nearby release's value.
