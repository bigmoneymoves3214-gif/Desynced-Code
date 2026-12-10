import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/server.js';
import { projectZip } from './fixtures/archive.js';
import { readDownload } from '../src/site/download-contents.js';
import test from 'node:test';
import { DownloadQueue } from '../src/net/download-queue.js';
import { DownloadCooldownError } from '../src/errors.js';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { isForumRead } from '../src/net/regular-chrome.js';
import { BrowserSession } from '../src/net/browser.js';
import { UcClient } from '../src/site/client.js';
import { loadConfig } from '../src/config.js';

test('the regular profile is limited to forum reading URLs', () => {
  assert(
    isForumRead(
      'https://www.unknowncheats.me/forum/forumdisplay.php?f=12&page=2',
    ),
  );
  assert(
    isForumRead('https://www.unknowncheats.me/forum/technical/123-title.html'),
  );
  for (const url of [
    'https://example.org/forum/',
    'https://www.unknowncheats.me/forum/private.php',
    'https://www.unknowncheats.me/forum/login.php?do=logout',
    'https://fake@www.unknowncheats.me/forum/',
    'https://www.unknowncheats.me:8000/forum/',
    'https://www.unknowncheats.me/forum/search.php?do=delete',
  ])
    assert(!isForumRead(url));
});

