import * as cheerio from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import { normalizeUcUrl, threadIdFromUrl, toAbsolute } from '../urls.js';
import { renderPostHtml } from './markup.js';

export interface AttachmentRef {
  id?: string;
  name: string;
  url: string;
  kind: 'file' | 'image';
  size?: string;
}

export interface PostRecord {
  id: string;
  postNumber?: number;
  author?: string;
  authorId?: string;
  authorUrl?: string;
  date?: string;
  url: string;
  markdown: string;
  truncated: boolean;
  codeBlocks: number;
  attachments: AttachmentRef[];
  images: string[];
  links: string[];
}

export interface ThreadRecord {
  id?: string;
  title: string;
  url: string;
  page: number;
  totalPages: number;
  posts: PostRecord[];
  attachments: AttachmentRef[];
}

export interface Pagination {
  page: number;
  totalPages: number;
}

export function parsePagination($: CheerioAPI, page: number, url: string): Pagination {
  let totalPages = 1;
  const pagerText = $('.pagenav').first().text();
  const match = /Page\s+(\d+)\s+of\s+(\d+)/i.exec(pagerText);
  if (match?.[2]) totalPages = Math.max(1, Number(match[2]));
  if (totalPages === 1) {
    let maxSeen = 1;
    $('a[href]').each((_, anchor) => {
      const href = $(anchor).attr('href') ?? '';
      const seo = /-(\d+)\.html(?:#.*)?$/.exec(href);
      const query = /[?&]page=(\d+)/.exec(href);
      const candidate = Number(seo?.[1] ?? query?.[1]);
      if (Number.isFinite(candidate) && candidate > maxSeen) maxSeen = candidate;
    });
    if (maxSeen > 1) totalPages = maxSeen;
  }
  void url;
  return { page, totalPages };
}

export function cleanThreadTitle(raw: string): string {
  return raw
    .replace(/\s*-\s*UnKnoWnCheaTs\s*$/i, '')
    .replace(/\s*-\s*unknowncheats\.me\s*$/i, '')
    .replace(/\s*-\s*Page\s+\d+\s*$/i, '')
    .trim();
}

function attachmentName(anchor: cheerio.Cheerio<any>, url: string): string {
  const title = anchor.attr('title')?.trim();
  if (title) return title;
  const text = anchor.text().replace(/\s+/g, ' ').trim();
  if (text) return text;
  const tail = url.split('/').pop() ?? 'attachment';
  const match = /^\d+d\d+t?-(.+)$/.exec(tail);
  return (match?.[1] ?? tail).replace(/-/g, '.');
}

function attachmentKind(url: string, name: string, isThumbnailFieldset: boolean): 'file' | 'image' {
  if (isThumbnailFieldset) return 'image';
  if (/\/attachments\//i.test(url) && /\d+t-/.test(url)) return 'image';
  return /\.(png|jpe?g|gif|webp|bmp|avif)$/i.test(name) ? 'image' : 'file';
}

function extractAttachments($: CheerioAPI, scope: cheerio.Cheerio<any>, baseUrl: string): AttachmentRef[] {
  const results: AttachmentRef[] = [];
  const seen = new Set<string>();
  scope.find('a[href*="attachment.php"], a[href*="/attachments/"]').each((_, anchor) => {
    const $anchor = $(anchor);
    const href = $anchor.attr('href') ?? '';
    const absolute = normalizeUcUrl(href, baseUrl);
    if (!absolute) return;
    const id = /[?&]attachmentid=(\d+)/i.exec(absolute)?.[1] ?? /\/attachments\/[^/]+\/(\d+)/.exec(absolute)?.[1];
    const name = attachmentName($anchor, absolute);
    const fieldset = $anchor.closest('fieldset');
    const legend = fieldset.find('legend').first().text().toLowerCase();
    const isThumbnailFieldset = legend.includes('thumbnail');
    const kind = attachmentKind(absolute, name, isThumbnailFieldset);
    const key = id ?? absolute;
    if (seen.has(key)) return;
    seen.add(key);
    const containerText = $anchor.closest('fieldset, div.postattach, div').text();
    const size = /(\d+(?:[.,]\d+)?\s*(?:bytes|KB|MB|GB))/i.exec(containerText)?.[1];
    results.push({ id, name, url: absolute, kind, size });
  });
  return results;
}

export interface ParseThreadOptions {
  includeQuotes?: boolean;
  maxCharsPerPost?: number;
  maxPosts?: number;
}

export function parseThreadPage(
  html: string,
  url: string,
  page: number,
  options: ParseThreadOptions = {},
): ThreadRecord {
  const $ = cheerio.load(html);
  const pagination = parsePagination($, page, url);
  const title = cleanThreadTitle($('title').first().text()) || 'Untitled thread';
  const posts: PostRecord[] = [];
  const allAttachments: AttachmentRef[] = [];
  const seenAttachments = new Set<string>();
  const limit = options.maxPosts ?? 25;

  $('table[id]').each((_, table) => {
    if (posts.length >= limit) return;
    const idAttr = $(table).attr('id') ?? '';
    const idMatch = /^post(\d+)$/.exec(idAttr);
    if (!idMatch?.[1]) return;
    const postId = idMatch[1];
    const $table = $(table);

    const authorLink = $table.find('a.bigusername').first();
    const fallbackAuthor = $table.find('a[href*="/members/"], a[href*="member.php?u="]').first();
    const authorAnchor = authorLink.length > 0 ? authorLink : fallbackAuthor;
    const authorHref = authorAnchor.attr('href') ?? '';
    const author = authorAnchor.text().replace(/\s+/g, ' ').trim() || undefined;
    const authorId = /\/members\/(\d+)/.exec(authorHref)?.[1] ?? /[?&]u=(\d+)/.exec(authorHref)?.[1];

    const headerCell = $table.find('td.thead').first().clone();
    headerCell.find('img, a').remove();
    const date = headerCell.text().replace(/\s+/g, ' ').trim() || undefined;

    const postNumberText = $table.find('[id^="postcount"]').first().text();
    const postNumber = Number(/#(\d+)/.exec(postNumberText)?.[1] ?? /#(\d+)/.exec(headerCell.text())?.[1]);

    const content = $table.find(`div[id="post_message_${postId}"]`).first();
    const contentHtml = content.length > 0 ? content.html() ?? '' : '';
    const rendered = renderPostHtml(contentHtml, {
      includeQuotes: options.includeQuotes ?? false,
      maxChars: options.maxCharsPerPost ?? 18_000,
      baseUrl: url,
    });

    const permalink = $table.find(`a[href*="#post${postId}"]`).first().attr('href');
    const postUrl = (permalink && toAbsolute(permalink, url)) || `${url}#post${postId}`;

    const attachments = extractAttachments($, $table, url);
    for (const attachment of attachments) {
      const key = attachment.id ?? attachment.url;
      if (!seenAttachments.has(key)) {
        seenAttachments.add(key);
        allAttachments.push(attachment);
      }
    }

    posts.push({
      id: postId,
      postNumber: Number.isFinite(postNumber) ? postNumber : undefined,
      author,
      authorId,
      authorUrl: authorHref ? toAbsolute(authorHref, url) : undefined,
      date,
      url: postUrl,
      markdown: rendered.markdown,
      truncated: rendered.truncated,
      codeBlocks: rendered.codeBlocks,
      attachments,
      images: rendered.images,
      links: rendered.links,
    });
  });

  return {
    id: threadIdFromUrl(url),
    title,
    url,
    page: pagination.page,
    totalPages: pagination.totalPages,
    posts,
    attachments: allAttachments,
  };
}

