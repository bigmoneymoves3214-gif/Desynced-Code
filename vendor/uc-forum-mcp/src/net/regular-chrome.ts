import { downloadFailure } from './download-response.js';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import type { Browser, Page } from 'playwright';
import { BrowserUnavailableError, CloudflareError, UcError } from '../errors.js';
import { FORUM_BASE } from '../site/urls.js';

const HOME = FORUM_BASE + 'index.php';
const forumScripts = new Set([
  'index.php',
  'showthread.php',
  'showpost.php',
  'forumdisplay.php',
  'search.php',
]);
const readParams = new Set([
  'f',
  't',
  'p',
  'page',
  'searchid',
  's',
  'pp',
  'goto',
  'highlight',
  'order',
  'sort',
  'daysprune',
]);

export function isDownloadListing(url: URL) {
  return (
    url.pathname === '/forum/downloads.php' &&
    url.searchParams.get('do') === 'file' &&
    /^\d+$/.test(url.searchParams.get('id') || '') &&
    [...url.searchParams.keys()].every((key) => ['do', 'id'].includes(key))
  );
}

export function isAttachmentURL(url: URL) {
  if (url.origin !== new URL(FORUM_BASE).origin || url.username || url.password)
    return false;
  if (url.pathname.startsWith('/forum/attachments/')) return true;
  if (url.pathname === '/forum/attachment.php') {
    return (
      /^\d+$/.test(url.searchParams.get('attachmentid') || '') &&
      [...url.searchParams.keys()].every((key) =>
        ['attachmentid', 'd', 'stc', 'thumb'].includes(key),
      )
    );
  }
  const action = url.searchParams.get('act');
  const operation = url.searchParams.get('do');
  return (
    url.pathname === '/forum/downloads.php' &&
    /^\d+$/.test(url.searchParams.get('id') || '') &&
    [...url.searchParams.keys()].every((key) =>
      ['id', 'act', 'do', 'actionhash', 's'].includes(key) && url.searchParams.getAll(key).length === 1,
    ) &&
    ((action === 'down' && (operation === null || operation === 'file')) ||
      (action === null && (operation === 'down' || operation === 'download')))
  );
}

export function isForumRead(input: string): boolean {
  try {
    const url = new URL(input);
    if (
      url.origin !== new URL(FORUM_BASE).origin ||
      url.username ||
      url.password ||
      !url.pathname.startsWith('/forum/')
    )
      return false;
    if (isDownloadListing(url)) return true;
    const path = url.pathname.slice(7);
    if (
      path &&
      !forumScripts.has(path) &&
      !/^(?:[\w-]+\/)+(?:[\w.-]+\.html)?$/i.test(path)
    )
      return false;
    return [...url.searchParams.keys()].every((key) => readParams.has(key));
  } catch {
    return false;
  }
}

export class RegularChrome {
  private pending: Promise<unknown> = Promise.resolve();
  private constructor(
    private browser: Browser,
    private page: Page,
    private timeout: number,
  ) {}

  static async connect(timeout: number): Promise<RegularChrome> {
    const { chromium } = await import('playwright');
    let browser: Browser;
    try {
      browser = await chromium.connectOverCDP('chrome', {
        noDefaults: true,
        timeout: Math.min(timeout, 60000),
      });
    } catch {
      throw new BrowserUnavailableError(
        'Chrome connection is unavailable. This does not mean you are signed out of UnknownCheats.',
        'Open your regular Chrome, enable chrome://inspect/#remote-debugging, then click Connect Chrome and approve Chrome’s connection prompt. Do not sign in to a separate browser.',
      );
    }
    try {
      const context = browser.contexts().find(context => context.pages().some(page => isForumRead(page.url()))) ?? browser.contexts()[0];
      if (!context)
        throw Error('Chrome has no regular browsing context available.');
      const page = await context.newPage();
      page.setDefaultTimeout(timeout);
      return new RegularChrome(browser, page, timeout);
    } catch (error) {
      await browser.close();
      throw error;
    }
  }

  get connected() {
    return this.browser.isConnected();
  }

  private async ensurePage() {
    if (!this.browser.isConnected()) throw new BrowserUnavailableError('Chrome disconnected. Reopen Chrome and use Connect Chrome; the forum login is kept in Chrome.');
    if (this.page.isClosed()) {
      this.page = await this.page.context().newPage();
      this.page.setDefaultTimeout(this.timeout);
    }
  }

  private queued<T>(task: () => Promise<T>, retryClosedTab = true): Promise<T> {
    const next = this.pending.then(async () => {
      await this.ensurePage();
      try { return await task(); }
      catch (error) {
        // The tab-close event can arrive between ensurePage and navigation.
        // Retry reads once, but never repeat a partially written download.
        if (!retryClosedTab || !this.connected || !this.page.isClosed()) throw error;
        await this.ensurePage();
        return task();
      }
    });
    this.pending = next.catch(() => {});
    return next;
  }

