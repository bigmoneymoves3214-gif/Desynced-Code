import path from 'node:path';

export type FileCategory =
  | 'archive'
  | 'executable'
  | 'script'
  | 'installer'
  | 'document'
  | 'image'
  | 'binary'
  | 'unknown';

const EXECUTABLE_EXT = new Set(['exe', 'dll', 'sys', 'scr', 'com', 'ocx', 'cpl', 'drv', 'so', 'dylib', 'elf']);
const SCRIPT_EXT = new Set(['bat', 'cmd', 'ps1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'hta', 'sh', 'bash', 'py', 'rb', 'pl', 'lua']);
const INSTALLER_EXT = new Set(['msi', 'msix', 'appx', 'dmg', 'pkg', 'deb', 'rpm', 'apk', 'jar']);
const ARCHIVE_EXT = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'cab', 'iso']);
const DOCUMENT_EXT = new Set(['pdf', 'txt', 'md', 'doc', 'docx', 'rtf', 'csv', 'json', 'xml', 'html', 'htm', 'log']);
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'ico', 'svg']);

export function extensionOf(name: string): string {
  return path.extname(name).replace('.', '').toLowerCase();
}

export function filenameFromDisposition(header?: string): string | undefined {
  if (!header) return undefined;
  const encoded = /(?:^|;)\s*filename\*=UTF-8'[^']*'([^;]+)/i.exec(header);
  if (encoded) {
    try { return sanitizeFilename(decodeURIComponent(encoded[1].trim())); } catch { /* Try the plain name. */ }
  }
  const plain = /(?:^|;)\s*filename\s*=\s*(?:"([^"]*)"|([^;]*))/i.exec(header);
  return plain ? sanitizeFilename((plain[1] ?? plain[2]).trim()) : undefined;
}

/**
 * Makes an attacker-controlled filename safe to join onto a download directory:
 * no separators, no traversal, no control characters, bounded length.
 */
export function sanitizeFilename(input: string, fallback = 'download.bin'): string {
  let name = (input || '').replace(/\\/g, '/').split('/').pop() ?? '';
  name = name.replace(/[\u0000-\u001f\u007f]/g, '').replace(/[<>:"|?*]/g, '_');
  name = name.replace(/\s+/g, ' ').trim();
  name = name.replace(/^\.+/, '');
  if (!name) return fallback;
  const ext = path.extname(name);
  if (name.length > 120) {
    const stem = name.slice(0, Math.max(1, 120 - ext.length - 1)).trimEnd();
    name = stem + ext;
  }
  if (!name || name === '.' || name === '..') return fallback;
  return name;
}

export function sniffType(buffer: Buffer): string | undefined {
  const head = buffer.subarray(0, 512);
  const ascii = head.toString('latin1');
  if (head.length >= 2 && head[0] === 0x4d && head[1] === 0x5a) return 'Windows PE executable';
  if (head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b && ((head[2] === 0x03 && head[3] === 0x04) || (head[2] === 0x05 && head[3] === 0x06))) return 'ZIP archive';
  if (ascii.startsWith('Rar!')) return 'RAR archive';
  if (head.length >= 4 && head[0] === 0x37 && head[1] === 0x7a && head[2] === 0xbc && head[3] === 0xaf) return '7-Zip archive';
  if (ascii.startsWith('%PDF')) return 'PDF document';
  if (head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'PNG image';
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'JPEG image';
  if (ascii.startsWith('GIF8')) return 'GIF image';
  if (head.length >= 2 && head[0] === 0x1f && head[1] === 0x8b) return 'gzip archive';
  if (head.length >= 4 && head[0] === 0x7f && head[1] === 0x45 && head[2] === 0x4c && head[3] === 0x46) return 'ELF executable';
  if (ascii.slice(257, 262) === 'ustar') return 'tar archive';
  if (head.length >= 4) {
    const magic = head.readUInt32BE(0);
    if (magic === 0xfeedface || magic === 0xfeedfacf || magic === 0xcefaedfe || magic === 0xcffaedfe) {
      return 'Mach-O executable';
    }
  }
  return undefined;
}

export function classifyFile(name: string, sniffed?: string): { category: FileCategory; dangerous: boolean } {
  const ext = extensionOf(name);
  if (sniffed === 'Windows PE executable' || sniffed === 'ELF executable' || sniffed === 'Mach-O executable') {
    return { category: 'executable', dangerous: true };
  }
  if (EXECUTABLE_EXT.has(ext)) return { category: 'executable', dangerous: true };
  if (SCRIPT_EXT.has(ext)) return { category: 'script', dangerous: true };
  if (INSTALLER_EXT.has(ext)) return { category: 'installer', dangerous: true };
  if (ARCHIVE_EXT.has(ext) || sniffed?.includes('archive')) return { category: 'archive', dangerous: false };
  if (IMAGE_EXT.has(ext) || sniffed?.includes('image')) return { category: 'image', dangerous: false };
  if (DOCUMENT_EXT.has(ext) || sniffed === 'PDF document') return { category: 'document', dangerous: false };
  return { category: 'binary', dangerous: false };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

