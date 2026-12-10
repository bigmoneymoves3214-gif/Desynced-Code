import { createReadStream } from 'node:fs';
import { indexDownload, portablePath, type Contents } from './download-contents.js';
import { load } from 'cheerio';
import { DownloadQueue } from '../net/download-queue.js';
import { RegularChrome, isAttachmentURL, isDownloadListing } from '../net/regular-chrome.js';
import {detectLogin} from '../net/login.js';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Config } from '../config.js';
import {
  BrowserUnavailableError,
  DownloadCooldownError,
  LoginRequiredError,
  NotFoundError,
  UcError,
} from '../errors.js';
import { log } from '../logger.js';
import { BrowserSession } from '../net/browser.js';
import { CookieStore } from '../net/cookies.js';
import { HttpClient, RateLimiter, looksLikeLoginWall } from '../net/http.js';
import { classifyFile, filenameFromDisposition, sanitizeFilename, sniffType, type FileCategory } from './files.js';
import { ThreadIndex, type IndexRecord } from './index-store.js';
import {
  parseForumIndex,
  parseForumListing,
  type ForumCatalogEntry,
  type ThreadSummary,
} from './parse/forum.js';
import {
  extractErrorMessage,
  extractSearchId,
  extractSecurityToken,
  isNoResults,
  parseSearchResults,
} from './parse/search.js';
import { parseThreadPage, type AttachmentRef, type PostRecord, type ThreadRecord } from './parse/thread.js';
import {
  FORUM_BASE,
  FORUM_ORIGIN,
  assertUcUrl,
  forumSlugFromInput,
  forumUrl,
  normalizeThreadInput,
  postUrl,
  threadPageUrl,
} from './urls.js';

export type PageVia = 'http' | 'browser' | 'cache';

export interface PageResult {
  html: string;
  url: string;
  via: PageVia;
}

export interface AuthState {
  loggedIn: boolean;
  username?: string;
  source: 'chrome' | 'page' | 'cookie' | 'guest' | 'unverified' | 'verification' | 'unavailable';
}

export type SearchSort = 'relevance' | 'newest' | 'replies' | 'views';

export interface SearchParams {
  query?: string;
  author?: string;
  titlesOnly?: boolean;
  sort?: SearchSort;
  page?: number;
  limit?: number;
  forum?: string;
}

export interface SearchHit {
  id: string;
  title: string;
  url: string;
  author?: string;
  date?: string;
  replies: number;
  views: number;
  prefix?: string;
  forum?: string;
}

export interface SearchResult {
  source: 'forum-search' | 'local-index';
  hits: SearchHit[];
  page: number;
  totalPages: number;
  note?: string;
}

export interface VirusTotalResult {
  found?: boolean;
  malicious?: number;
  suspicious?: number;
  total?: number;
  permalink?: string;
  error?: string;
}

export interface DownloadResult {
  downloadId: string;
  contents: Contents;
  sourceUrl: string;
  path: string;
  filename: string;
  bytes: number;
  contentType?: string;
  detectedType?: string;
  category: FileCategory;
  dangerous: boolean;
  sha256: string;
  md5: string;
  via: 'http' | 'browser';
  virusTotal?: VirusTotalResult;
  warnings: string[];
}

export interface ThreadResult extends ThreadRecord {
  requestedPage: number;
}

const DOWNLOAD_WARNING =
  'Untrusted file from a public forum. It may be malware. Do not run it on your host; analyse it in a disposable VM and check the hashes first.';

function mapSort(sort: SearchSort | undefined): string {
  switch (sort) {
    case 'newest':
      return 'dateline';
    case 'replies':
      return 'replies';
    case 'views':
      return 'views';
    default:
      return 'relevance';
  }
}

function extractUsername(html: string): string | undefined {
  const withLink = /Welcome,\s*<[^>]*>([^<]{1,60})</i.exec(html);
  if (withLink?.[1]) return withLink[1].trim();
  const plain = /Welcome,\s*([A-Za-z0-9 _.\-]{2,40})/i.exec(html);
  return plain?.[1]?.trim();
}

function filenameFromAttachmentUrl(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    const tail = decodeURIComponent(parsed.pathname.split('/').pop() ?? '');
    if (!tail) return undefined;
    const pretty = /^\d+d\d+t?-(.+)$/.exec(tail);
    return pretty?.[1] ?? tail;
  } catch {
    return undefined;
  }
}

async function readHead(file: string, length = 512): Promise<string> {
  const handle = await open(file, 'r');
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, 0);
    return buffer.subarray(0, bytesRead).toString('latin1');
  } finally {
    await handle.close();
  }
}