  // Check the forum's own account controls. No profile cookies or passwords
  // leave Chrome. Only the tab created by this connector is inspected.
  private async account(): Promise<'member' | 'guest' | 'unverified' | 'verification' | 'unavailable'> {
    return this.page.evaluate((base) => {
      if (
        location.origin !== new URL(base).origin ||
        !location.pathname.startsWith('/forum/')
      )
        return 'unverified';
      if (/maintenance|temporarily unavailable|service unavailable|bad gateway/i.test(document.title + ' ' + (document.querySelector('h1')?.textContent || ''))) return 'unavailable';
      if (/^just a moment|checking your browser/i.test(document.title) ||
          document.querySelector('#challenge-running, #challenge-stage')) return 'verification';
      if (
        document.querySelector(
          'input[name="vb_login_username"], form[action*="login.php?do=login"] input[type="password"]',
        )
      )
        return 'guest';
      const logout = Array.from(
        document.querySelectorAll<HTMLAnchorElement>('a[href*="login.php"]'),
      ).some((a) => {
        const url = new URL(a.href);
        return (
          url.origin === location.origin &&
          url.pathname === '/forum/login.php' &&
          url.searchParams.get('do') === 'logout'
        );
      });
      return logout ? 'member' : 'unverified';
    }, FORUM_BASE);
  }

  private loginInProgress() {
    return this.page.evaluate(() => Array.from(document.querySelectorAll<HTMLInputElement>('input[name="vb_login_username"],input[type="password"]')).some(input => input.value.length > 0)).catch(() => false);
  }

