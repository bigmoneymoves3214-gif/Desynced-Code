import test from 'node:test';
import assert from 'node:assert/strict';
import { isAttachmentURL, isForumRead } from '../src/net/regular-chrome.js';
import { extractDownloadLink } from '../src/site/client.js';

const base = 'https://www.unknowncheats.me/forum/downloads.php?do=file&id=77';
const button = base + '&act=down&actionhash=fixture-fresh-hash';

test('Downloads buttons accept the combined file/down action and hash without opening other actions', () => {
  for (const suffix of [
    '?do=file&id=77&act=down&actionhash=fixture-fresh-hash',
    '?act=down&id=77', '?do=download&id=77', '?do=down&id=77&s=fixture',
  ]) assert(isAttachmentURL(new URL(base.split('?')[0] + suffix)), suffix);
  assert(isForumRead(base));
  assert(!isForumRead(button), 'download actions must not be navigated as read pages');
  for (const suffix of [
    '?do=file&id=77', '?do=delete&id=77&act=down', '?do=file&id=77&act=delete',
    '?do=download&id=77&id=88', '?do=download&id=77&do=delete',
    '?do=download&id=77&redirect=https://example.org', '?do=download&id=not-a-number',
  ]) assert(!isAttachmentURL(new URL(base.split('?')[0] + suffix)), suffix);
  for (const url of [button.replace('www.unknowncheats.me', 'example.org'), button.replace('https://', 'https://user@'), button.replace('/forum/', ':8443/forum/')]) {
    assert(!isAttachmentURL(new URL(url)), url);
  }
});

test('Download-button parsing decodes HTML, skips unrelated files and rejects unsafe destinations', () => {
  const html = `<a href='https://example.org/downloads.php?do=download&id=77'>Other site</a>
    <a href='downloads.php?do=file&id=88&act=down'>Other file</a>
    <a href='attachment.php?attachmentid=77'>Screenshot</a>
    <a href='downloads.php?do=delete&id=77&act=down'>Delete</a>
    <a href='downloads.php?do=file&#38;id=77&amp;act=down&amp;actionhash=fixture-fresh-hash'>Download</a>`;
  assert.equal(extractDownloadLink(html, base, '77'), button);
  assert.equal(extractDownloadLink(`<a href='http://unknowncheats.me/forum/downloads.php?do=download&id=77'>Download</a>`, base, '77'), base.replace('do=file', 'do=download'));
  assert.equal(extractDownloadLink('<p>File unavailable</p>', base, '77'), undefined);
  assert.equal(extractDownloadLink(`<a href='https://user@www.unknowncheats.me/forum/downloads.php?do=download&id=77'>Download</a>`, base, '77'), undefined);
});