export class UcClient {
  readonly cookies = new CookieStore();
  readonly http: HttpClient;
  readonly index: ThreadIndex;
  private readonly limiter: RateLimiter;
  private browser: BrowserSession | null = null;
  private browserPromise: Promise<BrowserSession> | null = null;
  private preferBrowser = false;
  private useChrome = true;
  private chromeFailure?: { error: unknown; at: number };
  private loginPromise?: ReturnType<UcClient['performLogin']>;
  private chrome?: RegularChrome;
  private openingChrome?: Promise<RegularChrome>;
  get connector(): 'chrome' | 'separate' {
    return this.useChrome ? 'chrome' : 'separate';
  }

  private async regularChrome(): Promise<RegularChrome> {
    if (this.chrome?.connected) return this.chrome;
    if (this.chromeFailure && Date.now() - this.chromeFailure.at < 15_000) throw this.chromeFailure.error;
    if (!this.openingChrome) {
      this.openingChrome = (async () => {
        await this.chrome?.close();
        this.chrome = await RegularChrome.connect(this.cfg.navTimeoutMs);
        this.chromeFailure = undefined;
        return this.chrome;
      })().catch((error: unknown) => {
        this.chromeFailure = { error, at: Date.now() };
        throw error;
      }).finally(() => { this.openingChrome = undefined; });
    }
    return this.openingChrome;
  }

  private async rememberBrowser(browser: 'chrome' | 'separate') {
    await mkdir(this.cfg.dataDir, { recursive: true, mode: 0o700 });
    await writeFile(path.join(this.cfg.dataDir, 'browser-choice'), browser, { mode: 0o600 });
    this.useChrome = browser === 'chrome';
    this.authCache = undefined;
    this.searchSessions.clear();
    this.cache.clear();
  }

  private readonly cache = new Map<string, { html: string; finalUrl: string; at: number }>();
  private readonly searchSessions = new Map<string, { searchId: string; at: number }>();
  private readonly vtCache = new Map<string, VirusTotalResult>();
  private authCache?: AuthState;
  private authCacheAt = 0;
  private forumCatalog?: ForumCatalogEntry[];
  private forumCatalogAt = 0;

  constructor(readonly cfg: Config, private readonly downloads = new DownloadQueue()) {
    this.limiter = new RateLimiter(cfg.requestDelayMs);
    this.http = new HttpClient(cfg, this.cookies, this.limiter);
    this.index = new ThreadIndex(path.join(cfg.dataDir, 'index', 'threads.jsonl'));
  }

  async init(): Promise<void> {
    if (this.cfg.connector !== 'chrome' && await this.cookies.loadFile(this.cfg.cookieFile)) {
      log.debug('session cookies loaded', { file: this.cfg.cookieFile, count: this.cookies.size });
    }
    if (this.cfg.connector !== 'chrome' && this.cfg.cookieHeader) {
      this.cookies.addFromHeader(this.cfg.cookieHeader);
      log.debug('session cookies loaded from UC_COOKIE');
    }
    this.useChrome = this.cfg.connector
      ? this.cfg.connector === 'chrome'
      : await readFile(path.join(this.cfg.dataDir, 'browser-choice'), 'utf8')
          .then(value => value.trim() !== 'separate', () => true);
    if (this.cfg.connector) await this.rememberBrowser(this.cfg.connector);
    await this.index.load();
    await mkdir(this.cfg.downloadDir, { recursive: true, mode: 0o700 });
  }

  /** Closes the shared browser so the profile is free for an interactive login window. */
  async closeBrowser(): Promise<void> {
    if (this.browser) await this.browser.close();
    this.browser = null;
    this.browserPromise = null;
  }

  /**
   * Reuse an active forum session or leave the forum open for the user to sign in.
   */
  interactiveLogin(timeoutMs = this.cfg.loginTimeoutMs, browser: 'chrome' | 'separate' = this.connector) {
    if (this.cfg.connector && browser !== this.cfg.connector) {
      return Promise.reject(new UcError('The configured browser is fixed. Use the existing Chrome session; a separate sign-in profile is not a fallback.'));
    }
    if (!this.loginPromise) {
      this.chromeFailure = undefined;
      this.loginPromise = this.performLogin(timeoutMs, browser).finally(() => { this.loginPromise = undefined; });
    }
    return this.loginPromise;
  }

