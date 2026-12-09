import * as cheerio from 'cheerio';
import { normalizeUcUrl, threadIdFromUrl } from '../urls.js';
import type { ThreadSummary } from './forum.js';

export function extractSecurityToken(html: string): string | undefined {
  const $ = cheerio.load(html);
  const input = $('input[name="securitytoken"]').first().attr('value');
  if (input) return input;
  const script = /SECURITYTOKEN\s*=\s*["']([^"']+)["']/.exec(html);
  if (script?.[1]) return script[1];
  const meta = /name="securitytoken"\s+value="([^"]+)"/i.exec(html);
  return meta?.[1];
}

export function extractSearchId(html: string): string | undefined {
  const $ = cheerio.load(html);
  const input = $('input[name="searchid"]').first().attr('value');
  if (input) return input;
  const match = /[?&]searchid=(\d+)/.exec(html);
  return match?.[1];
}

export function extractErrorMessage(html: string): string | undefined {
  const $ = cheerio.load(html);
  const direct = $('.standard_error, .errorwrap, #error, .blockrow .error').first().text().trim();
  if (direct) return direct.replace(/\s+/g, ' ').slice(0, 400);
  const body = $('body').text();
  if (/Sorry - no matches|No results found|nothing matched/i.test(body)) return undefined;
  const permission = /You are not logged in or you do not have permission[^.]*\./.exec(body);
  return permission?.[0];
}

export function isNoResults(html: string): boolean {
  return /Sorry - no matches|No results found|nothing matched|Your search did not match/i.test(html);
}

/**
 * Fallback for search result pages whose markup differs from normal thread
 * listings: collect every link that points at a thread and de-duplicate.
 */
export function parseSearchResults(html: string, url: string): ThreadSummary[] {
  const $ = cheerio.load(html);
  const scope = $('#threadslist').length
    ? $('#threadslist')
    : $('.searchresults').length
      ? $('.searchresults')
      : $('#searchbits').length
        ? $('#searchbits')
        : $('body');
  const results: ThreadSummary[] = [];
  const seen = new Set<string>();
  scope.find('a[href]').each((_, anchor) => {
    const href = $(anchor).attr('href') ?? '';
    const absolute = normalizeUcUrl(href, url);
    if (!absolute) return;
    const id = threadIdFromUrl(absolute);
    if (!id || seen.has(id)) return;
    const title = $(anchor).text().replace(/\s+/g, ' ').trim();
    if (!title || title.length < 4) return;
    if (/^(go to|last post|view first unread|first unread|reply|tags?)\b/i.test(title)) return;
    if (!/(?:showthread\.php\?t=|\/\d+-[^/]+\.html)/.test(absolute)) return;
    seen.add(id);
    results.push({ id, title, url: absolute, replies: 0, views: 0, sticky: false, pageCount: 1 });
  });
  return results;
}

