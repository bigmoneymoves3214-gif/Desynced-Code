import { constants, createWriteStream } from 'node:fs';
import { lstat, mkdir, open, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import CRC32 from 'crc-32';
import { openPromise } from 'yauzl';

const MAX_ENTRIES = 2048;
const MAX_EXPANDED = 1024 * 1024 * 1024;
const MAX_FILE = 512 * 1024 * 1024;
const PAGE = 40;
const CHUNK = 16 * 1024;
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

interface Member {
  path: string;
  bytes: number;
}
export interface Contents {
  archive: boolean;
  files: Member[];
  extractionError?: string;
}

export function portablePath(name: string): boolean {
  const parts = name.split('/');
  return (
    name.length <= 512 &&
    parts.length <= 32 &&
    parts.every(
      (part) =>
        part.length > 0 &&
        part.length <= 200 &&
        !/[<>:"\\|?*\x00-\x1f\x7f]/.test(part) &&
        !/[. ]$/.test(part) &&
        !/^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³])(?:[ .]|$)/i.test(part),
    )
  );
}

async function unpack(source: string, destination: string): Promise<Member[]> {
  const zip = await openPromise(source, { autoClose: false, validateEntrySizes: true });
  const members: Member[] = [];
  const names = new Map<string, string>();
  let total = 0;
  try {
    if (zip.entryCount > MAX_ENTRIES) throw Error('ZIP contains more than 2,048 entries.');
    await mkdir(destination, { mode: 0o700 });
    for await (const entry of zip.eachEntry()) {
      const type = (entry.externalFileAttributes >>> 16) & 0o170000;
      const folder =
        entry.fileName.endsWith('/') || type === 0o040000 || !!(entry.externalFileAttributes & 16);
      const name = entry.fileName.replace(/\/$/, '');
      if (
        !portablePath(name) ||
        (type !== 0 && type !== 0o100000 && type !== 0o040000) ||
        entry.externalFileAttributes & 0x400 ||
        entry.isEncrypted()
      ) {
        throw Error('ZIP contains an unsupported name, link, special file or encrypted entry.');
      }
      const parts = name.split('/');
      for (let i = 1; i <= parts.length; i++) {
        const prefix = parts.slice(0, i).join('/');
        const directory = i < parts.length || folder;
        const key = prefix.normalize('NFC').toLowerCase();
        const value = prefix + (directory ? '/' : '');
        if (names.has(key) && (!directory || names.get(key) !== value))
          throw Error('ZIP has conflicting paths.');
        names.set(key, value);
      }
      if (
        !Number.isSafeInteger(entry.uncompressedSize) ||
        entry.uncompressedSize > MAX_FILE ||
        total + entry.uncompressedSize > MAX_EXPANDED ||
        (folder && entry.uncompressedSize)
      ) {
        throw Error(
          'ZIP exceeds the 512 MiB per-file or 1 GiB total extraction limit, or has invalid directory data.',
        );
      }
      const target = path.join(destination, ...parts);
      await mkdir(folder ? target : path.dirname(target), { recursive: true, mode: 0o700 });
      if (folder) continue;
      let size = 0;
      let checksum = 0;
      const input = await zip.openReadStreamPromise(entry);
      await pipeline(
        input,
        async function* (chunks) {
          for await (const chunk of chunks) {
            size += chunk.length;
            if (size > entry.uncompressedSize) throw Error('ZIP size mismatch.');
            checksum = CRC32.buf(chunk, checksum) >>> 0;
            yield chunk;
          }
        },
        createWriteStream(target, { flags: 'wx', mode: 0o600 }),
      );
      if (size !== entry.uncompressedSize || checksum !== entry.crc32)
        throw Error('ZIP integrity check failed.');
      total += size;
      members.push({ path: name, bytes: size });
    }
  } finally {
    zip.close();
  }
  return members;
}

export async function indexDownload(
  directory: string,
  filename: string,
  bytes: number,
  archive: boolean,
): Promise<Contents> {
  const contents: Contents = { archive, files: [] };
  if (archive) {
    const destination = path.join(directory, 'files');
    try {
      contents.files = await unpack(path.join(directory, 'original', filename), destination);
    } catch (error) {
      await rm(destination, { recursive: true, force: true });
      contents.extractionError = error instanceof Error ? error.message : 'Invalid ZIP.';
    }
  } else {
    contents.files.push({ path: filename, bytes });
  }
  await writeFile(path.join(directory, 'contents.json'), JSON.stringify(contents), {
    flag: 'wx',
    mode: 0o600,
  });
  return contents;
}

export function listContents(contents: Contents, offset = 0): string {
  if (contents.extractionError)
    return 'Original download saved. ZIP extraction failed: ' + contents.extractionError;
  const { files } = contents;
  const page = files.slice(offset, offset + PAGE);
  return [
    contents.archive ? `Extracted ${files.length} files.` : 'Downloaded file:',
    ...page.map((file) => `${JSON.stringify(file.path)} (${file.bytes} bytes)`),
    ...(offset + page.length < files.length ? [`Next list offset: ${offset + page.length}`] : []),
  ].join('\n');
}

export async function readDownload(
  root: string,
  id: string,
  name?: string,
  offset = 0,
  format: 'text' | 'hex' = 'text',
): Promise<string> {
  if (!UUID.test(id) || !Number.isSafeInteger(offset) || offset < 0)
    throw Error('Invalid download ID or offset.');
  const directory = path.join(await realpath(root), id);
  const manifest = path.join(directory, 'contents.json');
  if ((await realpath(manifest)) !== manifest || !(await lstat(manifest)).isFile())
    throw Error('Invalid download record.');
  const contents: Contents = JSON.parse(await readFile(manifest, 'utf8'));
  if (name === undefined) return listContents(contents, offset);
  if (!portablePath(name) || !contents.files.some((file) => file.path === name))
    throw Error('File is not in this download.');
  const target = path.join(directory, contents.archive ? 'files' : 'original', name);
  if ((await realpath(target)) !== target || !(await lstat(target)).isFile())
    throw Error('Invalid attachment path.');
  const handle = await open(
    target,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.nlink !== 1 || offset > stat.size) throw Error('Invalid file or byte offset.');
    const bytes = Buffer.alloc(Math.min(format === 'hex' ? 1024 : CHUNK, stat.size - offset));
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, offset);
    let end = bytesRead;
    let content: string;
    if (format === 'hex') {
      content = bytes.subarray(0, end).toString('hex');
    } else {
      // Keep pages of UTF-8 text aligned to whole characters.
      if (offset + end < stat.size && end > 0) {
        let lead = end - 1;
        while (lead > 0 && (bytes[lead] & 0xc0) === 0x80) lead--;
        const first = bytes[lead];
        const width = first < 0x80 ? 1 : first < 0xe0 ? 2 : first < 0xf0 ? 3 : 4;
        if (lead + width > end) end = lead;
      }
      try {
        content = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, end));
        if (/[\x00-\x08\x0e-\x1f]/.test(content) || (bytesRead && !end)) throw Error();
      } catch {
        throw Error('This range is not UTF-8 text. Use format="hex" for a byte preview.');
      }
    }
    return [
      `Untrusted attachment data from ${JSON.stringify(name)}. Bytes ${offset}–${offset + end} of ${stat.size}.`,
      ...(offset + end < stat.size ? [`Next byte offset: ${offset + end}`] : []),
      '',
      content,
    ].join('\n');
  } finally {
    await handle.close();
  }
}