  private async performLogin(
    timeoutMs = this.cfg.loginTimeoutMs,
    browser: 'chrome' | 'separate' = this.useChrome ? 'chrome' : 'separate',
  ): Promise<{
    loggedIn: boolean; username?: string; cookieCount: number; cookieFile: string; browser: 'chrome' | 'separate'; authSource?: AuthState['source'];
  }> {
    const info = { cookieCount: this.cookies.size, cookieFile: this.cfg.cookieFile, browser };
    if (browser === 'chrome') {
      if (!this.useChrome) await this.rememberBrowser('chrome');
      const regular = await this.regularChrome();
      const state = await regular.check(timeoutMs);
      const member = state === 'member';
      if (member) {
        await this.closeBrowser();
        this.authCache = { loggedIn: true, source: 'chrome' };
        this.authCacheAt = Date.now();
      }
      return { ...info, loggedIn: member, authSource: state === 'member' ? 'chrome' : state };
    }
    if (this.useChrome) await this.rememberBrowser('separate');
    await this.chrome?.close();
    this.chrome = undefined;
    if ((await this.authState(true)).loggedIn) return { ...info, loggedIn: true };
    await this.closeBrowser();
    const session = await BrowserSession.open(this.cfg, this.cookies, { headless: false });
    try {
      await session.currentPage.goto(`${FORUM_BASE}index.php`, {
        waitUntil: 'domcontentloaded',
        timeout: this.cfg.navTimeoutMs,
      }).catch(() => undefined);
      log.info(
        'browser window opened; sign in to UnknownCheats there (complete any Cloudflare check too)',
        { timeoutMs },
      );
      const result = await session.waitForLogin(timeoutMs);
      await this.cookies.persist(this.cfg.cookieFile);
      this.authCache = undefined;
      return {
        browser,
        loggedIn: result.loggedIn,
        username: result.username,
        cookieCount: this.cookies.size,
        cookieFile: this.cfg.cookieFile,
      };
    } finally {
      await session.close();
    }
  }

  async close(): Promise<void> {
    this.downloads.close();
    await this.chrome?.close();
    if (this.browser) await this.browser.close();
    this.browser = null;
    this.browserPromise = null;
    await this.index.flush().catch(() => undefined);
    if (this.cfg.connector !== 'chrome') await this.cookies.persist(this.cfg.cookieFile).catch(() => undefined);
  }

  async authState(force = false): Promise<AuthState> {
    if (this.useChrome) {
      if (!force && this.chrome?.connected && this.authCache?.loggedIn && Date.now() - this.authCacheAt < 60_000) {
        return this.authCache;
      }
      const state = await (await this.regularChrome()).check();
      this.authCache = { loggedIn: state === 'member', source: state === 'member' ? 'chrome' : state };
      this.authCacheAt = Date.now();
      return this.authCache;
    }
    if (!this.cookies.hasSession()) {
      return { loggedIn: false, source: 'guest' };
    }
    if (!force && this.authCache && Date.now() - this.authCacheAt < 60_000) return this.authCache;
    try {
      const page = await this.getPage(`${FORUM_ORIGIN}/forum/index.php`, { cache: false });
      const authenticated = detectLogin(page.html,page.url ?? `${FORUM_ORIGIN}/forum/index.php`,this.cookies.hasSession());
      const state: AuthState = {
        loggedIn: authenticated,
        username: extractUsername(page.html),
        source: 'page',
      };
      this.authCache = state;
      this.authCacheAt = Date.now();
      return state;
    } catch (error) {
      log.debug('auth check failed', { error: error instanceof Error ? error.message : String(error) });
      return { loggedIn: false, source: 'unverified' };
    }
  }

  async getBrowser(): Promise<BrowserSession> {
    if (this.useChrome) throw new BrowserUnavailableError('Regular Chrome is selected. The MCP will not open a separate browser profile.');
    if (this.cfg.browserMode === 'off') {
      throw new BrowserUnavailableError(
        'Browser fetching is disabled (UC_BROWSER=off).',
        'Set UC_BROWSER=auto or remove the variable to allow the browser fallback.',
      );
    }
    if (!this.browserPromise) {
      this.browserPromise = BrowserSession.open(this.cfg, this.cookies)
        .then((session) => {
          this.browser = session;
          return session;
        })
        .catch((error: unknown) => {
          this.browserPromise = null;
          throw error;
        });
    }
    return this.browserPromise;
  }

