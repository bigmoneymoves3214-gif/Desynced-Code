//! Read-only, bounded inspection of on-disk binaries. No image is loaded or executed.
//! PE field definitions: https://learn.microsoft.com/windows/win32/debug/pe-format
use crate::types::Result;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs::{File, OpenOptions},
    io::{Read, Seek, SeekFrom},
    path::Path,
};
const MAX_FILE: usize = 128 * 1024 * 1024;
const MAX_SYMBOLS: usize = 8192;
const ENTROPY_SAMPLE: usize = 1024 * 1024;
const DIRECTORY_NAMES: [&str; 16] = [
    "Exports",
    "Imports",
    "Resources",
    "Exceptions",
    "Certificates (file offset)",
    "Base relocations",
    "Debug",
    "Architecture",
    "Global pointer",
    "TLS",
    "Load configuration",
    "Bound imports",
    "Import address table",
    "Delay imports",
    "CLR",
    "Reserved",
];
fn open(path: &Path) -> Result<File> {
    if !std::fs::metadata(path)
        .map_err(|e| format!("Could not inspect file metadata: {e}"))?
        .is_file()
    {
        return Err("Choose a regular file".into());
    }
    let mut options = OpenOptions::new();
    options.read(true);
    // Avoid hanging if a regular path is replaced by a FIFO between checks.
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NONBLOCK);
    }
    let file = options
        .open(path)
        .map_err(|e| format!("Could not open binary: {e}"))?;
    if !file.metadata().map_err(|e| e.to_string())?.is_file() {
        return Err("Choose a regular file".into());
    }
    Ok(file)
}
fn read_bytes(path: &Path, prefix: bool) -> Result<(Vec<u8>, u64)> {
    let mut file = open(path)?;
    let size = file.metadata().map_err(|e| e.to_string())?.len();
    if !prefix && size > MAX_FILE as u64 {
        return Err("Binary inspection is limited to 128 MiB; use a smaller sample".into());
    }
    let mut bytes = Vec::new();
    file.by_ref()
        .take((MAX_FILE + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    let observed = file
        .metadata()
        .map_err(|e| e.to_string())?
        .len()
        .max(size)
        .max(bytes.len() as u64);
    if !prefix && bytes.len() > MAX_FILE {
        return Err("File grew beyond the 128 MiB inspection limit".into());
    }
    bytes.truncate(MAX_FILE);
    Ok((bytes, observed))
}
fn span(bytes: &[u8], offset: usize, length: usize) -> Result<&[u8]> {
    let end = offset.checked_add(length).ok_or("Binary range overflow")?;
    bytes.get(offset..end).ok_or_else(|| {
        format!("Truncated binary range at file offset 0x{offset:X} ({length} bytes requested)")
    })
}
fn u16_at(bytes: &[u8], offset: usize) -> Result<u16> {
    Ok(u16::from_le_bytes(
        span(bytes, offset, 2)?
            .try_into()
            .map_err(|_| "Invalid u16")?,
    ))
}
fn u32_at(bytes: &[u8], offset: usize) -> Result<u32> {
    Ok(u32::from_le_bytes(
        span(bytes, offset, 4)?
            .try_into()
            .map_err(|_| "Invalid u32")?,
    ))
}
fn u64_at(bytes: &[u8], offset: usize) -> Result<u64> {
    Ok(u64::from_le_bytes(
        span(bytes, offset, 8)?
            .try_into()
            .map_err(|_| "Invalid u64")?,
    ))
}
fn plus(base: usize, delta: usize) -> Result<usize> {
    base.checked_add(delta)
        .ok_or_else(|| "File offset overflow".into())
}
fn metadata_text(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).chars().map(|ch| {
        if ch.is_control() || matches!(ch,'\u{200e}'..='\u{200f}'|'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}') {format!("\\u{{{:04X}}}",ch as u32)} else {ch.to_string()}
    }).collect()
}
fn rva_plus(base: u32, delta: usize) -> Result<u32> {
    base.checked_add(u32::try_from(delta).map_err(|_| "RVA offset exceeds 32 bits")?)
        .ok_or_else(|| "RVA overflow".into())
}
#[derive(Clone)]
struct Section {
    name: String,
    rva: u32,
    virtual_size: u32,
    raw_offset: u32,
    raw_size: u32,
    flags: u32,
}
#[derive(Clone, Copy)]
struct Directory {
    rva: u32,
    size: u32,
}
struct Pe<'a> {
    bytes: &'a [u8],
    is64: bool,
    headers: u32,
    sections: Vec<Section>,
    directories: Vec<Directory>,
}
impl Pe<'_> {
    /// Return only physically backed bytes. A virtual zero-filled tail has no file offset.
    fn rva(&self, rva: u32, length: usize) -> Result<usize> {
        let end = (rva as u64)
            .checked_add(length as u64)
            .ok_or("RVA range overflow")?;
        if end > u32::MAX as u64 + 1 {
            return Err("RVA range exceeds the 32-bit address space".into());
        }
        if rva < self.headers && end > u64::from(self.headers) {
            return Err("RVA range crosses the SizeOfHeaders boundary".into());
        }
        let header = rva < self.headers && end <= self.headers as u64;
        let mut mapped = if header { Some(rva as usize) } else { None };
        for s in &self.sections {
            let start = s.rva as u64;
            let extent = u64::from(s.virtual_size.max(s.raw_size));
            if (rva as u64) >= start && (rva as u64) < start + extent {
                if mapped.is_some() {
                    return Err(format!("Ambiguous overlapping RVA mapping at 0x{rva:X}"));
                }
                let delta = (rva as u64) - start;
                if delta + length as u64 > u64::from(s.raw_size) {
                    return Err(format!("RVA 0x{rva:X} reaches a virtual-only section tail"));
                }
                let offset = u64::from(s.raw_offset) + delta;
                let offset = usize::try_from(offset)
                    .map_err(|_| "File offset exceeds this host's address space")?;
                span(self.bytes, offset, length)?;
                mapped = Some(offset);
            }
        }
        let offset = mapped.ok_or_else(|| format!("Unmapped RVA 0x{rva:X}"))?;
        if self.sections.iter().any(|s| {
            u64::from(s.rva) > u64::from(rva)
                && u64::from(s.rva) < end
                && s.virtual_size.max(s.raw_size) > 0
        }) {
            return Err(format!(
                "Ambiguous overlapping RVA mapping inside range at 0x{rva:X}"
            ));
        }
        span(self.bytes, offset, length)?;
        Ok(offset)
    }
    fn read32(&self, rva: u32) -> Result<u32> {
        u32_at(self.bytes, self.rva(rva, 4)?)
    }
    fn cstring(&self, rva: u32, limit: usize) -> Result<String> {
        // Scan contiguous backed chunks, checking each change of RVA mapping.
        let mut result = Vec::new();
        while result.len() < limit {
            let current = rva_plus(rva, result.len())?;
            let at = self.rva(current, 1)?;
            let mut available = if current < self.headers {
                (self.headers - current) as usize
            } else {
                self.sections
                    .iter()
                    .find_map(|s| {
                        current
                            .checked_sub(s.rva)
                            .filter(|delta| *delta < s.raw_size)
                            .map(|delta| (s.raw_size - delta) as usize)
                    })
                    .ok_or("Metadata string has no physical backing")?
            };
            // Do not jump across the beginning of an overlapping section.
            for s in &self.sections {
                if s.rva > current && s.virtual_size.max(s.raw_size) > 0 {
                    available = available.min((s.rva - current) as usize);
                }
            }
            let chunk = span(self.bytes, at, available.min(limit - result.len()))?;
            if let Some(end) = chunk.iter().position(|b| *b == 0) {
                result.extend_from_slice(&chunk[..end]);
                return Ok(metadata_text(&result));
            }
            result.extend_from_slice(chunk);
        }
        Err(format!(
            "Unterminated metadata string at RVA 0x{rva:X} (limit {limit})"
        ))
    }
    fn directory(&self, index: usize) -> Option<Directory> {
        self.directories
            .get(index)
            .copied()
            .filter(|d| d.rva != 0 && d.size != 0)
    }
    fn imports(&self, warnings: &mut Vec<String>) -> Result<Vec<Value>> {
        let Some(dir) = self.directory(1) else {
            return Ok(vec![]);
        };
        if dir.size < 20 {
            return Err("Import directory is shorter than one descriptor".into());
        }
        let mut imports = Vec::new();
        let mut symbols_total = 0;
        let count = (dir.size as usize / 20).min(256);
        for i in 0..count {
            let at = self.rva(rva_plus(dir.rva, i * 20)?, 20)?;
            let descriptor = span(self.bytes, at, 20)?;
            if descriptor.iter().all(|b| *b == 0) {
                return Ok(imports);
            }
            let lookup = u32_at(self.bytes, at)?;
            let name = u32_at(self.bytes, at + 12)?;
            let first_thunk = u32_at(self.bytes, at + 16)?;
            if name == 0 {
                return Err("Import descriptor has no library name".into());
            }
            let library = self.cstring(name, 1024)?;
            let table = if lookup == 0 { first_thunk } else { lookup };
            if table == 0 {
                return Err(format!("Import library {library} has no thunk table"));
            }
            let width = if self.is64 { 8 } else { 4 };
            let ordinal_mask = if self.is64 { 1u64 << 63 } else { 1u64 << 31 };
            let mut symbols = Vec::new();
            let mut terminated = false;
            for j in 0..MAX_SYMBOLS {
                if symbols_total == MAX_SYMBOLS {
                    warnings.push(format!("Import symbols limited to {MAX_SYMBOLS}"));
                    break;
                }
                let thunk_at = self.rva(rva_plus(table, j * width)?, width)?;
                let value = if self.is64 {
                    u64_at(self.bytes, thunk_at)?
                } else {
                    u64::from(u32_at(self.bytes, thunk_at)?)
                };
                if value == 0 {
                    terminated = true;
                    break;
                }
                let symbol = if value & ordinal_mask != 0 {
                    format!("#{}", value & 0xffff)
                } else {
                    let name_rva = u32::try_from(value)
                        .map_err(|_| "Import name RVA exceeds 32 bits (possibly a bound IAT)")?;
                    self.rva(name_rva, 2)?;
                    self.cstring(rva_plus(name_rva, 2)?, 1024)?
                };
                symbols.push(symbol);
                symbols_total += 1;
            }
            imports.push(json!({"library":library,"symbols":symbols}));
            if symbols_total == MAX_SYMBOLS {
                warnings.push(format!("Import symbols limited to {MAX_SYMBOLS}"));
                return Ok(imports);
            }
            if !terminated {
                return Err("Import thunk table did not terminate within the symbol limit".into());
            }
        }
        warnings.push(
            "Import descriptors did not terminate inside the directory or the 256-library limit"
                .into(),
        );
        Ok(imports)
    }
    fn exports(&self, warnings: &mut Vec<String>) -> Result<Vec<Value>> {
        let Some(dir) = self.directory(0) else {
            return Ok(vec![]);
        };
        if dir.size < 40 {
            return Err("Export directory is shorter than its header".into());
        }
        let at = self.rva(dir.rva, 40)?;
        let base = u32_at(self.bytes, at + 16)?;
        let function_count = u32_at(self.bytes, at + 20)? as usize;
        let name_count = u32_at(self.bytes, at + 24)? as usize;
        let function_table = u32_at(self.bytes, at + 28)?;
        let name_table = u32_at(self.bytes, at + 32)?;
        let ordinal_table = u32_at(self.bytes, at + 36)?;
        if function_count == 0 {
            return Ok(vec![]);
        }
        if function_table == 0 {
            return Err("Export address table is missing".into());
        }
        if name_count > 0 && (name_table == 0 || ordinal_table == 0) {
            return Err("Export name/ordinal table is missing".into());
        }
        let mut names: HashMap<usize, String> = HashMap::new();
        if function_count > MAX_SYMBOLS || name_count > MAX_SYMBOLS {
            warnings.push(format!(
                "Export enumeration limited to {MAX_SYMBOLS} functions/names"
            ));
        }
        for i in 0..name_count.min(MAX_SYMBOLS) {
            let name = self.read32(rva_plus(name_table, i * 4)?)?;
            let ordinal_at = self.rva(rva_plus(ordinal_table, i * 2)?, 2)?;
            let ordinal = u16_at(self.bytes, ordinal_at)? as usize;
            if ordinal >= function_count {
                return Err("Export name ordinal is outside the export address table".into());
            }
            if ordinal < MAX_SYMBOLS {
                names.insert(ordinal, self.cstring(name, 1024)?);
            }
        }
        let mut exports = Vec::new();
        for i in 0..function_count.min(MAX_SYMBOLS) {
            let rva = self.read32(rva_plus(function_table, i * 4)?)?;
            if rva == 0 {
                continue;
            }
            let ordinal = base
                .checked_add(i as u32)
                .ok_or("Export ordinal overflow")?;
            let in_directory = u64::from(rva) >= u64::from(dir.rva)
                && u64::from(rva) < u64::from(dir.rva) + u64::from(dir.size);
            let forwarder = if in_directory {
                Some(self.cstring(
                    rva,
                    (u64::from(dir.rva) + u64::from(dir.size) - u64::from(rva)).min(1024) as usize,
                )?)
            } else {
                None
            };
            exports.push(
                json!({"ordinal":ordinal,"name":names.remove(&i),"rva":rva,"forwarder":forwarder}),
            );
        }
        Ok(exports)
    }
    fn pdb(&self, warnings: &mut Vec<String>) -> Result<Option<Value>> {
        let Some(dir) = self.directory(6) else {
            return Ok(None);
        };
        if dir.size % 28 != 0 {
            warnings.push("Debug directory size is not a multiple of 28 bytes".into());
        }
        for i in 0..(dir.size as usize / 28).min(1024) {
            let at = self.rva(rva_plus(dir.rva, i * 28)?, 28)?;
            if u32_at(self.bytes, at + 12)? != 2 {
                continue;
            }
            let size = u32_at(self.bytes, at + 16)? as usize;
            let raw = u32_at(self.bytes, at + 24)?;
            let offset = if raw != 0 {
                raw as usize
            } else {
                self.rva(u32_at(self.bytes, at + 20)?, size)?
            };
            let record = span(self.bytes, offset, size)?;
            if record.starts_with(b"NB10") {
                warnings.push("Legacy NB10 CodeView records are not decoded".into());
                continue;
            }
            if !record.starts_with(b"RSDS") {
                continue;
            }
            if size < 25 {
                return Err("Truncated RSDS CodeView record".into());
            }
            let guid = format!(
                "{:08X}-{:04X}-{:04X}-{:02X}{:02X}-{:02X}{:02X}{:02X}{:02X}{:02X}{:02X}",
                u32_at(record, 4)?,
                u16_at(record, 8)?,
                u16_at(record, 10)?,
                record[12],
                record[13],
                record[14],
                record[15],
                record[16],
                record[17],
                record[18],
                record[19]
            );
            let path_data = &record[24..];
            let length = path_data
                .iter()
                .take(4096)
                .position(|b| *b == 0)
                .ok_or("Unterminated PDB path in CodeView record")?;
            return Ok(Some(
                json!({"path":metadata_text(&path_data[..length]),"guid":guid,"age":u32_at(record,20)?}),
            ));
        }
        if dir.size as usize / 28 > 1024 {
            warnings.push("Debug entries limited to 1024".into());
        }
        Ok(None)
    }
}
fn entropy(bytes: &[u8]) -> f64 {
    if bytes.is_empty() {
        return 0.0;
    }
    let mut counts = [0usize; 256];
    let sample = bytes.len().min(ENTROPY_SAMPLE);
    for i in 0..sample {
        let position = (i as u64 * bytes.len() as u64 / sample as u64) as usize;
        counts[bytes[position] as usize] += 1;
    }
    counts
        .into_iter()
        .filter(|n| *n != 0)
        .map(|n| {
            let p = n as f64 / sample as f64;
            -p * p.log2()
        })
        .sum()
}
fn machine(value: u16) -> String {
    match value {
        0x14c => "x86 (I386)".into(),
        0x8664 => "x64 (AMD64)".into(),
        0xaa64 => "ARM64".into(),
        0xa641 => "ARM64EC".into(),
        0xa64e => "ARM64X".into(),
        0x1c0 => "ARM".into(),
        0x1c4 => "ARM Thumb-2".into(),
        0x200 => "IA64".into(),
        _ => format!("Unknown (0x{value:04X})"),
    }
}
fn subsystem(value: u16) -> String {
    match value {
        1 => "Native".into(),
        2 => "Windows GUI".into(),
        3 => "Windows console".into(),
        5 => "OS/2 console".into(),
        7 => "POSIX console".into(),
        9 => "Windows CE GUI".into(),
        10 => "EFI application".into(),
        11 => "EFI boot service driver".into(),
        12 => "EFI runtime driver".into(),
        13 => "EFI ROM".into(),
        14 => "Xbox".into(),
        16 => "Windows boot application".into(),
        _ => format!("Unknown ({value})"),
    }
}
fn flags(value: u16, entries: &[(u16, &str)]) -> Vec<String> {
    entries
        .iter()
        .filter(|(bit, _)| value & bit != 0)
        .map(|(_, name)| name.to_string())
        .collect()
}
pub fn inspect(path: &Path) -> Result<Value> {
    let (bytes, _) = read_bytes(path, false)?;
    inspect_bytes(
        &path.file_name().unwrap_or_default().to_string_lossy(),
        &bytes,
    )
}
fn inspect_bytes(name: &str, bytes: &[u8]) -> Result<Value> {
    let mut report = json!({"name":name,"size":bytes.len(),"sha256":format!("{:x}",Sha256::digest(bytes)),"kind":"Binary","machine":null,"imageBase":null,"entryRva":null,"entryVa":null,"sizeOfHeaders":0,"subsystem":null,"timestamp":null,"characteristics":[],"security":[],"sections":[],"directories":[],"imports":[],"exports":[],"pdb":null,"warnings":[]});
    if !bytes.starts_with(b"MZ") {
        return Ok(report);
    }
    if bytes.len() < 64 {
        return Err("Truncated DOS header: MZ image needs at least 64 bytes".into());
    }
    let pe_offset = u32_at(bytes, 0x3c)? as usize;
    if pe_offset < 64 {
        return Err("PE header overlaps the DOS header".into());
    }
    if span(bytes, pe_offset, 4)? != b"PE\0\0" {
        return Err("MZ file has no valid PE signature at e_lfanew".into());
    }
    let coff = plus(pe_offset, 4)?;
    span(bytes, coff, 20)?;
    let arch = u16_at(bytes, coff)?;
    let sections_count = u16_at(bytes, coff + 2)? as usize;
    if sections_count > 96 {
        return Err("Section count exceeds the Windows image limit of 96".into());
    }
    let optional_size = u16_at(bytes, coff + 16)? as usize;
    let optional = plus(coff, 20)?;
    let optional_bytes = span(bytes, optional, optional_size)?;
    let magic = u16_at(optional_bytes, 0)?;
    let is64 = match magic {
        0x10b => false,
        0x20b => true,
        _ => return Err(format!("Unsupported PE optional-header magic 0x{magic:X}")),
    };
    let (minimum, directory_start, directory_count_at) =
        if is64 { (112, 112, 108) } else { (96, 96, 92) };
    if optional_size < minimum {
        return Err(format!(
            "Truncated {} optional header",
            if is64 { "PE32+" } else { "PE32" }
        ));
    }
    let image_base = if is64 {
        u64_at(optional_bytes, 24)?
    } else {
        u64::from(u32_at(optional_bytes, 28)?)
    };
    let entry = u32_at(optional_bytes, 16)?;
    let entry_va = image_base
        .checked_add(u64::from(entry))
        .ok_or("Entry-point VA overflows 64 bits")?;
    let headers = u32_at(optional_bytes, 60)?;
    let table = plus(optional, optional_size)?;
    let table_size = sections_count
        .checked_mul(40)
        .ok_or("Section table size overflow")?;
    let table_end = plus(table, table_size)?;
    span(bytes, table, table_size)?;
    if (headers as usize) < table_end || headers as usize > bytes.len() {
        return Err(
            "SizeOfHeaders does not contain the section table or exceeds the file length".into(),
        );
    }
    let image_size = u32_at(optional_bytes, 56)?;
    if image_size < headers {
        return Err("SizeOfImage is smaller than SizeOfHeaders".into());
    }
    let mut warnings = Vec::new();
    let mut sections = Vec::new();
    let mut section_values = Vec::new();
    for i in 0..sections_count {
        let at = plus(table, i * 40)?;
        let raw_name = span(bytes, at, 8)?;
        let length = raw_name.iter().position(|b| *b == 0).unwrap_or(8);
        let section = Section {
            name: metadata_text(&raw_name[..length]),
            virtual_size: u32_at(bytes, at + 8)?,
            rva: u32_at(bytes, at + 12)?,
            raw_size: u32_at(bytes, at + 16)?,
            raw_offset: u32_at(bytes, at + 20)?,
            flags: u32_at(bytes, at + 36)?,
        };
        let data = if section.raw_size == 0 {
            &[][..]
        } else {
            span(
                bytes,
                section.raw_offset as usize,
                section.raw_size as usize,
            )?
        };
        let virtual_end =
            u64::from(section.rva) + u64::from(section.virtual_size.max(section.raw_size));
        if virtual_end > u32::MAX as u64 + 1 {
            return Err(format!(
                "Section {} RVA range exceeds 32 bits",
                section.name
            ));
        }
        if virtual_end > u64::from(image_size) {
            warnings.push(format!(
                "Section {} extends beyond SizeOfImage",
                section.name
            ));
        }
        if section.rva < headers && section.virtual_size.max(section.raw_size) > 0 {
            warnings.push(format!(
                "Section {} overlaps the header RVA range",
                section.name
            ));
        }
        if section.raw_size > 0 && section.raw_offset < headers {
            warnings.push(format!(
                "Section {} raw data overlaps headers",
                section.name
            ));
        }
        let permissions = format!(
            "{}{}{}",
            if section.flags & 0x40000000 != 0 {
                'R'
            } else {
                '-'
            },
            if section.flags & 0x80000000 != 0 {
                'W'
            } else {
                '-'
            },
            if section.flags & 0x20000000 != 0 {
                'X'
            } else {
                '-'
            }
        );
        let sampled = data.len() > ENTROPY_SAMPLE;
        section_values.push(json!({"name":section.name,"rva":section.rva,"virtualSize":section.virtual_size,"rawOffset":section.raw_offset,"rawSize":section.raw_size,"entropy":entropy(data),"entropyScope":if sampled {"Uniform byte sample"}else{"Full section"},"entropySampleBytes":data.len().min(ENTROPY_SAMPLE),"permissions":permissions}));
        sections.push(section);
    }
    if sections
        .iter()
        .any(|s| s.raw_size as usize > ENTROPY_SAMPLE)
    {
        warnings.push("Section entropy above 1 MiB is estimated from at most 1 MiB uniformly spaced bytes per section; at most 96 MiB of entropy samples are processed.".into());
    }
    for i in 0..sections.len() {
        for j in i + 1..sections.len() {
            let a = &sections[i];
            let b = &sections[j];
            let overlaps = |start: u64, len: u64, other: u64, other_len: u64| {
                len > 0 && other_len > 0 && start < other + other_len && other < start + len
            };
            if overlaps(
                u64::from(a.rva),
                u64::from(a.virtual_size.max(a.raw_size)),
                u64::from(b.rva),
                u64::from(b.virtual_size.max(b.raw_size)),
            ) {
                warnings.push(format!(
                    "Sections {} and {} have overlapping RVA ranges",
                    a.name, b.name
                ));
            }
            if overlaps(
                u64::from(a.raw_offset),
                u64::from(a.raw_size),
                u64::from(b.raw_offset),
                u64::from(b.raw_size),
            ) {
                warnings.push(format!(
                    "Sections {} and {} have overlapping raw data",
                    a.name, b.name
                ));
            }
        }
    }
    let count = u32_at(optional_bytes, directory_count_at)? as usize;
    if count > 16 {
        warnings.push("Only the 16 standard data directories are decoded".into());
    }
    let count = count.min(16);
    span(
        optional_bytes,
        directory_start,
        count.checked_mul(8).ok_or("Data-directory size overflow")?,
    )?;
    let mut directories = Vec::new();
    let mut directory_values = Vec::new();
    for (i, name) in DIRECTORY_NAMES.iter().enumerate().take(count) {
        let directory = Directory {
            rva: u32_at(optional_bytes, directory_start + i * 8)?,
            size: u32_at(optional_bytes, directory_start + i * 8 + 4)?,
        };
        if directory.rva != 0 || directory.size != 0 {
            directory_values.push(json!({"name":name,"rva":directory.rva,"size":directory.size,"addressKind":if i==4 {"File offset"}else{"RVA"}}));
            if directory.rva == 0 || directory.size == 0 {
                warnings.push(format!(
                    "{name} directory has an incomplete address/size pair"
                ));
            }
        }
        directories.push(directory);
    }
    let pe = Pe {
        bytes,
        is64,
        headers,
        sections,
        directories,
    };
    let imports = match pe.imports(&mut warnings) {
        Ok(v) => v,
        Err(e) => {
            warnings.push(format!("Imports could not be decoded: {e}"));
            vec![]
        }
    };
    let exports = match pe.exports(&mut warnings) {
        Ok(v) => v,
        Err(e) => {
            warnings.push(format!("Exports could not be decoded: {e}"));
            vec![]
        }
    };
    let pdb = match pe.pdb(&mut warnings) {
        Ok(v) => v,
        Err(e) => {
            warnings.push(format!("Debug metadata could not be decoded: {e}"));
            None
        }
    };
    let mut security = flags(
        u16_at(optional_bytes, 70)?,
        &[
            (0x20, "High-entropy VA flag"),
            (0x40, "ASLR / dynamic-base flag"),
            (0x80, "Force-integrity flag"),
            (0x100, "DEP / NX-compatible flag"),
            (0x400, "No-SEH flag"),
            (0x1000, "AppContainer flag"),
            (0x2000, "WDM driver flag"),
            (0x4000, "Control Flow Guard flag"),
            (0x8000, "Terminal-server-aware flag"),
        ],
    );
    if let Some(cert) = pe.directory(4) {
        if span(bytes, cert.rva as usize, cert.size as usize).is_ok() {
            security.push("Certificate table present; signature trust is not verified".into());
            if cert.rva % 8 != 0 {
                warnings.push("Certificate table file offset is not 8-byte aligned".into());
            }
        } else {
            warnings.push("Certificate table extends beyond the file; it is a file-offset directory, not an RVA".into());
        }
    }
    if entry != 0 && pe.rva(entry, 1).is_err() {
        warnings.push("Entry point is not backed by an unambiguous file byte".into());
    }
    if arch == 0x14c && is64 || arch == 0x8664 && !is64 {
        warnings.push("Machine type and optional-header bitness disagree".into());
    }
    report["kind"] = json!(if is64 { "PE32+" } else { "PE32" });
    report["machine"] = json!(machine(arch));
    report["imageBase"] = json!(format!("0x{image_base:X}"));
    report["entryRva"] = json!(format!("0x{entry:X}"));
    report["entryVa"] = json!(format!("0x{entry_va:X}"));
    report["sizeOfHeaders"] = json!(headers);
    report["subsystem"] = json!(subsystem(u16_at(optional_bytes, 68)?));
    report["timestamp"] = json!(u32_at(bytes, coff + 4)?);
    report["characteristics"] = json!(flags(
        u16_at(bytes, coff + 18)?,
        &[
            (1, "Relocations stripped"),
            (2, "Executable image"),
            (0x20, "Large-address-aware"),
            (0x100, "32-bit machine"),
            (0x200, "Debug information stripped"),
            (0x1000, "System image"),
            (0x2000, "DLL")
        ]
    ));
    report["sections"] = json!(section_values);
    report["directories"] = json!(directory_values);
    report["imports"] = json!(imports);
    report["exports"] = json!(exports);
    report["pdb"] = json!(pdb);
    report["security"] = json!(security);
    report["warnings"] = json!(warnings);
    Ok(report)
}
pub fn hex(path: &Path, offset: u64, length: usize) -> Result<Value> {
    if length == 0 || length > 4096 {
        return Err("Hex page length must be between 1 and 4096 bytes".into());
    }
    let mut file = open(path)?;
    let size = file.metadata().map_err(|e| e.to_string())?.len();
    if offset > size {
        return Err("Hex offset exceeds file size".into());
    }
    file.seek(SeekFrom::Start(offset))
        .map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    file.take(length as u64)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    Ok(json!({"offset":offset,"totalSize":size,"bytes":bytes}))
}
fn printable(byte: u8) -> bool {
    (0x20..=0x7e).contains(&byte)
}
struct Matcher {
    needle: Vec<u8>,
    failure: Vec<usize>,
    state: usize,
    found: bool,
}
impl Matcher {
    fn new(query: &str) -> Self {
        let needle = query.to_ascii_lowercase().into_bytes();
        let mut failure = vec![0; needle.len()];
        for i in 1..needle.len() {
            let mut j = failure[i - 1];
            while j > 0 && needle[i] != needle[j] {
                j = failure[j - 1];
            }
            if needle[i] == needle[j] {
                j += 1;
            }
            failure[i] = j;
        }
        let found = needle.is_empty();
        Self {
            needle,
            failure,
            state: 0,
            found,
        }
    }
    fn reset(&mut self) {
        self.state = 0;
        self.found = self.needle.is_empty();
    }
    fn push(&mut self, byte: u8) {
        if self.found {
            return;
        }
        let byte = byte.to_ascii_lowercase();
        while self.state > 0 && byte != self.needle[self.state] {
            self.state = self.failure[self.state - 1];
        }
        if byte == self.needle[self.state] {
            self.state += 1;
        }
        if self.state == self.needle.len() {
            self.found = true;
        }
    }
}
/// Extract printable ASCII and its UTF-16LE representation at either alignment.
pub fn strings(path: &Path, min: usize, query: &str) -> Result<Value> {
    if !(2..=128).contains(&min) {
        return Err("Minimum string length must be between 2 and 128".into());
    }
    if query.len() > 256 {
        return Err("String filter exceeds 256 bytes".into());
    }
    let (bytes, total) = read_bytes(path, true)?;
    let mut matches = Vec::new();
    let mut matcher = Matcher::new(query);
    let mut wide_matcher = Matcher::new(query);
    let mut ascii_start = 0;
    let mut ascii_len = 0;
    let mut ascii_text = String::new();
    let mut scanned = 0usize;
    let mut limited = total > bytes.len() as u64;
    for i in 0..=bytes.len() {
        scanned = scanned.max(i);
        let byte = bytes.get(i).copied();
        if byte.is_some_and(printable) {
            if ascii_len == 0 {
                ascii_start = i;
                matcher.reset();
            }
            ascii_len += 1;
            let b = byte.unwrap_or_default();
            matcher.push(b);
            if ascii_text.len() < 256 {
                ascii_text.push(b as char);
            }
        } else {
            if ascii_len >= min && matcher.found {
                matches.push(json!({"offset":ascii_start,"text":ascii_text,"encoding":"ASCII","textTruncated":ascii_len>256}));
            }
            ascii_len = 0;
            ascii_text.clear();
            if matches.len() == 500 {
                limited = true;
                break;
            }
        }
        if byte.is_some_and(printable)
            && bytes.get(i + 1) == Some(&0)
            && !(i >= 2 && printable(bytes[i - 2]) && bytes[i - 1] == 0)
        {
            let mut end = i;
            let mut count = 0;
            let mut text = String::new();
            wide_matcher.reset();
            while let (Some(&ch), Some(&0)) = (bytes.get(end), bytes.get(end + 1)) {
                if !printable(ch) {
                    break;
                }
                count += 1;
                wide_matcher.push(ch);
                if text.len() < 256 {
                    text.push(ch as char);
                }
                end += 2;
            }
            scanned = scanned.max(end);
            if count >= min && wide_matcher.found {
                matches.push(
                    json!({"offset":i,"text":text,"encoding":"UTF-16LE","textTruncated":count>256}),
                );
            }
            if matches.len() == 500 {
                limited = true;
                break;
            }
        }
    }
    matches.sort_by_key(|value| value["offset"].as_u64().unwrap_or_default());
    Ok(
        json!({"matches":matches,"truncated":limited,"scannedBytes":scanned.min(bytes.len()),"totalSize":total,"characterSet":"Printable ASCII code points, including their UTF-16LE representation"}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    fn w16(bytes: &mut [u8], at: usize, value: u16) {
        bytes[at..at + 2].copy_from_slice(&value.to_le_bytes());
    }
    fn w32(bytes: &mut [u8], at: usize, value: u32) {
        bytes[at..at + 4].copy_from_slice(&value.to_le_bytes());
    }
    fn w64(bytes: &mut [u8], at: usize, value: u64) {
        bytes[at..at + 8].copy_from_slice(&value.to_le_bytes());
    }
    fn fixture(is64: bool) -> Vec<u8> {
        let mut bytes = vec![0u8; 0x1000];
        bytes[..2].copy_from_slice(b"MZ");
        w32(&mut bytes, 0x3c, 0x80);
        bytes[0x80..0x84].copy_from_slice(b"PE\0\0");
        let coff = 0x84;
        let optional = 0x98;
        let size = if is64 { 240 } else { 224 };
        w16(&mut bytes, coff, if is64 { 0x8664 } else { 0x14c });
        w16(&mut bytes, coff + 2, 1);
        w32(&mut bytes, coff + 4, 1700000000);
        w16(&mut bytes, coff + 16, size as u16);
        w16(&mut bytes, coff + 18, 0x2022);
        w16(&mut bytes, optional, if is64 { 0x20b } else { 0x10b });
        w32(&mut bytes, optional + 16, 0x1010);
        if is64 {
            w64(&mut bytes, optional + 24, 0x180000000);
            w32(&mut bytes, optional + 108, 16);
        } else {
            w32(&mut bytes, optional + 28, 0x400000);
            w32(&mut bytes, optional + 92, 16);
        }
        w32(&mut bytes, optional + 56, 0x2000);
        w32(&mut bytes, optional + 60, 0x200);
        w16(&mut bytes, optional + 68, 1);
        w16(&mut bytes, optional + 70, 0x4160);
        let section = optional + size;
        bytes[section..section + 5].copy_from_slice(b".text");
        w32(&mut bytes, section + 8, 0x800);
        w32(&mut bytes, section + 12, 0x1000);
        w32(&mut bytes, section + 16, 0x600);
        w32(&mut bytes, section + 20, 0x200);
        w32(&mut bytes, section + 36, 0x60000020);
        bytes
    }
    fn set_directory(bytes: &mut [u8], is64: bool, index: usize, rva: u32, size: u32) {
        let at = 0x98 + if is64 { 112 } else { 96 } + index * 8;
        w32(bytes, at, rva);
        w32(bytes, at + 4, size);
    }
    fn detailed_fixture(is64: bool) -> Vec<u8> {
        let mut bytes = fixture(is64);
        set_directory(&mut bytes, is64, 0, 0x1000, 0x100);
        w32(&mut bytes, 0x210, 7);
        w32(&mut bytes, 0x214, 2);
        w32(&mut bytes, 0x218, 1);
        w32(&mut bytes, 0x21c, 0x1040);
        w32(&mut bytes, 0x220, 0x1048);
        w32(&mut bytes, 0x224, 0x1050);
        w32(&mut bytes, 0x240, 0x1500);
        w32(&mut bytes, 0x244, 0x1080);
        w32(&mut bytes, 0x248, 0x1060);
        w16(&mut bytes, 0x250, 0);
        bytes[0x260..0x26a].copy_from_slice(b"ExportOne\0");
        bytes[0x280..0x28f].copy_from_slice(b"KERNEL32.Sleep\0");
        set_directory(&mut bytes, is64, 1, 0x1100, 40);
        w32(&mut bytes, 0x300, 0x1160);
        w32(&mut bytes, 0x30c, 0x1140);
        w32(&mut bytes, 0x310, 0x1160);
        bytes[0x340..0x34d].copy_from_slice(b"KERNEL32.dll\0");
        if is64 {
            w64(&mut bytes, 0x360, 0x1180);
            w64(&mut bytes, 0x368, (1u64 << 63) | 12);
        } else {
            w32(&mut bytes, 0x360, 0x1180);
            w32(&mut bytes, 0x364, (1u32 << 31) | 12);
        }
        bytes[0x382..0x38e].copy_from_slice(b"CreateFileW\0");
        set_directory(&mut bytes, is64, 6, 0x1200, 28);
        w32(&mut bytes, 0x40c, 2);
        w32(&mut bytes, 0x410, 46);
        w32(&mut bytes, 0x414, 0x1300);
        w32(&mut bytes, 0x418, 0x500);
        bytes[0x500..0x504].copy_from_slice(b"RSDS");
        w32(&mut bytes, 0x504, 0x11223344);
        w16(&mut bytes, 0x508, 0x5566);
        w16(&mut bytes, 0x50a, 0x7788);
        bytes[0x50c..0x514].copy_from_slice(&[0x99, 0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff, 0]);
        w32(&mut bytes, 0x514, 3);
        bytes[0x518..0x52e].copy_from_slice(b"C:\\symbols\\sample.pdb\0");
        set_directory(&mut bytes, is64, 4, 0x900, 16);
        w32(&mut bytes, 0x900, 16);
        w16(&mut bytes, 0x904, 0x200);
        w16(&mut bytes, 0x906, 2);
        bytes
    }
    #[test]
    fn pe32_and_pe32_plus_imports_exports_pdb_and_file_offset_certificates() {
        for is64 in [false, true] {
            let data = detailed_fixture(is64);
            let report = inspect_bytes("sample.sys", &data).unwrap();
            assert_eq!(report["kind"], if is64 { "PE32+" } else { "PE32" });
            assert_eq!(
                report["entryVa"],
                if is64 { "0x180001010" } else { "0x401010" }
            );
            assert_eq!(report["sizeOfHeaders"], 512);
            assert_eq!(
                report["imports"][0]["symbols"],
                json!(["CreateFileW", "#12"])
            );
            assert_eq!(report["exports"][0]["ordinal"], 7);
            assert_eq!(report["exports"][0]["name"], "ExportOne");
            assert_eq!(report["exports"][1]["forwarder"], "KERNEL32.Sleep");
            assert_eq!(
                report["pdb"]["guid"],
                "11223344-5566-7788-99AA-BBCCDDEEFF00"
            );
            assert_eq!(report["pdb"]["age"], 3);
            assert_eq!(report["pdb"]["path"], "C:\\symbols\\sample.pdb");
            assert!(report["security"].as_array().unwrap().iter().any(|v| v
                .as_str()
                .unwrap()
                .contains("signature trust is not verified")));
            assert_eq!(report["directories"][2]["addressKind"], "File offset");
            assert!(
                report["warnings"].as_array().unwrap().is_empty(),
                "{report}"
            );
        }
    }
    #[test]
    fn malformed_headers_and_raw_ranges_return_explicit_errors() {
        let data = fixture(true);
        assert!(inspect_bytes("truncated", &data[..63])
            .unwrap_err()
            .contains("DOS header"));
        let mut corrupt = data.clone();
        w32(&mut corrupt, 0x3c, 0xfffffff0);
        assert!(inspect_bytes("offset", &corrupt).is_err());
        let mut corrupt = data.clone();
        w16(&mut corrupt, 0x86, 97);
        assert!(inspect_bytes("sections", &corrupt)
            .unwrap_err()
            .contains("96"));
        let mut corrupt = data.clone();
        w32(&mut corrupt, 0x98 + 240 + 20, 0xfffffff0);
        assert!(inspect_bytes("raw", &corrupt)
            .unwrap_err()
            .contains("Truncated"));
        let mut corrupt = data.clone();
        w32(&mut corrupt, 0x98 + 60, 0x100);
        assert!(inspect_bytes("headers", &corrupt)
            .unwrap_err()
            .contains("SizeOfHeaders"));
        let mut corrupt = data.clone();
        w64(&mut corrupt, 0x98 + 24, u64::MAX);
        assert!(inspect_bytes("entry", &corrupt)
            .unwrap_err()
            .contains("overflows"));
    }
    #[test]
    fn virtual_only_rvas_and_bad_optional_tables_are_reported_not_dereferenced() {
        let mut data = fixture(true);
        set_directory(&mut data, true, 1, 0x1700, 40);
        let report = inspect_bytes("virtual-tail", &data).unwrap();
        assert!(report["warnings"].to_string().contains("virtual-only"));
        assert_eq!(report["imports"], json!([]));
        let mut data = detailed_fixture(true);
        w16(&mut data, 0x250, 2);
        let report = inspect_bytes("ordinal", &data).unwrap();
        assert!(report["warnings"]
            .to_string()
            .contains("ordinal is outside"));
        assert_eq!(report["exports"], json!([]));
        let mut data = detailed_fixture(true);
        w32(&mut data, 0x418, 0xfffffff0);
        let report = inspect_bytes("debug", &data).unwrap();
        assert!(report["warnings"]
            .to_string()
            .contains("Debug metadata could not"));
        assert!(report["pdb"].is_null());
        let mut data = detailed_fixture(true);
        set_directory(&mut data, true, 4, 0xfffffff0, 64);
        let report = inspect_bytes("cert", &data).unwrap();
        assert!(report["warnings"]
            .to_string()
            .contains("Certificate table extends beyond"));
    }
    #[test]
    fn header_rvas_are_valid_and_virtual_section_tails_have_no_file_offset() {
        let data = fixture(true);
        let section = Section {
            name: ".text".into(),
            rva: 0x1000,
            virtual_size: 0x800,
            raw_offset: 0x200,
            raw_size: 0x600,
            flags: 0,
        };
        let pe = Pe {
            bytes: &data,
            is64: true,
            headers: 0x200,
            sections: vec![section.clone()],
            directories: vec![],
        };
        assert_eq!(pe.rva(0x40, 4).unwrap(), 0x40);
        assert_eq!(pe.rva(0x1010, 1).unwrap(), 0x210);
        assert!(pe.rva(0x1700, 1).unwrap_err().contains("virtual-only"));
        assert!(pe.rva(u32::MAX, 2).is_err());
        let mut later = section.clone();
        later.rva = 0x1018;
        let overlapping_span = Pe {
            bytes: &data,
            is64: true,
            headers: 0x200,
            sections: vec![section.clone(), later],
            directories: vec![],
        };
        assert!(overlapping_span
            .rva(0x1010, 16)
            .unwrap_err()
            .contains("overlapping"));
        let header_overlap = Pe {
            bytes: &data,
            is64: true,
            headers: 0x200,
            sections: vec![Section {
                name: "header overlap".into(),
                rva: 0x100,
                virtual_size: 0x400,
                raw_offset: 0x200,
                raw_size: 0x400,
                flags: 0,
            }],
            directories: vec![],
        };
        assert!(header_overlap
            .rva(0x1f0, 32)
            .unwrap_err()
            .contains("SizeOfHeaders"));
        let pe = Pe {
            sections: vec![section.clone(), section],
            ..pe
        };
        assert!(pe.rva(0x1010, 1).unwrap_err().contains("overlapping"));
    }
    #[test]
    fn every_truncated_prefix_is_safe_to_inspect() {
        let data = detailed_fixture(true);
        for length in 0..data.len() {
            let _ = inspect_bytes("prefix", &data[..length]);
        }
        assert!(inspect_bytes("full", &data).is_ok());
    }
    #[cfg(unix)]
    #[test]
    fn special_files_are_rejected_without_waiting_for_a_writer() {
        use std::os::unix::ffi::OsStrExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("named-pipe");
        let cpath = std::ffi::CString::new(path.as_os_str().as_bytes()).unwrap();
        assert_eq!(unsafe { libc::mkfifo(cpath.as_ptr(), 0o600) }, 0);
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let _ = tx.send(inspect(&path));
        });
        let result = rx
            .recv_timeout(std::time::Duration::from_secs(2))
            .expect("Inspector blocked on a FIFO");
        assert!(result.unwrap_err().contains("regular file"));
    }
    #[test]
    fn generic_hash_hex_pages_and_filtered_wide_strings_are_read_only() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("sample.bin");
        let bytes = b"hello\0\0A\0l\0p\0h\0a\0\0\0HELLO AGAIN\0";
        std::fs::write(&file, bytes).unwrap();
        let report = inspect(&file).unwrap();
        assert_eq!(report["kind"], "Binary");
        assert_eq!(report["size"], bytes.len());
        assert_eq!(hex(&file, 2, 3).unwrap()["bytes"], json!([108, 108, 111]));
        assert!(hex(&file, bytes.len() as u64 + 1, 3).is_err());
        assert!(hex(&file, 0, 4097).is_err());
        assert_eq!(
            strings(&file, 4, "ALPHA").unwrap()["matches"][0]["encoding"],
            "UTF-16LE"
        );
        assert_eq!(
            strings(&file, 4, "ALPHA").unwrap()["matches"][0]["offset"],
            7
        );
        assert_eq!(
            strings(&file, 4, "hello").unwrap()["matches"]
                .as_array()
                .unwrap()
                .len(),
            2
        );
        assert_eq!(std::fs::read(&file).unwrap(), bytes);
        assert!(strings(&file, 1, "").is_err());
    }
    #[test]
    fn string_results_and_display_lengths_are_bounded() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("strings.bin");
        let mut bytes = vec![b'A'; 1024];
        bytes.push(0);
        for _ in 0..600 {
            bytes.extend_from_slice(b"needle\0");
        }
        std::fs::write(&file, &bytes).unwrap();
        let report = strings(&file, 4, "").unwrap();
        assert_eq!(report["matches"].as_array().unwrap().len(), 500);
        assert_eq!(report["matches"][0]["text"].as_str().unwrap().len(), 256);
        assert_eq!(report["matches"][0]["textTruncated"], true);
        assert_eq!(report["truncated"], true);
        let sparse = dir.path().join("large.bin");
        File::create(&sparse)
            .unwrap()
            .set_len(MAX_FILE as u64 + 1)
            .unwrap();
        assert!(inspect(&sparse).unwrap_err().contains("128 MiB"));
        assert_eq!(
            hex(&sparse, MAX_FILE as u64, 1).unwrap()["bytes"],
            json!([0])
        );
    }
    #[test]
    fn an_exact_import_cap_still_reports_truncation() {
        let mut data = fixture(true);
        data.resize(0x22000, 0);
        let section = 0x98 + 240;
        w32(&mut data, section + 8, 0x20000);
        w32(&mut data, section + 16, 0x20000);
        w32(&mut data, 0x98 + 56, 0x23000);
        set_directory(&mut data, true, 1, 0x1100, 40);
        w32(&mut data, 0x300, 0x2000);
        w32(&mut data, 0x30c, 0x1140);
        w32(&mut data, 0x310, 0x2000);
        data[0x340..0x34d].copy_from_slice(b"KERNEL32.dll\0");
        for i in 0..MAX_SYMBOLS {
            w64(&mut data, 0x1200 + i * 8, (1u64 << 63) | 12);
        }
        let report = inspect_bytes("many imports", &data).unwrap();
        assert_eq!(
            report["imports"][0]["symbols"].as_array().unwrap().len(),
            MAX_SYMBOLS
        );
        assert!(report["warnings"]
            .to_string()
            .contains("Import symbols limited to 8192"));
    }
    #[test]
    fn large_sections_disclose_sampled_entropy_and_metadata_controls_are_visible() {
        let mut data = fixture(true);
        data.resize(2 * ENTROPY_SAMPLE + 0x200, 0x42);
        data[0x200..].fill(0x42);
        let section = 0x98 + 240;
        w32(&mut data, section + 8, (2 * ENTROPY_SAMPLE) as u32);
        w32(&mut data, section + 16, (2 * ENTROPY_SAMPLE) as u32);
        w32(&mut data, 0x98 + 56, 0x210000);
        let report = inspect_bytes("sampled", &data).unwrap();
        assert_eq!(report["sections"][0]["entropyScope"], "Uniform byte sample");
        assert_eq!(report["sections"][0]["entropySampleBytes"], ENTROPY_SAMPLE);
        assert_eq!(report["sections"][0]["entropy"], 0.0);
        assert!(report["warnings"].to_string().contains("uniformly spaced"));
        assert_eq!(
            metadata_text(b"normal\r\n\x1b"),
            r"normal\u{000D}\u{000A}\u{001B}"
        );
        assert_eq!(metadata_text("a\u{202e}b".as_bytes()), r"a\u{202E}b");
    }
}