test(
  'reuses an authenticated tab context, reads a forum page, detects logout and leaves other tabs alone',
  { skip: !process.env.DESYNCED_TEST_CHROME },
  async (t) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'desynced-chrome-test-'));
    const profile = path.join(dir, 'test-profile');
    const context = await chromium.launchPersistentContext(profile, {
      channel: 'chrome',
      headless: true,
      args: ['--remote-debugging-port=0'],
    });
    const [port, wsPath] = (
      await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')
    )
      .trim()
      .split(/\r?\n/);
    const attach = chromium.connectOverCDP.bind(chromium);
    const other = await context.newPage();
    let state = 'member';
    let connectionCount = 0;
    let listingReads = 0;
    let signedDownloads = 0;
    let transferState = 'zip';
    let downloadClock = 0;
    const downloadWaits: number[] = [];
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.hostname !== 'www.unknowncheats.me') return route.abort();
      if (url.pathname === '/forum/downloads.php') {
        if (url.searchParams.get('act') === 'down') {
          assert.equal(url.searchParams.get('do'), 'file');
          assert.equal(url.searchParams.get('actionhash'), `fixture-${listingReads}`);
          signedDownloads++;
          if (transferState === 'cooldown') {
            transferState = 'zip';
            return route.fulfill({ contentType: 'text/html', body: '<h1>Slow Down!</h1><p>You must wait 11 seconds before you may download another file.</p>' });
          }
          if (transferState === 'log') return route.fulfill({ contentType: 'text/plain', headers: { 'content-disposition': 'attachment; filename="trace.log"' }, body: '[info] readable log\n' });
          return route.fulfill({ contentType: 'application/zip', body: projectZip });
        }
        if (url.searchParams.get('do') === 'file') {
          listingReads++;
          return route.fulfill({
            contentType: 'text/html',
            body: `<a href='downloads.php?do=file&amp;id=77&amp;act=down&amp;actionhash=fixture-${listingReads}'>Download</a>`,
          });
        }
      }
      if (url.pathname === '/forum/attachments/unavailable.zip') {
        return route.fulfill({
          status: 403,
          contentType: 'text/html',
          body: 'Sign in required',
        });
      }
      if (url.pathname === '/forum/search.php') {
        if (route.request().method() === 'POST') {
          const data = new URLSearchParams(route.request().postData() || '');
          assert.equal(data.get('query'), 'workspace setup');
          assert.equal(data.get('securitytoken'), 'fixture-form-value');
          return route.fulfill({
            contentType: 'text/html',
            body: '<div id="threadslist"><table><tr><td><a href="showthread.php?t=888">Workspace setup</a></td></tr></table></div>',
          });
        }
        return route.fulfill({
          contentType: 'text/html',
          body: '<form action="/forum/search.php"><input name="securitytoken" value="fixture-form-value"></form>',
        });
      }
      const body =
        state === 'member'
          ? '<nav><a href="/forum/login.php?do=logout">Log out</a></nav><h1>Fixture forum</h1>'
          : state === 'guest'
            ? '<input name="vb_login_username">'
             : state === 'verification'
              ? '<title>Just a moment…</title><div id="challenge-stage"></div>'
              : '<h1>Temporarily unavailable</h1>';
      return route.fulfill({ contentType: 'text/html', body });
    });
    t.mock.method(
      chromium,
      'connectOverCDP',
      async (channel: string, options: { noDefaults: boolean }) => {
        connectionCount++;
        assert.equal(channel, 'chrome');
        assert.equal(options.noDefaults, true);
        return attach('ws://127.0.0.1:' + port + wsPath, options);
      },
    );
    const client = new UcClient(
      loadConfig({
        UC_MCP_DATA_DIR: dir,
        UC_CONNECTOR: 'chrome',
        UC_REQUEST_DELAY_MS: '0',
        UC_BROWSER: 'off',
      }),
      new DownloadQueue(0, () => downloadClock, async ms => { downloadWaits.push(ms); downloadClock += ms; }),
    );
    t.after(async () => {
      await client.close();
      await context.close();
      await rm(dir, { recursive: true, force: true });
    });
    // Legacy selections cannot move the built-in connector off regular Chrome.
    await writeFile(path.join(dir, 'browser-choice'), 'separate');
    t.mock.method(BrowserSession, 'open', async () => { throw Error('must never launch a separate profile'); });
    await client.init();
    assert.equal(client.connector, 'chrome');
    assert.equal(await readFile(path.join(dir, 'browser-choice'), 'utf8'), 'chrome');
    const [result, simultaneous] = await Promise.all([
      client.interactiveLogin(500), client.interactiveLogin(500),
    ]);
    assert(result.loggedIn && simultaneous.loggedIn);
    assert.equal(connectionCount, 1);
    await assert.rejects(client.interactiveLogin(500, 'separate'), /configured browser is fixed/);
    await assert.rejects(client.getBrowser(), /will not open a separate/);
    const owned = context.pages().find(p => p.url().includes('unknowncheats.me'))!;
    await owned.close();
    assert.equal((await client.authState(true)).source, 'chrome');
    assert.equal(connectionCount, 1, 'closed owned tab must reuse the approved connection');
    assert.equal(client.cookies.size, 0);
    assert.equal((await client.authState(true)).source, 'chrome');
    assert.match(
      (await client.getPage('https://www.unknowncheats.me/forum/index.php'))
        .html,
      /Fixture forum/,
    );
    const search = await client.search({ query: 'workspace setup' });
    assert.equal(search.source, 'forum-search');
    assert.equal(search.hits[0]?.title, 'Workspace setup');
    const rpc = new Client({ name: 'session-regression', version: '1' });
    const mcp = createServer(client, client.cfg);
    const [local, peer] = InMemoryTransport.createLinkedPair();
    await Promise.all([rpc.connect(local), mcp.connect(peer)]);
    t.after(async () => { await rpc.close(); await mcp.close(); });
    const listing = await rpc.listTools();
    assert(!('browser' in (listing.tools.find(tool => tool.name === 'uc_login')!.inputSchema.properties || {})));
    const status = await rpc.callTool({ name: 'uc_status', arguments: { refresh: true } });
    assert.equal(status.isError, undefined);
    assert.deepEqual(status.structuredContent, { loggedIn: true, connector: 'chrome', authSource: 'chrome' });
    const report = JSON.stringify(status.content);
    assert.match(report, /Session: logged in with regular Chrome/);
    assert.doesNotMatch(report, /cookies|headless|separate profile/i);
    const attachment = await client.download('file:77');
    assert.equal(attachment.via, 'browser');
    assert.equal(attachment.sourceUrl, 'https://www.unknowncheats.me/forum/downloads.php?do=file&id=77');
    assert.equal(signedDownloads, 1);
    for (const target of [
      '77', 'https://unknowncheats.me/forum/downloads.php?do=file&id=77',
      'https://www.unknowncheats.me/forum/downloads.php?do=file&id=77&act=down&actionhash=expired-fixture',
    ]) {
      const result = await rpc.callTool({ name: 'uc_download', arguments: { target } });
      assert.equal(result.isError, undefined, JSON.stringify(result.content));
      const report = JSON.stringify(result.content);
      assert.match(report, /Extracted 3 files/);
      assert.doesNotMatch(report, /actionhash|expired-fixture/);
    }
    assert.equal(signedDownloads, 4);
    assert.equal(listingReads, 4, 'every download resolves a fresh session-bound hash');
    const chrome = (client as unknown as { chrome: { download: (...args: any[]) => Promise<unknown> } }).chrome;
    transferState = 'cooldown';
    // Check actual Chrome HTML-response decoding without sleeping in this fixture.
    await assert.rejects(chrome.download('https://www.unknowncheats.me/forum/downloads.php?do=file&id=77&act=down&actionhash=fixture-4', path.join(dir, 'not-saved'), 1024), (e: unknown) => e instanceof DownloadCooldownError && e.retryAfterMs === 11_000);
    transferState = 'cooldown';
    const beforeRetry = listingReads;
    const recovered = await client.download('file:77');
    assert.equal(recovered.contents.files.length, 3);
    assert.equal(listingReads, beforeRetry + 2, 'cooldown retry refreshes the signed button');
    assert.deepEqual(downloadWaits, [12_000], 'waits the advertised 11 seconds plus a margin');
    transferState = 'log';
    const logFile = await client.download('file:77');
    assert.equal(logFile.filename, 'trace.log');
    assert.equal(logFile.category, 'document');
    assert.match(await readDownload(client.cfg.downloadDir, logFile.downloadId, 'trace.log'), /readable log/);
    transferState = 'zip';

    assert.equal(attachment.contents.files.length, 3);
    assert.match(
      await readDownload(
        loadConfig({ UC_MCP_DATA_DIR: dir }).downloadDir,
        attachment.downloadId,
        'source/hello.txt',
      ),
      /Hello from the archive/,
    );
    await assert.rejects(
      client.download(
        'https://www.unknowncheats.me/forum/attachments/unavailable.zip',
      ),
      /HTTP 403/,
    );
    await assert.rejects(
      client.download('file:77', { maxBytes: 10 }),
      /configured download limit/,
    );
    assert.equal(other.url(), 'about:blank');
    state = 'guest';
    assert.deepEqual(await client.authState(true), {
      loggedIn: false,
      source: 'guest',
    });
    const loginPage = context.pages().find(p => p.url().includes('unknowncheats.me'))!;
    await loginPage.locator('input[name=vb_login_username]').fill('unfinished login');
    assert.equal((await client.authState(true)).source, 'guest');
    assert.equal(await loginPage.locator('input[name=vb_login_username]').inputValue(), 'unfinished login');
    await loginPage.locator('input[name=vb_login_username]').fill('');
    state = 'member';
    assert.equal((await client.authState(true)).source, 'chrome', 'detect login completed in another tab');
    state = 'verification';
    await context.pages().find(p => p.url().includes('unknowncheats.me'))!.reload();
    assert.deepEqual(await client.authState(true), { loggedIn: false, source: 'verification' });
    const challenge = context.pages().find(p => p.url().includes('unknowncheats.me'))!;
    await challenge.evaluate(() => { document.body.dataset.preserve = 'verification'; });
    await client.authState(true);
    assert.equal(await challenge.evaluate(() => document.body.dataset.preserve), 'verification');
    state = 'unknown';
    await context.pages().find(p => p.url().includes('unknowncheats.me'))!.reload();
    const maintenancePage = (client as unknown as { chrome: { page: import('playwright').Page } }).chrome.page;
    await maintenancePage.locator('h1').filter({ hasText: 'Temporarily unavailable' }).waitFor();
    const failedRefresh = t.mock.method(maintenancePage, 'goto', async () => { throw Error('net::ERR_ABORTED'); });
    assert.deepEqual(await client.authState(true), {
      loggedIn: false,
      source: 'unavailable',
    });
    failedRefresh.mock.restore();
    const unavailable = await rpc.callTool({name:'uc_login',arguments:{timeout_seconds:30}});
    assert.equal(unavailable.isError, true);
    assert.match(JSON.stringify(unavailable.content), /temporarily unavailable/);
    assert.doesNotMatch(JSON.stringify(unavailable.content), /timeout|sign in there/);
  },
);

test('a failed Chrome attach is shared and never falls back to a new profile', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'desynced-chrome-failure-'));
  const client = new UcClient(loadConfig({UC_MCP_DATA_DIR: dir, UC_CONNECTOR: 'chrome'}));
  let attempts = 0;
  t.mock.method(chromium, 'connectOverCDP', async () => { attempts++; throw Error('connection unavailable'); });
  t.mock.method(BrowserSession, 'open', async () => { throw Error('unexpected separate browser'); });
  t.after(async () => { await client.close(); await rm(dir, {recursive:true,force:true}); });
  await client.init();
  const results = await Promise.allSettled([client.authState(), client.authState()]);
  assert(results.every(result => result.status === 'rejected'));
  await assert.rejects(client.authState(), /Chrome connection is unavailable/);
  assert.equal(attempts, 1, 'automatic retries must not repeatedly trigger approval');
  await assert.rejects(client.interactiveLogin(), /Chrome connection is unavailable/);
  assert.equal(attempts, 2, 'explicit Connect Chrome can retry immediately');
  assert.equal(client.connector, 'chrome');
});
