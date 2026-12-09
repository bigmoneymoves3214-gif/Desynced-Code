---
name: PE, ELF and Mach-O analysis
version: 1.0.0
tags: pe, elf, mach-o, binary, sections, imports, exports, pdb
source: Desynced editorial reference; platform file-format specifications
---

Treat every binary field as untrusted. Validate file length before reading headers, check integer overflow in offset+size and count*stride, and verify that tables and strings terminate inside an allowed range. A readable header does not validate the rest of the image. Identify overlapping or ambiguous ranges explicitly. Preserve sample hashes and do not mutate the original during analysis.

PE: distinguish DOS header, e_lfanew, signature, COFF header, PE32/PE32+ optional header, data directories and section table. Check SizeOfOptionalHeader, NumberOfRvaAndSizes, SectionAlignment, FileAlignment, SizeOfHeaders and SizeOfImage. Translate RVAs through section virtual/raw ranges; an RVA is not a file offset. Zero-filled virtual tails may have no backing file bytes. Account for certificate-table offsets being file based. Check imports, delay imports, exports/forwarders, relocations, TLS directory/callback metadata, exception/unwind tables, load configuration, resources and debug CodeView records. Distinguish a timestamp from reliable build identity. Validate PDB identity using GUID+age rather than filename alone.

ELF: determine class, data encoding, machine, ABI and ET_EXEC/ET_DYN/ET_REL. Program headers drive loading; section headers may be absent in a valid executable. Reconstruct PT_LOAD ranges, dynamic tags, interpreter, relocations, symbol versions, GOT/PLT and TLS. Distinguish virtual address, load bias and file offset. Handle REL versus RELA addends and architecture-specific relocation semantics.

Mach-O: determine thin/fat container, architecture slice, endianness and bounds of every load command. Inspect LC_SEGMENT_64, protections, LC_MAIN or thread entry state, linked dylibs, rpaths, symbol tables, export tries, chained fixups, code signature and UUID. Separate unslid addresses from runtime slides. ARM64e pointer authentication changes pointer interpretation. A code signature must be verified by a suitable platform tool; presence of a signature blob is not verification.

Example: reconstruct a PE RVA by first locating a section where the RVA falls in the permitted virtual span, then verify the corresponding raw offset against SizeOfRawData and total file length. Never silently read a virtual zero-fill area from unrelated file bytes.

References: https://learn.microsoft.com/en-us/windows/win32/debug/pe-format ; https://refspecs.linuxfoundation.org/elf/elf.pdf ; Apple Mach-O loader headers and platform toolchain documentation.
