import test from 'node:test';
import { DownloadQueue } from '../src/net/download-queue.js';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { loadConfig } from '../src/config.js';
import { UcClient } from '../src/site/client.js';
import { portablePath } from '../src/site/download-contents.js';
import { registerTools } from '../src/tools.js';
import { projectZip, linkedZip } from './fixtures/archive.js';

test('archive paths are portable and confined', () => {
  for (const name of [
    '../other',
    '/outside',
    'docs/../x',
    'C:/temp',
    'dir/file:stream',
    'dir/CON.txt',
    'dir/a.',
    'name\\file',
  ]) {
    assert.equal(portablePath(name), false, name);
  }
  assert(portablePath('src/hello world.cpp'));
});

test('MCP saves downloads, unpacks ZIPs, lists and reads their files after reconnect', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'uc-files-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const config = loadConfig({ UC_MCP_DATA_DIR: root, UC_CONNECTOR: 'separate', UC_BROWSER: 'off', UC_REQUEST_DELAY_MS: '0' });
  let bytes = projectZip;
  t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response(new Uint8Array(bytes), { headers: { 'content-type': 'application/octet-stream' } }),
  );
  async function connect() {
    const uc = new UcClient(config, new DownloadQueue(0));
    await uc.init();
    const server = new McpServer({ name: 'uc-test', version: '1' });
    registerTools(server, uc, config);
    const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
    const mcp = new Client({ name: 'reader', version: '1' });
    await server.connect(serverTransport);
    await mcp.connect(clientTransport);
    t.after(async () => {
      await mcp.close();
      await server.close();
      await uc.close();
    });
    return mcp;
  }
  let mcp = await connect();
  async function call(name: string, args: Record<string, unknown>, error = false) {
    const result = await mcp.callTool({ name, arguments: args });
    assert.equal(!!result.isError, error, JSON.stringify(result.content));
    return (result.content as { text: string }[])[0].text;
  }
  async function download(name: string) {
    const result = await call('uc_download', { target: 'attachment:77', filename: name });
    const id = /Download ID: ([a-f0-9-]+)/.exec(result)![1];
    return { result, id };
  }
  const first = await download('notes.bin'); // ZIP signature, independent of filename.
  assert.match(first.result, /Extracted 3 files/);
  assert.equal(
    await readFile(path.join(config.downloadDir, first.id, 'files/source/hello.txt'), 'utf8'),
    'Hello from the archive.\n',
  );
  await mcp.close();
  mcp = await connect();
  const read = (file?: string, extra = {}, error = false) =>
    call('uc_read_download', { download_id: first.id, file, ...extra }, error);
  assert.match(await read(), /source\/hello.txt/);
  assert.match(await read('README.md'), /Project notes/);
  assert.match(await read('assets/sample.bin', { format: 'hex' }), /0009ff/);
  assert.match(await read('assets/sample.bin', {}, true), /hex/);
  assert.match(await read('../contents.json', {}, true), /not in this download/);
  bytes = Buffer.from('x'.repeat(16383) + '😀end');
  const plain = await download('source.txt');
  const page = await call('uc_read_download', { download_id: plain.id, file: 'source.txt' });
  assert.match(page, /Next byte offset: 16383/);
  assert.match(
    await call('uc_read_download', { download_id: plain.id, file: 'source.txt', offset: 16383 }),
    /😀end/,
  );
  const badCrc = Buffer.from(projectZip);
  const oversized = Buffer.from(projectZip);
  const centralHeader = projectZip.indexOf(Buffer.from([0x50, 0x4b, 1, 2]));
  badCrc.writeUInt32LE(0, centralHeader + 16);
  oversized.writeUInt32LE(513 * 1024 * 1024, centralHeader + 24);
  for (const fixture of [linkedZip, Buffer.from('damaged'), badCrc, oversized]) {
    bytes = fixture;
    const invalid = await download('invalid.zip');
    assert.match(invalid.result, /ZIP extraction failed/);
    assert.deepEqual((await readdir(path.join(config.downloadDir, invalid.id))).sort(), [
      'contents.json',
      'original',
    ]);
  }
});