  async getPage(
    input: string,
    options: { cache?: boolean; challengeWaitMs?: number } = {},
  ): Promise<PageResult> {
    const url = assertUcUrl(input).toString();
    if (this.useChrome) {
      const chrome = await this.regularChrome();
      return this.limiter.run(() => chrome.readPage(url));
    }
    const cacheEnabled = options.cache !== false && this.cfg.cacheTtlMs > 0;
    if (cacheEnabled) {
      const hit = this.cache.get(url);
      if (hit && Date.now() - hit.at < this.cfg.cacheTtlMs) {
        return { html: hit.html, url: hit.finalUrl, via: 'cache' };
      }
    }
    if (this.cfg.browserMode === 'always' || this.preferBrowser) {
      return this.getPageWithBrowser(url, options);
    }

    let httpError: unknown;
    try {
      const { text, result } = await this.http.getText(url);
      if (looksLikeLoginWall(text)) {
        if (this.cfg.browserMode !== 'off') {
          try {
            return await this.getPageWithBrowser(url, options);
          } catch {
            // fall through to the login error below
          }
        }
        throw new LoginRequiredError(
          'This page requires a logged-in UnknownCheats session.',
          'Run `node dist/index.js login` and sign in with your own account, then retry.',
        );
      }
      if (result.status === 404) throw new NotFoundError(`Not found: ${url}`);
      if (result.status >= 400) throw new UcError(`HTTP ${result.status} while fetching ${url}`);
      this.remember(url, text, result.url);
      return { html: text, url: result.url, via: 'http' };
    } catch (error) {
      httpError = error;
      if (error instanceof NotFoundError || error instanceof LoginRequiredError) throw error;
      if (this.cfg.browserMode === 'off') throw error;
    }

    try {
      const page = await this.getPageWithBrowser(url, options);
      this.preferBrowser = true;
      log.info('using the browser fetch path for this session');
      return page;
    } catch (browserError) {
      if (browserError instanceof BrowserUnavailableError && httpError) throw httpError;
      throw browserError;
    }
  }

  private async getPageWithBrowser(
    url: string,
    options: { challengeWaitMs?: number } = {},
  ): Promise<PageResult> {
    const browser = await this.getBrowser();
    const result = await browser.fetch(url, { challengeWaitMs: options.challengeWaitMs });
    this.remember(url, result.html, result.finalUrl);
    return { html: result.html, url: result.finalUrl, via: 'browser' };
  }

  private remember(key: string, html: string, finalUrl: string): void {
    this.cache.set(key, { html, finalUrl, at: Date.now() });
    if (this.cache.size > 200) {
      const oldest = [...this.cache.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, 50);
      for (const [entry] of oldest) this.cache.delete(entry);
    }
  }

  async listForums(refresh = false): Promise<{ forums: ForumCatalogEntry[]; fetchedAt: string; cached: boolean }> {
    const catalogFile = path.join(this.cfg.dataDir, 'forum-catalog.json');
    if (!refresh && this.forumCatalog && Date.now() - this.forumCatalogAt < 86_400_000) {
      return { forums: this.forumCatalog, fetchedAt: new Date(this.forumCatalogAt).toISOString(), cached: true };
    }
    if (!refresh) {
      try {
        const raw = JSON.parse(await readFile(catalogFile, 'utf8')) as {
          fetchedAt: string;
          forums: ForumCatalogEntry[];
        };
        if (Array.isArray(raw.forums) && Date.now() - Date.parse(raw.fetchedAt) < 86_400_000) {
          this.forumCatalog = raw.forums;
          this.forumCatalogAt = Date.parse(raw.fetchedAt);
          return { forums: raw.forums, fetchedAt: raw.fetchedAt, cached: true };
        }
      } catch {
        // no usable cache
      }
    }
    const page = await this.getPage(`${FORUM_BASE}index.php`);
    const forums = parseForumIndex(page.html);
    if (forums.length === 0) throw new UcError('Could not parse the forum index (layout may have changed).');
    this.forumCatalog = forums;
    this.forumCatalogAt = Date.now();
    await mkdir(this.cfg.dataDir, { recursive: true, mode: 0o700 });
    await writeFile(
      catalogFile,
      JSON.stringify({ fetchedAt: new Date(this.forumCatalogAt).toISOString(), forums }, null, 2),
      'utf8',
    ).catch(() => undefined);
    return { forums, fetchedAt: new Date(this.forumCatalogAt).toISOString(), cached: false };
  }

  async listThreads(forumInput: string, page = 1): Promise<{ forum: string; listing: ReturnType<typeof parseForumListing>; indexed: number }> {
    const slug = forumSlugFromInput(forumInput);
    const url = forumUrl(slug, page);
    const result = await this.getPage(url);
    const listing = parseForumListing(result.html, result.url, page);
    const indexed = await this.indexThreads(listing.threads, slug);
    return { forum: slug, listing, indexed };
  }

