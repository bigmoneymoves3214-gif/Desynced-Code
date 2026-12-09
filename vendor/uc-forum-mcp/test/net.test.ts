import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CookieStore, domainMatches } from '../src/net/cookies.js';
import { decodeBody, looksLikeChallenge, looksLikeChallengeHtml, looksLikeLoginWall } from '../src/net/http.js';

const UC = 'https://www.unknowncheats.me/forum/index.php';

test('cookie headers are scoped by domain, path and expiry', () => {
  const store = new CookieStore();
  store.addFromHeader('bb_userid=42; bb_password=secret');
  assert.equal(store.hasSession(), true);
  assert.equal(store.header(UC), 'bb_userid=42; bb_password=secret');
  assert.equal(store.header('https://example.com/'), '');

  store.mergeSetCookie(['bb_lastvisit=1700000000; path=/; expires=Wed, 01 Jan 2031 00:00:00 GMT'], UC);
  assert.match(store.header(UC), /bb_lastvisit=1700000000/);

  store.mergeSetCookie(['scoped=1; path=/forum/members/'], UC);
  assert.match(store.header('https://www.unknowncheats.me/forum/members/99.html'), /scoped=1/);
  assert.equal(
    store.header('https://www.unknowncheats.me/forum/attachments/'),
    'bb_userid=42; bb_password=secret; bb_lastvisit=1700000000',
    'path scoping',
  );

  store.mergeSetCookie(['bb_lastvisit=; Max-Age=0'], UC);
  assert.equal(store.header(UC).includes('bb_lastvisit'), false);
});

test('loads netscape cookie files including httpOnly lines', () => {
  const store = new CookieStore();
  const loaded = store.loadNetscape(
    [
      '# Netscape HTTP Cookie File',
      "#HttpOnly_.unknowncheats.me\tTRUE\t/\tTRUE\t2000000000\tbb_userid\t7",
      '.unknowncheats.me\tTRUE\t/\tTRUE\t2000000000\tbb_password\thash',
      'example.com\tFALSE\t/\tFALSE\t2000000000\tother\t1',
    ].join('\n'),
  );
  assert.equal(loaded, true);
  assert.equal(store.hasSession(), true);
  assert.match(store.header(UC), /bb_password=hash/);
  assert.equal(store.header(UC).includes('other='), false);
});

test('persists cookies with owner-only permissions', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'uc-mcp-cookie-'));
  const file = path.join(dir, 'nested', 'cookies.json');
  const store = new CookieStore();
  store.addFromHeader('bb_userid=1');
  await store.persist(file);
  // Replacement must preserve the same protections, not just first creation.
  await store.persist(file);
  if (process.platform === 'win32') {
    const script = "$ErrorActionPreference='Stop';$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value;$acl=Get-Acl -LiteralPath $env:UC_COOKIE_TEST_PATH;$allowed=@($acl.Access|Where-Object {$_.AccessControlType -eq 'Allow'}|ForEach-Object {$_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value});@{owner=$sid;protected=$acl.AreAccessRulesProtected;allowed=$allowed}|ConvertTo-Json -Compress";
    const env: NodeJS.ProcessEnv = { ...process.env, UC_COOKIE_TEST_PATH: file };
    for (const key of Object.keys(env)) if (key.toLowerCase() === 'psmodulepath') delete env[key];
    const result = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
      env, encoding: 'utf8', windowsHide: true, timeout: 15000,
    }));
    assert.equal(result.protected, true);
    assert.deepEqual(result.allowed, [result.owner]);
  } else {
    const mode = (await stat(file)).mode & 0o777;
    assert.equal(mode, 0o600);
  }
  const reloaded = new CookieStore();
  assert.equal(await reloaded.loadFile(file), true);
  assert.equal(reloaded.hasSession(), true);
  const raw = JSON.parse(await readFile(file, 'utf8')) as { cookies: Array<{ name: string }> };
  assert.equal(raw.cookies[0]?.name, 'bb_userid');
});

test('matches cookie domains', () => {
  assert.equal(domainMatches('.unknowncheats.me', 'www.unknowncheats.me'), true);
  assert.equal(domainMatches('unknowncheats.me', 'unknowncheats.me'), true);
  assert.equal(domainMatches('.unknowncheats.me', 'evil-unknowncheats.me'), false);
});

test('detects cloudflare and login pages', () => {
  const headers = new Headers({ 'cf-mitigated': 'challenge' });
  assert.equal(looksLikeChallenge(403, headers, ''), true);
  assert.equal(looksLikeChallenge(403, new Headers(), '<html>Forbidden</html>'), false);
  const challenge = readFileSyncFixture('challenge.html');
  assert.equal(looksLikeChallengeHtml(challenge), true);
  assert.equal(looksLikeChallengeHtml('<html><body>a normal page</body></html>'), false);
  assert.equal(looksLikeLoginWall('You are not logged in or you do not have permission to access this page.'), true);
  assert.equal(looksLikeLoginWall('normal page'), false);
});

test('decodes ISO-8859-1 bodies', () => {
  const body = Buffer.from('caf\u00e9 \u00fcber', 'latin1');
  assert.equal(decodeBody(body, 'text/html; charset=ISO-8859-1'), 'caf\u00e9 \u00fcber');
  assert.equal(decodeBody(Buffer.from('ok', 'utf8'), 'text/html'), 'ok');
});

function readFileSyncFixture(name: string): string {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
}

