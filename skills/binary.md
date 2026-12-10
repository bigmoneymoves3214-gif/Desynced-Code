---
name: PE, ELF and Mach-O analysis
version: 1.1.0
tags: pe, elf, mach-o, binary, sections, imports, exports, pdb
source: Desynced editorial reference; platform file-format specifications
---

Treat every binary field as untrusted. Validate file length before reading headers, check integer overflow in offset+size and count*stride, and verify that tables and strings terminate inside an allowed range. A readable header does not validate the rest of the image. Identify overlapping or ambiguous ranges explicitly. Preserve sample hashes and do not mutate the original during analysis.

PE: distinguish DOS header, e_lfanew, signature, COFF header, PE32/PE32+ optional header, data directories and section table. Check SizeOfOptionalHeader, NumberOfRvaAndSizes, SectionAlignment, FileAlignment, SizeOfHeaders and SizeOfImage. Translate RVAs through section virtual/raw ranges; an RVA is not a file offset. Zero-filled virtual tails may have no backing file bytes. Account for certificate-table offsets being file based. Check imports, delay imports, exports/forwarders, relocations, TLS directory/callback metadata, exception/unwind tables, load configuration, resources and debug CodeView records. Distinguish a timestamp from reliable build identity. Validate PDB identity using GUID+age rather than filename alone.

ELF: determine class, data encoding, machine, ABI and ET_EXEC/ET_DYN/ET_REL. Program headers drive loading; section headers may be absent in a valid executable. Reconstruct PT_LOAD ranges, dynamic tags, interpreter, relocations, symbol versions, GOT/PLT and TLS. Distinguish virtual address, load bias and file offset. Handle REL versus RELA addends and architecture-specific relocation semantics.

Mach-O: determine thin/fat container, architecture slice, endianness and bounds of every load command. Inspect LC_SEGMENT_64, protections, LC_MAIN or thread entry state, linked dylibs, rpaths, symbol tables, export tries, chained fixups, code signature and UUID. Separate unslid addresses from runtime slides. ARM64e pointer authentication changes pointer interpretation. A code signature must be verified by a suitable platform tool; presence of a signature blob is not verification.

Example: reconstruct a PE RVA by first locating a section where the RVA falls in the permitted virtual span, then verify the corresponding raw offset against SizeOfRawData and total file length. Never silently read a virtual zero-fill area from unrelated file bytes.

References: https://learn.microsoft.com/en-us/windows/win32/debug/pe-format ; https://refspecs.linuxfoundation.org/elf/elf.pdf ; Apple Mach-O loader headers and platform toolchain documentation.


## Desynced binary tools

For a workspace sample, call `inspect_binary` before suggesting executable tests. It computes a SHA-256 and reads PE headers, section ranges/permissions/entropy, data directories, bounded imports and exports, and CodeView PDB identity when present. `read_binary_hex` takes a **file offset**, with at most 4096 bytes per request. `extract_binary_strings` extracts bounded printable ASCII and UTF-16LE forms with literal filtering; it is not a complete arbitrary-language Unicode scan. Report truncation and malformed-image warnings.

The Tools page offers the same read-only inspection for a user-selected file on this computer. Its address calculator uses an image base plus PE section/header mappings. A preferred image base is not proof of the runtime load address: use the actual module base for ASLR-loaded images. Header RVAs map only inside SizeOfHeaders and the file. A virtual zero-fill tail has no raw-file backing. Overlapping sections can make translation ambiguous. The certificate directory uses a file offset rather than an RVA.

These operations do not load the image, run a driver, disassemble instructions, fetch symbols, validate a PDB against a separate file, or verify Authenticode trust. Mitigation flags describe image configuration, not proof of runtime enforcement. High section entropy alone does not establish packing or maliciousness. A PE timestamp may be zero, reproducible-build metadata, stale or manipulated. Preserve the sample and use the exact file hash when comparing findings across builds.

The agent's binary tools remain confined to its workspace. VM-bound chats do not silently analyze host files: collect a guest artifact into the project or use an explicitly scoped guest workflow. For runtime experiments, use the configured disposable guest, an existing checkpoint, and matching build/PDB evidence.
