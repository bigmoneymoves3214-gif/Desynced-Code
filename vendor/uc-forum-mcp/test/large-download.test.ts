import test from 'node:test';
import { DownloadQueue } from '../src/net/download-queue.js';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import CRC32 from 'crc-32';
import { UcClient } from '../src/site/client.js';
import { loadConfig } from '../src/config.js';
import { readDownload } from '../src/site/download-contents.js';

// A stored ZIP exercises transfer and extraction above the old 64 MiB cap,
// without checking in a binary fixture or making a network request.
function largeZip() {
  const name = Buffer.from('source/large.txt');
  const data = Buffer.alloc(65 * 1024 * 1024, 'x');
  const crc = CRC32.buf(data) >>> 0;
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4);
  local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
  central.writeUInt32LE(crc, 16); central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(data.length, 24); central.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12);
  end.writeUInt32LE(local.length + name.length + data.length, 16);
  return Buffer.concat([local, name, data, central, name, end]);
}

test('streams a 65 MiB Downloads ZIP, extracts it, and reads beyond the old file limit', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'uc-large-'));
  const client = new UcClient(loadConfig({ UC_MCP_DATA_DIR: dir, UC_CONNECTOR: 'separate', UC_BROWSER: 'off', UC_REQUEST_DELAY_MS: '0' }), new DownloadQueue(0));
  t.after(async () => { await client.close(); await rm(dir, { recursive: true, force: true }); });
  await client.init();
  const zip = largeZip();
  t.mock.method(client, 'getPage', async (url: string) => ({ url, via: 'browser' as const, html: '<a href="downloads.php?do=file&amp;id=77&amp;act=down&amp;actionhash=fixture">Download</a>' }));
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    assert.equal(new URL(input).searchParams.get('actionhash'), 'fixture');
    let offset = 0;
    return new Response(new ReadableStream({ pull(controller) {
      if (offset === zip.length) return controller.close();
      const end = Math.min(zip.length, offset + 1024 * 1024);
      controller.enqueue(zip.subarray(offset, end)); offset = end;
    } }), { headers: { 'content-type': 'application/zip', 'content-length': String(zip.length) } });
  });
  const result = await client.download('file:77');
  assert.equal(result.bytes, zip.length);
  assert.equal(result.sha256, createHash('sha256').update(zip).digest('hex'));
  assert.equal(result.contents.extractionError, undefined);
  assert.deepEqual(result.contents.files, [{ path: 'source/large.txt', bytes: 65 * 1024 * 1024 }]);
  assert.equal((await stat(result.path)).size, zip.length);
  assert.match(await readDownload(client.cfg.downloadDir, result.downloadId, 'source/large.txt', 65 * 1024 * 1024 - 4), /xxxx/);
  await assert.rejects(client.download('file:77', { maxBytes: 1024 * 1024 }), /configured limit/);
  assert.deepEqual(await readdir(client.cfg.downloadDir), [result.downloadId], 'failed transfers leave no partial download');
});
