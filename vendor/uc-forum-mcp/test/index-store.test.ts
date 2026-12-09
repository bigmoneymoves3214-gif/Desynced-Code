import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ThreadIndex, tokenize, type IndexRecord } from '../src/site/index-store.js';

function record(overrides: Partial<IndexRecord>): IndexRecord {
  return {
    id: '1',
    title: 'Untitled',
    url: 'https://www.unknowncheats.me/forum/general-coding-and-programming/1-untitled.html',
    indexedAt: new Date().toISOString(),
    ...overrides,
  };
}

test('tokenises search queries', () => {
  assert.deepEqual(tokenize('How to make an ESP for the game'), ['make', 'esp', 'game']);
  assert.deepEqual(tokenize('C++ / D3D11 hook'), ['c++', 'd3d11', 'hook']);
  assert.deepEqual(tokenize(''), []);
});

test('adds, persists and reloads thread records', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'uc-mcp-index-'));
  const file = path.join(dir, 'index', 'threads.jsonl');
  const index = new ThreadIndex(file);
  await index.load();
  assert.equal(index.size, 0);

  const added = index.add([
    record({ id: '1', title: 'How to make an ESP', author: 'cheatdev', replies: 12, views: 300 }),
    record({ id: '2', title: 'ESP overlay tutorial', author: 'reverser' }),
    record({ id: '3', title: 'Pattern scanning help' }),
  ]);
  assert.equal(added, 3);
  assert.equal(index.add([record({ id: '1', title: 'How to make an ESP' })]), 0);
  await index.flush();

  const reloaded = new ThreadIndex(file);
  await reloaded.load();
  assert.equal(reloaded.size, 3);

  const hits = reloaded.search('esp', 10);
  assert.equal(hits.length, 2);
  assert.deepEqual(hits.map((hit) => hit.id).sort(), ['1', '2']);

  const multi = reloaded.search('esp overlay', 10);
  assert.equal(multi[0]?.id, '2', 'records matching every term rank first');

  assert.deepEqual(reloaded.search('', 10), []);
  assert.deepEqual(reloaded.search('nothing-matches-this', 10), []);
});

test('search is case insensitive and matches authors', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'uc-mcp-index-'));
  const index = new ThreadIndex(path.join(dir, 'threads.jsonl'));
  index.add([record({ id: '9', title: 'Random thread', author: 'CheatDev' })]);
  assert.equal(index.search('cheatdev', 5).length, 1);
  assert.equal(index.search('RANDOM', 5).length, 1);
});

