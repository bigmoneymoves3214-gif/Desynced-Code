import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseForumIndex, parseForumListing } from '../src/site/parse/forum.js';
import { parseThreadPage } from '../src/site/parse/thread.js';
import { renderPostHtml } from '../src/site/parse/markup.js';
import {
  extractErrorMessage,
  extractSearchId,
  extractSecurityToken,
  isNoResults,
  parseSearchResults,
} from '../src/site/parse/search.js';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

const LISTING_URL = 'https://www.unknowncheats.me/forum/general-coding-and-programming/';
const THREAD_URL =
  'https://www.unknowncheats.me/forum/general-coding-and-programming/1234567-how-to-make-a-esp.html';

test('parses a forum listing', () => {
  const listing = parseForumListing(fixture('forum-listing.html'), LISTING_URL, 1);
  assert.equal(listing.title, 'General Coding and Programming');
  assert.equal(listing.totalPages, 3);
  assert.equal(listing.threads.length, 2);

  const [sticky, normal] = listing.threads;
  assert.equal(sticky?.id, '1234567');
  assert.equal(sticky?.title, '[Release] How to make a ESP');
  assert.equal(sticky?.prefix, 'Release');
  assert.equal(sticky?.sticky, true);
  assert.equal(sticky?.author, 'cheatdev');
  assert.equal(sticky?.replies, 152);
  assert.equal(sticky?.views, 94_517);
  assert.equal(sticky?.pageCount, 2);
  assert.match(sticky?.date ?? '', /23rd November 2026/);
  assert.equal(sticky?.url, THREAD_URL);
  assert.equal(sticky?.snippet, 'A snippet about writing an ESP overlay');

  assert.equal(normal?.id, '7654321');
  assert.equal(normal?.sticky, false);
  assert.equal(normal?.author, 'reverser');
  assert.equal(normal?.replies, 7);
  assert.equal(normal?.views, 1204);
  assert.equal(normal?.prefix, undefined);
});

test('parses the forum index into unique slugs', () => {
  const forums = parseForumIndex(fixture('forum-index.html'));
  assert.deepEqual(
    forums.map((forum) => forum.slug),
    ['anti-cheat-bypass', 'general-coding-and-programming', 'team-recruitment'],
  );
  assert.equal(forums[1]?.name, 'General Coding and Programming');
});

test('parses a thread page with posts, code and attachments', () => {
  const thread = parseThreadPage(fixture('thread.html'), THREAD_URL, 1);
  assert.equal(thread.id, '1234567');
  assert.equal(thread.title, 'How to make a ESP');
  assert.equal(thread.totalPages, 2);
  assert.equal(thread.posts.length, 2);

  const first = thread.posts[0]!;
  assert.equal(first.id, '1234567');
  assert.equal(first.author, 'cheatdev');
  assert.equal(first.postNumber, 1);
  assert.match(first.date ?? '', /12th November 2026/);
  assert.equal(first.url, `${THREAD_URL.replace('.html', '-post1234567.html')}#post1234567`);
  assert.match(first.markdown, /```(?:c|cpp)?\n#include <Windows\.h>/);
  assert.match(first.markdown, /int main\(\) \{ return 0; \}/);
  assert.equal(first.codeBlocks, 1);
  assert.equal(first.markdown.includes('How do I draw a box?'), false);

  assert.equal(first.attachments.length, 1);
  assert.equal(first.attachments[0]?.id, '98765');
  assert.equal(first.attachments[0]?.name, 'esp.zip');
  assert.equal(first.attachments[0]?.kind, 'file');
  assert.equal(first.attachments[0]?.size, '12.3 KB');
  assert.equal(
    first.attachments[0]?.url,
    'https://www.unknowncheats.me/forum/attachment.php?attachmentid=98765&d=1700000000',
  );

  assert.equal(thread.posts[1]?.attachments[0]?.kind, 'image');
  assert.equal(thread.posts[1]?.attachments[0]?.name, 'shot.png');
  assert.equal(thread.attachments.length, 2);
});

test('drops or keeps quotes on request', () => {
  const withoutQuotes = parseThreadPage(fixture('thread.html'), THREAD_URL, 1, { includeQuotes: false });
  assert.equal(withoutQuotes.posts[0]?.markdown.includes('draw a box'), false);
  const withQuotes = parseThreadPage(fixture('thread.html'), THREAD_URL, 1, { includeQuotes: true });
  assert.equal(withQuotes.posts[0]?.markdown.includes('draw a box'), true);
});

test('honours maxPosts and truncation', () => {
  const limited = parseThreadPage(fixture('thread.html'), THREAD_URL, 1, { maxPosts: 1 });
  assert.equal(limited.posts.length, 1);
  const truncated = parseThreadPage(fixture('thread.html'), THREAD_URL, 1, { maxCharsPerPost: 40 });
  assert.equal(truncated.posts[0]?.truncated, true);
  assert.ok((truncated.posts[0]?.markdown.length ?? 0) <= 200);
});

test('renders links and images as markdown', () => {
  const rendered = renderPostHtml(
    '<p>See <a href="showthread.php?t=42">this thread</a></p>' +
      '<img src="/forum/attachments/f/1d2-shot.png" alt="shot.png" />',
    { baseUrl: THREAD_URL },
  );
  assert.match(rendered.markdown, /\[this thread\]\(https:\/\/www\.unknowncheats\.me\/forum\/showthread\.php\?t=42\)/);
  assert.match(rendered.markdown, /!\[shot\.png\]\(https:\/\/www\.unknowncheats\.me\/forum\/attachments\/f\/1d2-shot\.png\)/);
  assert.deepEqual(rendered.images, ['https://www.unknowncheats.me/forum/attachments/f/1d2-shot.png']);
});

test('falls back to generic search result links', () => {
  const html = fixture('search-results.html');
  const url = 'https://www.unknowncheats.me/forum/search.php';
  assert.equal(parseForumListing(html, url, 1).threads.length, 0);
  const results = parseSearchResults(html, url);
  assert.deepEqual(results.map((result) => result.id).sort(), ['888', '999']);
  assert.equal(
    results.find((result) => result.id === '888')?.url,
    'https://www.unknowncheats.me/forum/showthread.php?t=888',
  );
  assert.equal(results.some((result) => result.title === 'Last Post'), false);
});

test('search helpers read tokens and errors', () => {
  const html =
    '<input type="hidden" name="securitytoken" value="abc123" />' +
    '<input type="hidden" name="searchid" value="777" />' +
    '<div class="standard_error">You must wait 30 seconds between searches.</div>';
  assert.equal(extractSecurityToken(html), 'abc123');
  assert.equal(extractSearchId(html), '777');
  assert.match(extractErrorMessage(html) ?? '', /wait 30 seconds/);
  assert.equal(extractErrorMessage('<div>Sorry - no matches. Please try some different terms.</div>'), undefined);
  assert.equal(isNoResults('<p>Sorry - no matches. Please try again.</p>'), true);
  assert.equal(isNoResults('<p>Results</p>'), false);
});

