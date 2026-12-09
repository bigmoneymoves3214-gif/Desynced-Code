import { appendFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { log } from '../logger.js';

export interface IndexRecord {
  id: string;
  title: string;
  url: string;
  forum?: string;
  author?: string;
  replies?: number;
  views?: number;
  date?: string;
  prefix?: string;
  sticky?: boolean;
  indexedAt: string;
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'are', 'was', 'how', 'why', 'what', 'does',
  'can', 'you', 'your', 'into', 'about', 'any', 'all', 'not', 'but', 'his', 'her', 'its',
  'get', 'use', 'using', 'need', 'help', 'please', 'where', 'when', 'which', 'who', 'there',
  'to', 'an', 'of', 'in', 'on', 'at', 'by', 'or', 'is', 'it', 'as', 'be', 'do', 'if', 'no',
  'so', 'up', 'we', 'us', 'my', 'me', 'am', 'he', 'she', 'they', 'them', 'has', 'have', 'had',
  'will', 'would', 'could', 'should', 'may', 'might', 'must', 'than', 'then', 'out', 'off', 'over',
]);

export function tokenize(query: string): string[] {
  return [
    ...new Set(
      query
        .toLowerCase()
        .split(/[^a-z0-9+#]+/i)
        .map((token) => token.trim())
        .filter((token) => token.length >= 2 && !STOPWORDS.has(token)),
    ),
  ];
}

export class ThreadIndex {
  private readonly records = new Map<string, IndexRecord>();
  private dirty: IndexRecord[] = [];

  constructor(private readonly file: string) {}

  get size(): number {
    return this.records.size;
  }

  async load(): Promise<void> {
    try {
      const raw = await readFile(this.file, 'utf8');
      for (const line of raw.split('\n')) {
        if (!line.trim()) continue;
        try {
          const record = JSON.parse(line) as IndexRecord;
          if (record.id && record.title) this.records.set(record.id, record);
        } catch {
          // skip corrupt line
        }
      }
      log.debug('thread index loaded', { entries: this.records.size, file: this.file });
    } catch {
      log.debug('no thread index yet', { file: this.file });
    }
  }

  add(records: IndexRecord[]): number {
    let added = 0;
    for (const record of records) {
      const existing = this.records.get(record.id);
      if (existing) {
        // Refresh mutable counters without rewriting the whole file.
        existing.replies = record.replies ?? existing.replies;
        existing.views = record.views ?? existing.views;
        continue;
      }
      this.records.set(record.id, record);
      this.dirty.push(record);
      added += 1;
    }
    return added;
  }

  async flush(): Promise<void> {
    if (this.dirty.length === 0) return;
    const lines = this.dirty.map((record) => JSON.stringify(record)).join('\n') + '\n';
    this.dirty = [];
    await mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    await appendFile(this.file, lines, 'utf8');
  }

  search(query: string, limit = 20): IndexRecord[] {
    const terms = tokenize(query);
    if (terms.length === 0) return [];
    const scored: Array<{ record: IndexRecord; score: number }> = [];
    for (const record of this.records.values()) {
      const title = record.title.toLowerCase();
      const haystack = `${record.title} ${record.author ?? ''} ${record.prefix ?? ''}`.toLowerCase();
      let score = 0;
      let matched = 0;
      for (const term of terms) {
        if (title.includes(term)) {
          score += 6;
          matched += 1;
          if (new RegExp(`\\b${escapeRegExp(term)}`, 'i').test(record.title)) score += 2;
        } else if (haystack.includes(term)) {
          score += 2;
          matched += 1;
        }
      }
      if (matched === 0) continue;
      if (matched === terms.length) score += 8;
      if (record.sticky) score -= 2;
      scored.push({ record, score });
    }
    scored.sort((a, b) => b.score - a.score || (a.record.indexedAt < b.record.indexedAt ? 1 : -1));
    return scored.slice(0, limit).map((entry) => entry.record);
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

