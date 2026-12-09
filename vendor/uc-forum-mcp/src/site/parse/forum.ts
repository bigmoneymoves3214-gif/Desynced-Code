import * as cheerio from 'cheerio';
import { normalizeUcUrl } from '../urls.js';
import { parsePagination } from './thread.js';

export interface ThreadSummary {
  id: string;
  title: string;
  url: string;
  author?: string;
  authorId?: string;
  date?: string;
  lastPostBy?: string;
  replies: number;
  views: number;
  sticky: boolean;
  prefix?: string;
  snippet?: string;
  pageCount: number;
}

export interface ForumListing {
  title: string;
  url: string;
  page: number;
  totalPages: number;
  threads: ThreadSummary[];
}

export interface ForumCatalogEntry {
  slug: string;
  name: string;
  url: string;
}

function numberFrom(text: string): number {
  const cleaned = text.replace(/,/g, '').trim();
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : 0;
}

function cleanTitle(raw: string): string {
  return raw
    .replace(/\s*-\s*UnKnoWnCheaTs\s*$/i, '')
    .replace(/\s*-\s*unknowncheats\.me\s*$/i, '')
    .replace(/^\s*Forum\s+/i, '')
    .trim();
}

export function parseForumListing(html: string, url: string, page: number): ForumListing {
  const $ = cheerio.load(html);
  const pagination = parsePagination($, page, url);
  const threads: ThreadSummary[] = [];
  const seen = new Set<string>();

  $('a[id^="thread_title_"]').each((_, anchor) => {
    const $anchor = $(anchor);
    const id = ($anchor.attr('id') ?? '').replace('thread_title_', '');
    const title = $anchor.text().replace(/\s+/g, ' ').trim();
    const href = $anchor.attr('href') ?? '';
    const absolute = normalizeUcUrl(href, url);
    if (!id || !title || !absolute || seen.has(id)) return;
    seen.add(id);

    const cell = $anchor.closest('td');
    const row = $anchor.closest('tr');
    const scope = row.length > 0 ? row : cell;

    const sticky =
      cell.find('img[alt*="Sticky" i]').length > 0 ||
      /(^|\s)sticky(\s|$)/i.test(cell.find('font[color="red"]').text()) ||
      /\bSticky\b/.test(cell.text());

    const cellText = cell.text().replace(/\s+/g, ' ').trim();
    const prefix = /^\s*\[([^\]]{1,48})\]/.exec(cellText)?.[1];

    const author =
      cell.find('span[onclick*="members/"], span[onclick*="member.php"]').first().text().trim() ||
      cell.find('a[href*="/members/"], a[href*="member.php?u="]').first().text().trim() ||
      undefined;
    const authorHref =
      cell.find('span[onclick*="members/"], span[onclick*="member.php"]').first().attr('onclick') ??
      cell.find('a[href*="/members/"], a[href*="member.php?u="]').first().attr('href') ??
      '';
    const authorId = /\/members\/(\d+)/.exec(authorHref)?.[1] ?? /[?&]u=(\d+)/.exec(authorHref)?.[1];

    const statsCell = scope.find('td[title^="Replies:"]').first();
    const statsTitle = statsCell.attr('title') ?? '';
    let replies = 0;
    let views = 0;
    const statsMatch = /Replies:\s*([\d,]+)[^\d]+Views:\s*([\d,]+)/i.exec(statsTitle);
    if (statsMatch) {
      replies = numberFrom(statsMatch[1] ?? '0');
      views = numberFrom(statsMatch[2] ?? '0');
    } else {
      const cells = scope.find('td');
      const numbers: number[] = [];
      cells.each((__, td) => {
        const text = $(td).text().trim();
        if (/^[\d,]+$/.test(text)) numbers.push(numberFrom(text));
      });
      if (numbers.length >= 2) {
        replies = numbers[numbers.length - 2] ?? 0;
        views = numbers[numbers.length - 1] ?? 0;
      }
    }

    const lastCell = scope.find('td').filter((__, td) => $(td).find('span.time').length > 0).first();
    const lastText = lastCell.text().replace(/\s+/g, ' ').trim();
    const date = /(\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+\s+\d{4}(?:,?\s+\d{1,2}:\d{2}\s*[AP]M)?)/.exec(lastText)?.[1];
    const lastPostBy = lastCell.find('a[href*="find=lastposter"]').first().text().trim() || undefined;

    let pageCount = 1;
    cell.find('a[href*="-"]').each((__, link) => {
      const href = $(link).attr('href') ?? '';
      const candidate = Number(/-(\d+)\.html/.exec(href)?.[1]);
      if (Number.isFinite(candidate) && candidate > pageCount) pageCount = candidate;
    });

    threads.push({
      id,
      title,
      url: absolute,
      author,
      authorId,
      date,
      lastPostBy,
      replies,
      views,
      sticky,
      prefix,
      snippet: cell.attr('title')?.replace(/\s+/g, ' ').trim() || undefined,
      pageCount,
    });
  });

  return {
    title: cleanTitle($('title').first().text()),
    url,
    page: pagination.page,
    totalPages: pagination.totalPages,
    threads,
  };
}

export function parseForumIndex(html: string): ForumCatalogEntry[] {
  const $ = cheerio.load(html);
  const entries = new Map<string, ForumCatalogEntry>();
  $('a[href]').each((_, anchor) => {
    const href = $(anchor).attr('href') ?? '';
    const match = /^(?:https?:\/\/(?:www\.)?unknowncheats\.me)?\/forum\/([a-z0-9-]+)\/$/i.exec(href.trim());
    if (!match?.[1]) return;
    const slug = match[1].toLowerCase();
    const name = $(anchor).text().replace(/\s+/g, ' ').trim();
    if (!name || entries.has(slug)) return;
    entries.set(slug, { slug, name, url: `https://www.unknowncheats.me/forum/${slug}/` });
  });
  return [...entries.values()].sort((a, b) => a.name.localeCompare(b.name));
}

