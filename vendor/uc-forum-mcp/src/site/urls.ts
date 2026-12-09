import { UcError } from '../errors.js';

export const FORUM_ORIGIN = 'https://www.unknowncheats.me';
export const FORUM_BASE = `${FORUM_ORIGIN}/forum/`;

const HOSTS = new Set(['www.unknowncheats.me', 'unknowncheats.me']);

export function isUcHost(hostname: string): boolean {
  return HOSTS.has(hostname.toLowerCase());
}

export function assertUcUrl(input: string): URL {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new UcError(`Not a valid URL: ${input}`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new UcError(`Blocked URL scheme: ${url.protocol}`);
  }
  if (!isUcHost(url.hostname)) {
    throw new UcError(`Blocked host: ${url.hostname} (only unknowncheats.me is allowed)`);
  }
  if (url.protocol === 'http:') {
    url.protocol = 'https:';
  }
  return url;
}

export function toAbsolute(href: string, base: string = FORUM_BASE): string | undefined {
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith('#') || /^javascript:/i.test(trimmed)) return undefined;
  try {
    const url = new URL(trimmed, base);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    rewriteVbScriptPath(url);
    return url.toString();
  } catch {
    return undefined;
  }
}

const VB_SCRIPTS = new Set([
  'attachment.php',
  'downloads.php',
  'forumdisplay.php',
  'index.php',
  'login.php',
  'member.php',
  'memberlist.php',
  'misc.php',
  'newreply.php',
  'newthread.php',
  'private.php',
  'search.php',
  'sendmessage.php',
  'showpost.php',
  'showthread.php',
  'usercp.php',
]);

/**
 * vBulletin entry scripts live under /forum/. Links written relative to a
 * pretty thread URL would otherwise resolve into the thread's directory.
 */
function rewriteVbScriptPath(url: URL): void {
  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.length < 2) return;
  const tail = segments[segments.length - 1];
  if (!tail || !VB_SCRIPTS.has(tail)) return;
  if (segments.length === 2 && segments[0] === 'forum') return;
  url.pathname = `/forum/${tail}`;
}

export function normalizeUcUrl(href: string, base: string = FORUM_BASE): string | undefined {
  const absolute = toAbsolute(href, base);
  if (!absolute) return undefined;
  const url = new URL(absolute);
  if (!isUcHost(url.hostname)) return undefined;
  url.protocol = 'https:';
  return url.toString();
}

/**
 * Accepts a thread URL, a vBulletin showthread URL, a post permalink or a bare
 * numeric thread id and returns a canonical absolute thread URL.
 */
export function normalizeThreadInput(input: string): string {
  const trimmed = input.trim();
  if (/^\d+$/.test(trimmed)) {
    return `${FORUM_BASE}showthread.php?t=${trimmed}`;
  }
  if (trimmed.startsWith('/')) return normalizeUcUrl(trimmed) ?? trimmed;
  if (!/^https?:\/\//i.test(trimmed) && trimmed.includes('.html')) {
    return normalizeUcUrl(trimmed) ?? trimmed;
  }
  const normalized = normalizeUcUrl(trimmed);
  if (!normalized) throw new UcError(`Not an UnknownCheats URL: ${input}`);
  return normalized;
}

export function threadIdFromUrl(url: string): string | undefined {
  const vB = /[?&]t=(\d+)/.exec(url);
  if (vB) return vB[1];
  const seo = /\/(\d+)-[^/]+\.html/.exec(url);
  if (seo) return seo[1];
  return undefined;
}

export function postIdFromUrl(url: string): string | undefined {
  const byPost = /[?&]p=(\d+)/.exec(url);
  if (byPost) return byPost[1];
  const hash = /#post(\d+)/.exec(url);
  if (hash) return hash[1];
  const permalink = /-post(\d+)\.html/.exec(url);
  if (permalink) return permalink[1];
  return undefined;
}

export function attachmentIdFromUrl(url: string): string | undefined {
  const query = /[?&]attachmentid=(\d+)/i.exec(url);
  if (query) return query[1];
  const pretty = /\/attachments\/[^/]+\/(\d+)/.exec(url);
  if (pretty) return pretty[1];
  return undefined;
}

/** Canonical thread URL for a given page (1-based). */
export function threadPageUrl(url: string, page: number): string {
  const parsed = new URL(url);
  if (parsed.pathname.includes('showthread.php')) {
    parsed.searchParams.set('page', String(page));
    return parsed.toString();
  }
  const match = /^(.*?)(?:-\d+)?\.html$/.exec(parsed.pathname);
  if (!match) return parsed.toString();
  const stem = match[1] ?? parsed.pathname.replace(/\.html$/, '');
  parsed.pathname = page <= 1 ? `${stem}.html` : `${stem}-${page}.html`;
  return parsed.toString();
}

export function forumSlugFromInput(input: string): string {
  const trimmed = input.trim();
  const fromUrl = /\/forum\/([a-z0-9-]+)\/(?:index\d+\.html)?$/i.exec(trimmed);
  if (fromUrl?.[1]) return fromUrl[1].toLowerCase();
  const slug = trimmed.replace(/^\/+|\/+$/g, '').toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) {
    throw new UcError(`Not a forum slug: ${input}`, 'Use a forum slug from uc_list_forums, e.g. "general-programming-and-reversing".');
  }
  return slug;
}

export function forumUrl(slug: string, page = 1): string {
  const base = `${FORUM_BASE}${slug}/`;
  return page > 1 ? `${base}index${page}.html` : base;
}

export function postUrl(postId: string): string {
  return `${FORUM_BASE}showpost.php?p=${encodeURIComponent(postId)}`;
}

export function memberUrl(userId: string): string {
  return `${FORUM_ORIGIN}/forum/members/${encodeURIComponent(userId)}.html`;
}