  async indexForum(forumInput: string, pages = 3, startPage = 1): Promise<{ forum: string; pagesFetched: number; threadsSeen: number; added: number }> {
    const slug = forumSlugFromInput(forumInput);
    let added = 0;
    let seen = 0;
    let fetched = 0;
    for (let page = startPage; page < startPage + pages; page += 1) {
      const { listing, indexed } = await this.listThreads(slug, page);
      fetched += 1;
      seen += listing.threads.length;
      added += indexed;
      if (listing.threads.length === 0 || page >= listing.totalPages) break;
    }
    return { forum: slug, pagesFetched: fetched, threadsSeen: seen, added };
  }

  private async indexThreads(threads: ThreadSummary[], forum: string): Promise<number> {
    const now = new Date().toISOString();
    const records: IndexRecord[] = threads.map((thread) => ({
      id: thread.id,
      title: thread.title,
      url: thread.url,
      forum,
      author: thread.author,
      replies: thread.replies,
      views: thread.views,
      date: thread.date,
      prefix: thread.prefix,
      sticky: thread.sticky,
      indexedAt: now,
    }));
    const added = this.index.add(records);
    await this.index.flush();
    return added;
  }

  async getThread(
    input: string,
    page = 1,
    options: { includeQuotes?: boolean; maxPosts?: number; maxCharsPerPost?: number } = {},
  ): Promise<ThreadResult> {
    const base = normalizeThreadInput(input);
    const url = threadPageUrl(base, page);
    const result = await this.getPage(url);
    const thread = parseThreadPage(result.html, result.url, page, options);
    if (thread.posts.length === 0 && looksLikeLoginWall(result.html)) {
      throw new LoginRequiredError(
        'This thread is only visible to registered members.',
        'Run `node dist/index.js login` with your account, then retry.',
      );
    }
    if (thread.id) {
      this.index.add([
        {
          id: thread.id,
          title: thread.title,
          url: base,
          forum: /\/forum\/([a-z0-9-]+)\//i.exec(base)?.[1],
          replies: undefined,
          views: undefined,
          indexedAt: new Date().toISOString(),
        },
      ]);
      await this.index.flush();
    }
    return { ...thread, requestedPage: page };
  }

