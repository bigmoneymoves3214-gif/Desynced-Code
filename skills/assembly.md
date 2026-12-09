---
name: Assembly and ABI evidence
version: 1.0.0
tags: assembly, x86, x64, arm64, registers, stack, abi
source: Desynced editorial reference; architecture and ABI manuals
---

Establish architecture, execution mode, endianness, ABI and code boundaries before decoding. An instruction's apparent data flow is not sufficient: account for flags, partial register writes, implicit operands and memory width. Distinguish an address from a loaded value and signed from unsigned comparisons.

On Windows x64, integer/pointer arguments commonly start in RCX, RDX, R8, R9; floating arguments depend on position and prototype. Account for caller shadow space, stack alignment, nonvolatile registers, unwind metadata and hidden return-object pointers. On System V AMD64, integer registers start RDI, RSI, RDX, RCX, R8, R9 and the red-zone rules differ. Do not transfer one ABI's assumptions into another. On x86, recover cdecl/stdcall/fastcall/thiscall from caller/callee stack behavior, register use and decorated symbols rather than naming alone.

On AArch64, inspect x0–x7 argument/result usage, x29 frame pointer and x30 link register, SP alignment, w-register zero extension, ADRP+ADD address construction, load/store pairs, conditional selects and branch registers. Account for platform-specific ABI rules and pointer authentication before interpreting pointer bits. Vector and aggregate arguments require the actual ABI specification.

Recognize prologues/epilogues, tail calls, jump tables, switch range checks, stack probes, security cookies, exception dispatch, virtual calls, thunks and import stubs. Optimized loops may be unrolled or vectorized; divisions may use multiplication by constants. Inlining can erase source function boundaries.

Annotate each hypothesis with evidence: instruction address, raw bytes if available, predecessor conditions, register definitions and xrefs. Validate a decompiler's signedness, argument count and structure field sizes against the instructions. Describe uncertain alternative interpretations explicitly.

Example: `mov eax, [rcx+18h]` establishes a 32-bit read at offset 0x18 from the object referenced by RCX. It does not by itself establish the object's type, member name or whether the value is signed.

References: https://learn.microsoft.com/en-us/cpp/build/x64-calling-convention ; https://github.com/ARM-software/abi-aa ; Intel and AMD architecture manuals for the exact instruction set.