  check(waitForUserMs = 0) {
    return this.queued(async () => {
      let state = await this.account().catch(() => 'unverified' as const);
      // Preserve a verification screen or partly completed sign-in form.
      if (state !== 'verification' && !(state === 'guest' && await this.loginInProgress())) {
        try {
          const response = await this.page.goto(HOME, { waitUntil: 'domcontentloaded' });
          if (response && response.status() >= 500) return 'unavailable' as const;
        } catch (error) {
          if (this.page.isClosed() || !this.connected) throw error;
          // A failed refresh must not erase an observed maintenance page.
          // Keep this conservative: never reuse a stale signed-in verdict.
          const current = await this.account().catch(() => 'unverified' as const);
          return current === 'unavailable' || state === 'unavailable'
            ? 'unavailable' as const : 'unverified' as const;
        }
      }
      const deadline = Date.now() + (waitForUserMs || 4000);
      let focused = false;
      let lastRefresh = Date.now();
      for (;;) {
        state = await this.account().catch(() => 'unverified' as const);
        if (state === 'member' || state === 'unavailable' || (!waitForUserMs && state !== 'unverified') || Date.now() >= deadline || !this.connected)
          return state;
        if (waitForUserMs && !focused && (state === 'guest' || state === 'verification')) {
          await this.page.bringToFront().catch(() => {});
          focused = true;
        }
        // A login completed in another regular Chrome tab shares the session,
        // but this page's DOM is stale until refreshed. Never erase typed fields.
        if (state === 'guest' && Date.now() - lastRefresh >= 5000 && !(await this.loginInProgress())) {
          await this.page.goto(HOME, { waitUntil: 'domcontentloaded' });
          lastRefresh = Date.now();
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    });
  }

  private async read(searchResult = false) {
    const current = this.page.url();
    if (
      !isForumRead(current) &&
      !(searchResult && current === FORUM_BASE + 'search.php?do=process')
    )
      throw Error('Chrome did not return a forum reading page.');
    const result = await this.page.evaluate(
      ({ expected }) => {
        if (location.href !== expected)
          throw Error('Forum tab changed during the request.');
        const copy = document.documentElement.cloneNode(true) as HTMLElement;
        copy
          .querySelectorAll(
            'script,style,input,textarea,select,iframe,object,embed,meta,link,button,[contenteditable]',
          )
          .forEach((el) => el.remove());
        copy
          .querySelectorAll('form')
          .forEach((form) => form.replaceWith(...Array.from(form.childNodes)));
        copy
          .querySelectorAll(
            'a[href*="login.php"],a[href*="securitytoken="],a[href*="logouthash="]',
          )
          .forEach((a) => a.remove());
        return { html: copy.outerHTML, url: location.href };
      },
      { expected: current },
    );
    return { ...result, via: 'browser' as const };
  }

  readPage(url: string) {
    if (!isForumRead(url))
      throw Error(
        'Regular Chrome supports reading forum threads, listings and searches.',
      );
    return this.queued(async () => {
      const response = await this.page.goto(url, {
        waitUntil: 'domcontentloaded',
      });
      const state = await this.account();
      if (state === 'verification') throw new CloudflareError('The forum needs browser verification in your existing Chrome tab. Complete that check; do not switch profiles or sign in again.');
      if (state === 'unavailable' || (response && response.status() >= 500)) throw new UcError('The forum is temporarily unavailable. Retry later; signing in again will not fix site maintenance.');
      if (!response?.ok())
        throw Error(
          'Chrome could not read the forum page (HTTP ' +
            (response?.status() ?? 'unknown') +
            ').',
        );
      return this.read();
    });
  }

  search(fields: Record<string, string>) {
    return this.queued(async () => {
      await this.page.goto(FORUM_BASE + 'search.php', {
        waitUntil: 'domcontentloaded',
      });
      const pageUrl = this.page.url();
      if (!isForumRead(pageUrl))
        throw Error('Chrome did not open the forum search page.');
      await Promise.all([
        this.page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
        this.page.evaluate(
          ({ fields, base }) => {
            if (location.href.split('?')[0] !== base + 'search.php')
              throw Error('Open forum search in Chrome.');
            const form = Array.from(document.forms).find(
              (form) =>
                new URL(form.action).pathname === '/forum/search.php' &&
                form.querySelector('[name="securitytoken"]'),
            );
            if (!form)
              throw Error(
                'Forum search is unavailable. Check your sign-in in Chrome.',
              );
            form.action = base + 'search.php?do=process';
            form.method = 'post';
            for (const [name, value] of Object.entries(fields)) {
              form
                .querySelectorAll('[name="' + name + '"]')
                .forEach((old) => old.remove());
              const el = document.createElement('input');
              el.type = 'hidden';
              el.name = name;
              el.value = value;
              form.append(el);
            }
            HTMLFormElement.prototype.submit.call(form);
          },
          { fields, base: FORUM_BASE },
        ),
      ]);
      return this.read(true);
    });
  }

  download(url: string, destination: string, maxBytes: number) {
    if (!isAttachmentURL(new URL(url)))
      throw Error('Expected an UnknownCheats attachment or Downloads-section download link.');
    return this.queued(async () => {
      if (new URL(this.page.url()).origin !== new URL(FORUM_BASE).origin) {
        await this.page.goto(HOME, { waitUntil: 'domcontentloaded' });
      }
      const reader = await this.page.evaluateHandle(
        async ({ url, maxBytes, origin }) => {
          if (location.origin !== origin)
            throw Error('Open the forum in the connected Chrome tab.');
          const response = await fetch(url, {
            mode: 'same-origin',
            credentials: 'same-origin',
            signal: AbortSignal.timeout(600000),
          });
          const metadata = {
            status: response.status,
            contentType: response.headers.get('content-type') || '',
            contentDisposition: response.headers.get('content-disposition') || '',
            retryAfter: response.headers.get('retry-after'),
          };
          if (response.status !== 200 || !response.body || /(?:text\/html|application\/xhtml\+xml)/i.test(metadata.contentType)) {
            const body = response.body?.getReader();
            const decoder = new TextDecoder();
            let html = '';
            let bytes = 0;
            try {
              while (body && bytes < 64 * 1024) {
                const { done, value } = await body.read();
                if (done) break;
                const part = value.subarray(0, 64 * 1024 - bytes);
                bytes += part.length;
                html += decoder.decode(part, { stream: true });
              }
              html += decoder.decode();
            } finally { await body?.cancel(); }
            return { ...metadata, reader: null, html };
          }
          if (Number(response.headers.get('content-length')) > maxBytes) {
            await response.body.cancel();
            throw Error(`File exceeds the configured download limit of ${Math.round(maxBytes / 1024 / 1024)} MiB.`);
          }
          return { ...metadata, reader: response.body!.getReader({ mode: 'byob' }), html: '' };
        },
        { url, maxBytes, origin: new URL(FORUM_BASE).origin },
      );
      try {
        const metadata = await reader.evaluate(({ reader: stream, ...meta }) => ({ ...meta, accepted: stream !== null }));
        if (!metadata.accepted) throw downloadFailure(metadata.status, metadata.html, metadata.retryAfter);
        let bytes = 0;
        await pipeline(
          async function* () {
            for (;;) {
              const encoded = await reader.evaluate(async ({ reader: stream }) => {
                const { done, value } = await stream!.read(
                  new Uint8Array(64 * 1024),
                );
                if (done) return null;
                let raw = '';
                for (let i = 0; i < value.length; i += 8192) {
                  raw += String.fromCharCode(...value.subarray(i, i + 8192));
                }
                return btoa(raw);
              });
              if (encoded === null) break;
              const chunk = Buffer.from(encoded, 'base64');
              bytes += chunk.length;
              if (bytes > maxBytes)
                throw Error(
                  `File exceeds the configured download limit of ${Math.round(maxBytes / 1024 / 1024)} MiB.`,
                );
              yield chunk;
            }
          },
          createWriteStream(destination, { flags: 'wx', mode: 0o600 }),
        );
        return { contentType: metadata.contentType, contentDisposition: metadata.contentDisposition };
      } finally {
        await reader.evaluate(({ reader: stream }) => stream?.cancel()).catch(() => {});
        await reader.dispose();
      }
    }, false);
  }

  async close() {
    await this.page.close().catch(() => {});
    await this.browser.close().catch(() => {});
  }
}