  async getPost(input: string): Promise<{ post: PostRecord; thread: ThreadRecord }> {
    const trimmed = input.trim();
    const target = /^\d+$/.test(trimmed) ? postUrl(trimmed) : assertUcUrl(trimmed).toString();
    const page = await this.getPage(target);
    const thread = parseThreadPage(page.html, page.url, 1, { includeQuotes: true, maxPosts: 60 });
    const wanted = /^\d+$/.test(trimmed) ? trimmed : /(?:[?&]p=|#post)(\d+)/.exec(trimmed)?.[1];
    const post = wanted ? thread.posts.find((entry) => entry.id === wanted) : undefined;
    if (!post) {
      if (thread.posts.length === 0) {
        throw new NotFoundError(`Could not find a post at ${target}`);
      }
      return { post: thread.posts[0] as PostRecord, thread };
    }
    return { post, thread };
  }

  async search(params: SearchParams): Promise<SearchResult> {
    const query = params.query?.trim() ?? '';
    const author = params.author?.trim() ?? '';
    if (!query && !author) throw new UcError('Provide a query or an author.');
    const page = Math.max(1, params.page ?? 1);
    const limit = Math.min(50, Math.max(1, params.limit ?? 20));
    const forumSlug = params.forum ? forumSlugFromInput(params.forum) : undefined;

    if (this.useChrome || this.cookies.hasSession()) {
      try {
        const result = await this.searchForum(params, query, author, page);
        return result;
      } catch (error) {
        log.warn('forum search failed, falling back to the local index', {
          reason: error instanceof Error ? error.message : String(error),
        });
        const local = this.searchLocal(query || author, limit, forumSlug);
        return {
          ...local,
          note: `Forum search failed (${error instanceof Error ? error.message : String(error)}). Results come from the local index of threads this server has seen.`,
        };
      }
    }

    const local = this.searchLocal(query || author, limit, forumSlug);
    return {
      ...local,
      note:
        this.index.size === 0
          ? 'No session and an empty local index. Run `node dist/index.js login` for forum-wide search, or use uc_list_threads / uc_index_forum to build a local index.'
          : 'Not logged in, so results come from the local index (threads this server has seen). Use `node dist/index.js login` for full-text forum search.',
    };
  }

  private searchLocal(query: string, limit: number, forumSlug?: string): SearchResult {
    const records = this.index.search(query, limit * 2);
    const hits: SearchHit[] = records
      .filter((record) => !forumSlug || record.forum === forumSlug || record.url.includes(`/${forumSlug}/`))
      .slice(0, limit)
      .map((record) => ({
        id: record.id,
        title: record.title,
        url: record.url,
        author: record.author,
        date: record.date,
        replies: record.replies ?? 0,
        views: record.views ?? 0,
        prefix: record.prefix,
        forum: record.forum,
      }));
    return { source: 'local-index', hits, page: 1, totalPages: 1 };
  }

  private async searchForum(
    params: SearchParams,
    query: string,
    author: string,
    page: number,
  ): Promise<SearchResult> {
    const key = `${query}|${author}|${params.titlesOnly === false ? 'all' : 'titles'}|${params.sort ?? 'relevance'}`;
    const session = this.searchSessions.get(key);
    if (page > 1 && session && Date.now() - session.at < 600_000) {
      const url = `${FORUM_BASE}search.php?searchid=${session.searchId}&page=${page}`;
      const result = await this.getPage(url, { cache: false });
      return this.toSearchResult(result.html, page);
    }

    const form: Record<string, string> = {
      do: 'process',
      query,
      titleonly: params.titlesOnly === false ? '0' : '1',
      showposts: '0',
      searchuser: author,
      sortby: mapSort(params.sort),
      sortorder: 'desc',
      childforums: '1',
      saveprefs: '0',
      quicksearch: '0',
    };
    let html: string;
    if (this.useChrome) {
      const chrome = await this.regularChrome();
      html = (await this.limiter.run(() => chrome.search(form))).html;
    } else {
      const searchPage = await this.getPage(`${FORUM_BASE}search.php`, { cache: false });
      const token = extractSecurityToken(searchPage.html);
      if (!token || token === 'guest') {
        throw new LoginRequiredError('Forum search requires a logged-in session.');
      }
      form.securitytoken = token;
      if (this.cfg.browserMode === 'always' || this.preferBrowser) {
        const browser = await this.getBrowser();
        html = (await browser.submitForm(`${FORUM_BASE}search.php?do=process`, form)).html;
      } else {
        try {
          html = (await this.http.postFormText(`${FORUM_BASE}search.php?do=process`, form, {
            referer: searchPage.url,
          })).text;
        } catch (error) {
          if (this.cfg.browserMode === 'off') throw error;
          log.debug('search POST fell back to the browser', {
            reason: error instanceof Error ? error.message : String(error),
          });
          const browser = await this.getBrowser();
          this.preferBrowser = true;
          html = (await browser.submitForm(`${FORUM_BASE}search.php?do=process`, form)).html;
        }
      }
    }
    if (looksLikeLoginWall(html)) {
      throw new LoginRequiredError('Forum search requires a logged-in session.');
    }
    const errorText = extractErrorMessage(html);
    if (errorText) throw new UcError(`Forum search failed: ${errorText}`);
    if (isNoResults(html)) {
      return { source: 'forum-search', hits: [], page, totalPages: 1 };
    }
    const searchId = extractSearchId(html);
    if (searchId) this.searchSessions.set(key, { searchId, at: Date.now() });
    return this.toSearchResult(html, page);
  }

  private toSearchResult(html: string, page: number): SearchResult {
    const listing = parseForumListing(html, `${FORUM_BASE}search.php`, page);
    const threads =
      listing.threads.length > 0 ? listing.threads : parseSearchResults(html, `${FORUM_BASE}search.php`);
    if (threads.length === 0) {
      throw new UcError('The forum search returned a page that could not be parsed (layout may have changed).');
    }
    return {
      source: 'forum-search',
      hits: this.toHits(threads),
      page: listing.page,
      totalPages: listing.totalPages,
    };
  }

  private toHits(threads: ThreadSummary[]): SearchHit[] {
    const forumSlug = (url: string) => /\/forum\/([a-z0-9-]+)\/\d/i.exec(url)?.[1];
    return threads.map((thread) => ({
      id: thread.id,
      title: thread.title,
      url: thread.url,
      author: thread.author,
      date: thread.date,
      replies: thread.replies,
      views: thread.views,
      prefix: thread.prefix,
      forum: forumSlug(thread.url),
    }));
  }

  download(
    reference: string,
    options: { filename?: string; maxBytes?: number; signal?: AbortSignal } = {},
  ): Promise<DownloadResult> {
    return this.downloads.run(() => this.downloadOnce(reference, options), options.signal);
  }

  private async downloadOnce(
    reference: string,
    options: { filename?: string; maxBytes?: number },
  ): Promise<DownloadResult> {
    const target = await this.resolveDownloadTarget(reference);
    let filename = sanitizeFilename(options.filename ?? target.filename ?? 'download.bin');
    if (!portablePath(filename)) filename = 'attachment.bin';
    const maxBytes = Math.min(options.maxBytes ?? this.cfg.maxDownloadBytes, this.cfg.maxDownloadBytes);
    const downloadId = randomUUID();
    const directory = path.join(this.cfg.downloadDir, downloadId);
    await mkdir(directory, { mode: 0o700 });
    try {
      const original = path.join(directory, 'original');
      await mkdir(original, { mode: 0o700 });
      let destination = path.join(original, filename);
      const result = await this.fetchAttachment(target.url, destination, maxBytes);
      const { detectedType } = result;
      const suggestedName = filenameFromDisposition(result.contentDisposition);
      let actualName = options.filename ? filename : suggestedName ?? filename;
      if (!options.filename && !suggestedName && /^text\/plain(?:;|$)/i.test(result.contentType || '') && actualName.endsWith('.bin')) {
        actualName = actualName.slice(0, -4) + '.txt';
      }
      if (!portablePath(actualName)) actualName = filename;
      if (!options.filename && detectedType === 'ZIP archive' && actualName.endsWith('.bin')) {
        actualName = actualName.slice(0, -4) + '.zip';
      }
      if (actualName !== filename) {
        filename = actualName;
        const renamed = path.join(original, filename);
        await rename(destination, renamed);
        destination = renamed;
      }
      const classification = classifyFile(filename, detectedType);
      if (classification.dangerous && !result.dangerous) result.warnings.push('This file type is executable or scriptable. Treat it as hostile.');
      Object.assign(result, classification);
      const contents = await indexDownload(directory, filename, result.bytes,
        detectedType === 'ZIP archive' || filename.toLowerCase().endsWith('.zip'));
      const source = new URL(target.url);
      if (source.pathname === '/forum/downloads.php') {
        source.search = new URLSearchParams({ do: 'file', id: source.searchParams.get('id')! }).toString();
      }
      return { ...result, path: destination, filename, sourceUrl: source.href, downloadId, contents };
    } catch (error) {
      await rm(directory, { recursive: true, force: true });
      throw error;
    }
  }

  private async fetchAttachment(url: string, destination: string, maxBytes: number) {
    const filename = path.basename(destination);
    const { bytes, sha256, md5, via, contentType, contentDisposition } = await this.saveAttachment(url, destination, maxBytes);
    const head = await readHead(destination);
    if (/^\s*(?:<!doctype html|<html)/i.test(head)) {
      throw new LoginRequiredError('The forum returned an HTML page. Check your sign-in and attachment access.');
    }
    const detectedType = sniffType(Buffer.from(head, 'latin1'));
    const { category, dangerous } = classifyFile(filename, detectedType);
    const virusTotal = await this.virusTotalLookup(sha256);
    const warnings = [DOWNLOAD_WARNING];
    if (dangerous) {
      warnings.push('This file type is executable or scriptable. Treat it as hostile.');
    }
    if (virusTotal?.malicious) {
      warnings.push(`VirusTotal reports ${virusTotal.malicious} engines flagging this hash as malicious.`);
    }
    return {
      bytes,
      contentType,
      contentDisposition,
      detectedType,
      category,
      dangerous,
      sha256,
      md5,
      via,
      virusTotal,
      warnings,
    };
  }

  private async saveAttachment(url: string, destination: string, maxBytes: number) {
    let metadata: { contentType?: string; contentDisposition?: string } = {};
    if (this.useChrome) {
      const chrome = await this.regularChrome();
      metadata = await this.limiter.run(() => chrome.download(url, destination, maxBytes));
    } else {
      try {
        const meta = await this.http.downloadTo(url, destination, maxBytes);
        return { ...meta, via: 'http' as const };
      } catch (error) {
        if (this.cfg.browserMode === 'off' || error instanceof DownloadCooldownError || error instanceof LoginRequiredError || error instanceof NotFoundError ||
            /configured limit/.test(error instanceof Error ? error.message : '')) throw error;
        log.info('HTTP attachment unavailable; checking the dedicated browser session');
        await (await this.getBrowser()).download(url, destination, maxBytes);
      }
    }
    const sha = createHash('sha256');
    const md = createHash('md5');
    let bytes = 0;
    for await (const chunk of createReadStream(destination)) {
      bytes += chunk.length;
      if (bytes > maxBytes) throw new UcError('Attachment exceeds the configured download limit.');
      sha.update(chunk);
      md.update(chunk);
    }
    return { bytes, sha256: sha.digest('hex'), md5: md.digest('hex'), via: 'browser' as const, ...metadata };
  }

  private async resolveDownloadTarget(reference: string): Promise<{ url: string; filename?: string }> {
    const trimmed = reference.trim();
    let url: string;
    if (/^attachment:\d+$/i.test(trimmed)) {
      url = `${FORUM_BASE}attachment.php?attachmentid=${trimmed.split(':')[1]}`;
    } else if (/^file:\d+$/i.test(trimmed)) {
      url = `${FORUM_BASE}downloads.php?do=file&id=${trimmed.split(':')[1]}`;
    } else if (/^\d+$/.test(trimmed)) {
      url = `${FORUM_BASE}downloads.php?do=file&id=${trimmed}`;
    } else {
      url = normalizedDownloadUrl(trimmed).toString();
    }
    const parsed = new URL(url);
    const isAttachment = parsed.pathname.startsWith('/forum/attachments/') || parsed.pathname === '/forum/attachment.php';
    const isDownloads = parsed.pathname === '/forum/downloads.php';
    if (!isAttachment && !isDownloads) {
      throw new UcError(
        'Only attachment links (/forum/attachments/..., attachment.php) and downloads.php file pages can be downloaded.',
      );
    }

    if (isDownloads) {
      if (!isDownloadListing(parsed) && !isAttachmentURL(parsed)) {
        throw new UcError('Unsupported Downloads URL. Use file:<id> or downloads.php?do=file&id=<id>.');
      }
      // Action hashes expire and belong to a browser session. Resolve a fresh
      // button in that session, including for pasted Download-button URLs.
      const id = parsed.searchParams.get('id')!;
      const listing = `${FORUM_BASE}downloads.php?do=file&id=${id}`;
      const page = await this.getPage(listing, { cache: false });
      const fileLink = extractDownloadLink(page.html, page.url, id);
      if (!fileLink) {
        throw new UcError(
          'The file page did not expose a supported Download button for this file.',
          'Check the listing in your regular Chrome: the file may be unavailable, awaiting approval, or restricted to your account. This is not automatically a sign-in problem.',
        );
      }
      return { url: fileLink, filename: `download-${id}.bin` };
    }
    return { url, filename: filenameFromAttachmentUrl(url) ?? 'attachment.bin' };
  }

  private async virusTotalLookup(hash: string): Promise<VirusTotalResult | undefined> {
    if (!this.cfg.virusTotalApiKey) return undefined;
    const cached = this.vtCache.get(hash);
    if (cached) return cached;
    try {
      const response = await fetch(`https://www.virustotal.com/api/v3/files/${hash}`, {
        headers: { 'x-apikey': this.cfg.virusTotalApiKey },
        signal: AbortSignal.timeout(15_000),
      });
      if (response.status === 404) {
        const result: VirusTotalResult = { found: false };
        this.vtCache.set(hash, result);
        return result;
      }
      if (!response.ok) {
        return { error: `VirusTotal HTTP ${response.status}` };
      }
      const payload = (await response.json()) as {
        data?: { attributes?: { last_analysis_stats?: Record<string, number> } };
      };
      const stats = payload.data?.attributes?.last_analysis_stats ?? {};
      const total = Object.values(stats).reduce((sum, value) => sum + Number(value ?? 0), 0);
      const result: VirusTotalResult = {
        found: true,
        malicious: Number(stats.malicious ?? 0),
        suspicious: Number(stats.suspicious ?? 0),
        total,
        permalink: `https://www.virustotal.com/gui/file/${hash}`,
      };
      this.vtCache.set(hash, result);
      return result;
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }
}

function normalizedDownloadUrl(input: string): URL {
  const url = assertUcUrl(input);
  if (url.username || url.password || url.port) throw new UcError('Download URLs cannot contain credentials or custom ports.');
  url.hostname = new URL(FORUM_ORIGIN).hostname;
  url.hash = '';
  return url;
}

export function extractDownloadLink(html: string, base: string, fileId: string): string | undefined {
  const $ = load(html);
  for (const anchor of $('a[href]').toArray()) {
    try {
      const url = normalizedDownloadUrl(new URL($(anchor).attr('href')!, base).href);
      if (isAttachmentURL(url) && url.pathname === '/forum/downloads.php' &&
          url.searchParams.get('id') === fileId) {
        return url.href;
      }
    } catch { /* Ignore unrelated or unsupported links on the file page. */ }
  }
  return undefined;
}


