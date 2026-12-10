import test from 'node:test';
import assert from 'node:assert/strict';
import { DownloadQueue } from '../src/net/download-queue.js';
import { downloadFailure } from '../src/net/download-response.js';
import { DownloadCooldownError } from '../src/errors.js';

function clock(interval = 21_000) {
  let now = 0;
  const waits: number[] = [];
  const queue = new DownloadQueue(interval, () => now, async (ms, signal) => {
    signal.throwIfAborted(); waits.push(ms); now += ms;
  });
  return { queue, waits, now: () => now };
}

test('concurrent downloads are serialized with a 21 second gap', async () => {
  const c = clock(); const starts: number[] = [];
  const run = () => c.queue.run(async () => { starts.push(c.now()); await Promise.resolve(); return starts.length; });
  assert.deepEqual(await Promise.all([run(), run(), run()]), [1, 2, 3]);
  assert.deepEqual(starts, [0, 21_000, 42_000]);
});

test('honors the forum wait and retries at most twice without poisoning the queue', async () => {
  const c = clock(); let attempts = 0;
  const result = await c.queue.run(async () => {
    attempts++;
    if (attempts === 1) throw downloadFailure(200, '<h1>Slow Down!</h1><p>You must wait 11 seconds before you may download another file.</p>');
    if (attempts === 2) throw new DownloadCooldownError(40_000);
    return 'saved';
  });
  assert.equal(result, 'saved'); assert.deepEqual(c.waits, [21_000, 41_000]);
  let rejected = 0;
  await assert.rejects(c.queue.run(async () => { rejected++; throw new DownloadCooldownError(1000); }), /cooldown/);
  assert.equal(rejected, 3);
  assert.equal(await c.queue.run(async () => 'next'), 'next');
});

test('does not retry permission, verification or long account restrictions', async () => {
  const c = clock(); let attempts = 0;
  await assert.rejects(c.queue.run(async () => { attempts++; throw downloadFailure(403, '<title>Access denied</title>'); }), /HTTP 403/);
  assert.equal(attempts, 1);
  await assert.rejects(c.queue.run(async () => { attempts++; throw new DownloadCooldownError(300_000); }), /300 seconds/);
  assert.equal(attempts, 2);
  assert.match(downloadFailure(200, '<title>Just a moment</title>').message, /verification/);
  assert.equal((downloadFailure(429, '', '30') as DownloadCooldownError).retryAfterMs, 30_000);
});

test('cancels a cooldown wait without starting another download', async () => {
  let startedWait!: () => void;
  const waiting = new Promise<void>(resolve => { startedWait = resolve; });
  const queue = new DownloadQueue(21_000, () => 0, async (_, signal) => {
    startedWait();
    await new Promise<void>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  });
  await queue.run(async () => 'first');
  const controller = new AbortController(); let started = false;
  const pending = queue.run(async () => { started = true; }, controller.signal);
  await waiting; controller.abort();
  await assert.rejects(pending); assert.equal(started, false); queue.close();
});
