import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertUcUrl,
  attachmentIdFromUrl,
  forumSlugFromInput,
  forumUrl,
  normalizeThreadInput,
  normalizeUcUrl,
  postIdFromUrl,
  postUrl,
  threadIdFromUrl,
  threadPageUrl,
} from '../src/site/urls.js';

const THREAD = 'https://www.unknowncheats.me/forum/general-coding-and-programming/1234567-how-to-make-a-esp.html';

test('normalises bare thread ids', () => {
  assert.equal(normalizeThreadInput('1234567'), 'https://www.unknowncheats.me/forum/showthread.php?t=1234567');
  assert.equal(normalizeThreadInput(THREAD), THREAD);
  assert.equal(
    normalizeThreadInput('general-coding-and-programming/1234567-how-to-make-a-esp.html'),
    THREAD,
  );
});

test('rejects non-UC hosts and bad schemes', () => {
  assert.throws(() => assertUcUrl('https://example.com/forum/'), /Blocked host/);
  assert.throws(() => assertUcUrl('file:///etc/passwd'), /Blocked URL scheme/);
  assert.throws(() => assertUcUrl('not a url'), /Not a valid URL/);
  assert.equal(assertUcUrl('http://unknowncheats.me/forum/').protocol, 'https:');
});

test('builds paginated thread URLs', () => {
  assert.equal(threadPageUrl(THREAD, 1), THREAD);
  assert.equal(threadPageUrl(THREAD, 3), THREAD.replace('.html', '-3.html'));
  assert.equal(
    threadPageUrl('https://www.unknowncheats.me/forum/showthread.php?t=42', 2),
    'https://www.unknowncheats.me/forum/showthread.php?t=42&page=2',
  );
});

test('extracts ids from urls', () => {
  assert.equal(threadIdFromUrl(THREAD), '1234567');
  assert.equal(threadIdFromUrl('https://www.unknowncheats.me/forum/showthread.php?t=99'), '99');
  assert.equal(postIdFromUrl('https://www.unknowncheats.me/forum/showthread.php?p=555#post555'), '555');
  assert.equal(postIdFromUrl(THREAD.replace('.html', '-post777.html#post777')), '777');
  assert.equal(attachmentIdFromUrl('attachment.php?attachmentid=42&d=1'), '42');
  assert.equal(attachmentIdFromUrl('/forum/attachments/forum/42d1700000000-file.zip'), '42');
});

test('forum slugs and listings', () => {
  assert.equal(forumSlugFromInput('anti-cheat-bypass'), 'anti-cheat-bypass');
  assert.equal(
    forumSlugFromInput('https://www.unknowncheats.me/forum/anti-cheat-bypass/'),
    'anti-cheat-bypass',
  );
  assert.equal(
    forumSlugFromInput('https://www.unknowncheats.me/forum/anti-cheat-bypass/index2.html'),
    'anti-cheat-bypass',
  );
  assert.equal(
    normalizeUcUrl('showthread.php?t=42', THREAD),
    'https://www.unknowncheats.me/forum/showthread.php?t=42',
  );
  assert.equal(forumUrl('anti-cheat-bypass'), 'https://www.unknowncheats.me/forum/anti-cheat-bypass/');
  assert.equal(
    forumUrl('anti-cheat-bypass', 2),
    'https://www.unknowncheats.me/forum/anti-cheat-bypass/index2.html',
  );
  assert.throws(() => forumSlugFromInput('../../etc'), /Not a forum slug/);
  assert.equal(postUrl('42'), 'https://www.unknowncheats.me/forum/showpost.php?p=42');
});

