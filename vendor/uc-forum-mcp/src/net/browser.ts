import { mkdtemp, readdir, rm, stat, rename, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Browser, BrowserContext, Page } from 'playwright';
import type { Config } from '../config.js';
import { BrowserUnavailableError, CloudflareError, NotFoundError, UcError } from '../errors.js';
import { log } from '../logger.js';
import { looksLikeChallengeHtml, looksLikeNotFound } from './http.js';
import { detectLogin } from './login.js';
import type { CookieStore } from './cookies.js';

type CdpSession = Awaited<ReturnType<BrowserContext['newCDPSession']>>;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const IGNORABLE_NAV = /net::ERR_ABORTED|Navigation interrupted|Target closed|frame was detached|Timeout \d+ms exceeded/i;

export interface BrowserFetchResult {
  html: string;
  finalUrl: string;
}

export interface BrowserLoginResult {
  loggedIn: boolean;
  username?: string;
  finalUrl: string;
}

export class BrowserSession {
  private closed = false;
  private lastCookieSync = 0;

  private constructor(
    private readonly cfg: Config,
    private readonly cookies: CookieStore,
    private readonly context: BrowserContext,
    private readonly page: Page,
    readonly channel: string,
    readonly headless: boolean,
    private readonly attachedBrowser: Browser | null = null,
  ) {
    this.page.setDefaultTimeout(cfg.navTimeoutMs);
  }

  static async open(
    cfg: Config,
    cookies: CookieStore,
    options: { headless?: boolean } = {},
  ): Promise<BrowserSession> {
    const headless = options.headless ?? cfg.headless;
    let chromium: typeof import('playwright').chromium;
    try {
      ({ chromium } = await import('playwright'));
    } catch {
      throw new BrowserUnavailableError(
        'Playwright is not installed.',
        'Run `npm install` inside uc-forum-mcp, then `npx playwright install chromium` (or set UC_CHROME_CHANNEL=chrome to use an installed Chrome).',
      );
    }

    if (cfg.cdpUrl) {
      let browser: Browser;
      try {
        browser = await chromium.connectOverCDP(cfg.cdpUrl);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new BrowserUnavailableError(
          `Could not attach to the browser at ${cfg.cdpUrl}: ${message}`,
          'Start Chrome with `--remote-debugging-port=9222` (use your own --user-data-dir), sign in to UnknownCheats there, then retry.',
        );
      }
      const context = browser.contexts()[0] ?? (await browser.newContext());
      const existing = context.pages().find((candidate) => candidate.url().includes('unknowncheats.me'));
      const page = existing ?? context.pages()[0] ?? (await context.newPage());
      const session = new BrowserSession(cfg, cookies, context, page, 'cdp', false, browser);
      await session.seedCookies();
      const realUserAgent = await page.evaluate(() => navigator.userAgent).catch(() => undefined);
      if (realUserAgent) cfg.userAgent = realUserAgent;
      log.debug('attached to an existing browser over CDP', { url: cfg.cdpUrl });
      return session;
    }
    const attempts: Array<{ channel?: string; executablePath?: string; label: string }> = [];
    if (cfg.chromePath) {
      attempts.push({ executablePath: cfg.chromePath, label: cfg.chromePath });
    } else if (cfg.chromeChannel) {
      attempts.push({ channel: cfg.chromeChannel, label: cfg.chromeChannel });
    } else {
      attempts.push({ channel: 'chrome', label: 'chrome' });
      attempts.push({ channel: 'msedge', label: 'msedge' });
      attempts.push({ label: 'bundled chromium' });
    }

    let lastError: unknown;
    for (const attempt of attempts) {
      try {
        const context = await chromium.launchPersistentContext(cfg.profileDir, {
          headless,
          ...(attempt.channel ? { channel: attempt.channel } : {}),
          ...(attempt.executablePath ? { executablePath: attempt.executablePath } : {}),
          viewport: { width: 1440, height: 900 },
          locale: 'en-US',
          args: ['--no-first-run'],
        });
        const page = context.pages()[0] ?? (await context.newPage());
        const session = new BrowserSession(cfg, cookies, context, page, attempt.label, headless);
        await session.seedCookies();
        const realUserAgent = await page.evaluate(() => navigator.userAgent).catch(() => undefined);
        if (realUserAgent) cfg.userAgent = realUserAgent;
        log.debug('browser started', { channel: attempt.label, headless, userAgent: cfg.userAgent });
        return session;
      } catch (error) {
        lastError = error;
        log.debug('browser launch attempt failed', {
          channel: attempt.label,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    throw new BrowserUnavailableError(
      `Could not start a browser: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
      'Install Chrome, or run `npx playwright install chromium` inside uc-forum-mcp, or set UC_CHROME_PATH.',
    );
  }

  private async seedCookies(): Promise<void> {
    const cookieHeader = this.cookies.header('https://www.unknowncheats.me/forum/');
    if (!cookieHeader) return;
    const pairs = cookieHeader.split('; ').map((pair) => {
      const eq = pair.indexOf('=');
      return { name: pair.slice(0, eq), value: pair.slice(eq + 1) };
    });
    try {
      await this.context.addCookies(
        pairs.map((pair) => ({
          ...pair,
          domain: '.unknowncheats.me',
          path: '/',
          secure: true,
        })),
      );
    } catch (error) {
      log.debug('could not seed cookies', { error: error instanceof Error ? error.message : String(error) });
    }
  }

  get currentPage(): Page {
    return this.page;
  }

  async fetch(url: string, options: { challengeWaitMs?: number } = {}): Promise<BrowserFetchResult> {
    if (this.closed) throw new BrowserUnavailableError('Browser session is closed.');
    let html = '';
    try {
      await this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: this.cfg.navTimeoutMs });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!IGNORABLE_NAV.test(message)) {
        throw new UcError(`Browser navigation failed for ${url}: ${message}`);
      }
    }
    html = await this.page.content();
    if (looksLikeChallengeHtml(html)) {
      html = await this.waitForChallenge(options.challengeWaitMs ?? this.cfg.challengeWaitMs);
    }
    const finalUrl = this.page.url();
    if (looksLikeNotFound(200, html)) {
      throw new NotFoundError(`Page not found: ${url}`);
    }
    await this.syncCookies();
    return { html, finalUrl };
  }

  private async waitForChallenge(waitMs: number): Promise<string> {
    // A headless browser rarely clears an interactive check; fail fast instead
    // of making every request wait the full budget.
    const budget = this.headless ? Math.min(waitMs, 15_000) : waitMs;
    const started = Date.now();
    const deadline = started + budget;
    let reloaded = false;
    if (this.headless) {
      log.warn('Cloudflare challenge shown in headless browser; waiting briefly');
    } else {
      log.warn('Cloudflare challenge detected - complete it in the opened browser window if it does not pass automatically');
    }
    while (Date.now() < deadline) {
      await sleep(1000);
      let html = '';
      try {
        html = await this.page.content();
      } catch {
        continue;
      }
      if (!looksLikeChallengeHtml(html)) return html;
      if (!reloaded && Date.now() - started > 8000) {
        reloaded = true;
        log.debug('challenge did not clear on its own; reloading once');
        await this.page
          .reload({ waitUntil: 'domcontentloaded', timeout: Math.min(this.cfg.navTimeoutMs, 20_000) })
          .catch(() => undefined);
      }
    }
    throw new CloudflareError(
      'Cloudflare is still challenging this browser session.',
      this.headless
        ? 'Set UC_HEADLESS=0 and run `node dist/index.js login` once to pass the check in a visible browser; the session is then reused.'
        : 'Finish the challenge in the browser window, or run `node dist/index.js login` again.',
    );
  }

  private async syncCookies(): Promise<void> {
    if (Date.now() - this.lastCookieSync < 3000) return;
    this.lastCookieSync = Date.now();
    try {
      const cookies = await this.context.cookies('https://www.unknowncheats.me');
      for (const cookie of cookies) {
        this.cookies.add({
          name: cookie.name,
          value: cookie.value,
          domain: cookie.domain,
          path: cookie.path,
          expires: cookie.expires,
          secure: cookie.secure,
          httpOnly: cookie.httpOnly,
          sameSite: cookie.sameSite,
        });
      }
      await this.cookies.persist(this.cfg.cookieFile);
    } catch (error) {
      log.debug('cookie sync failed', { error: error instanceof Error ? error.message : String(error) });
    }
  }

  async waitForLogin(timeoutMs: number): Promise<BrowserLoginResult> {
    // Do not navigate away from a Cloudflare check or a half-filled login form.
    if (!this.page.url().includes('unknowncheats.me')) {
      await this.page.goto('https://www.unknowncheats.me/forum/index.php', {
        waitUntil: 'domcontentloaded',
        timeout: this.cfg.navTimeoutMs,
      }).catch(() => undefined);
    }
    const deadline = Date.now() + timeoutMs;
    let warnedAboutChallenge = false;
    while (Date.now() < deadline) {
      const html = await this.page.content().catch(() => '');
      if (looksLikeChallengeHtml(html)) {
        if (!warnedAboutChallenge) {
          warnedAboutChallenge = true;
          log.warn(
            'Cloudflare is checking the browser; if you see a "verify you are human" box, click it in the opened window',
          );
        }
        await sleep(1500);
        continue;
      }
      const loggedIn = detectLogin(html, this.page.url(), (await this.context.cookies('https://www.unknowncheats.me')).some(cookie=>cookie.name==='bb_userid'&&cookie.value!=='0'));
      if (loggedIn) {
        const username = /Welcome,\s*<[^>]*>([^<]+)</i.exec(html)?.[1]?.trim();
        await this.syncCookies();
        return { loggedIn: true, username, finalUrl: this.page.url() };
      }
      await sleep(1500);
    }
    return { loggedIn: false, finalUrl: this.page.url() };
  }

  async download(url: string, destination: string, maxBytes: number): Promise<{ bytes: number }> {
    if (this.closed) throw new BrowserUnavailableError('Browser session is closed.');
    const workDir = await mkdtemp(path.join(os.tmpdir(), 'uc-mcp-dl-'));
    const client: CdpSession = await this.context.newCDPSession(this.page);
    await client.send('Browser.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: workDir,
      eventsEnabled: true,
    });

    let suggested = 'download.bin';
    let resolveDone: (file: string) => void = () => undefined;
    let rejectDone: (error: Error) => void = () => undefined;
    const done = new Promise<string>((resolve, reject) => {
      resolveDone = resolve;
      rejectDone = reject;
    });
    const timer = setTimeout(() => rejectDone(new UcError('Download timed out after 180 seconds.')), 180_000);

    client.on('Browser.downloadWillBegin', (event: { suggestedFilename?: string }) => {
      if (event.suggestedFilename) suggested = event.suggestedFilename;
    });
    client.on('Browser.downloadProgress', (event: { state?: string; receivedBytes?: number; totalBytes?: number }) => {
      if (event.state === 'completed') {
        resolveDone(suggested);
      } else if (event.state === 'canceled') {
        rejectDone(new UcError('The forum cancelled the download (login may be required).'));
      } else if ((event.receivedBytes ?? 0) > maxBytes) {
        rejectDone(new UcError(`Download exceeds the configured limit of ${Math.round(maxBytes / 1024 / 1024)} MB.`));
      }
    });

    let settled = false;
    void done
      .finally(() => {
        settled = true;
      })
      .catch(() => undefined);

    try {
      const outcome = await Promise.race([
        done.then(() => 'download' as const).catch(() => 'failed' as const),
        this.page
          .goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 })
          .then(() => 'page' as const)
          .catch(() => 'aborted' as const),
      ]);
      if (outcome === 'page') {
        await sleep(3000);
        if (!settled) {
          throw new UcError(
            'The link opened a web page instead of a file (login or permission required).',
          );
        }
      }
      const filename = await done;
      const source = path.join(workDir, filename);
      const info = await stat(source).catch(() => undefined);
      if (!info) {
        const files = await readdir(workDir).catch(() => []);
        const fallback = files.find((file) => !file.endsWith('.crdownload') && !file.endsWith('.part'));
        if (!fallback) throw new UcError('Download finished but no file was written.');
        return await moveDownload(path.join(workDir, fallback), destination, maxBytes);
      }
      return await moveDownload(source, destination, maxBytes);
    } finally {
      clearTimeout(timer);
      await client.detach().catch(() => undefined);
      await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** POSTs a form the way a browser would (needed for forum search behind Cloudflare). */
  async submitForm(url: string, fields: Record<string, string>): Promise<BrowserFetchResult> {
    if (this.closed) throw new BrowserUnavailableError('Browser session is closed.');
    try {
      await this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: this.cfg.navTimeoutMs });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!IGNORABLE_NAV.test(message)) throw new UcError(`Browser navigation failed: ${message}`);
    }
    const navigation = this.page
      .waitForNavigation({ waitUntil: 'domcontentloaded', timeout: this.cfg.navTimeoutMs })
      .catch(() => null);
    await this.page.evaluate(
      (payload: { action: string; fields: Array<[string, string]> }) => {
        const form = document.createElement('form');
        form.method = 'POST';
        form.action = payload.action;
        for (const [name, value] of payload.fields) {
          const input = document.createElement('input');
          input.type = 'hidden';
          input.name = name;
          input.value = value;
          form.appendChild(input);
        }
        document.body.appendChild(form);
        form.submit();
      },
      { action: url, fields: Object.entries(fields) },
    );
    await navigation;
    let html = await this.page.content();
    if (looksLikeChallengeHtml(html)) html = await this.waitForChallenge(this.cfg.challengeWaitMs);
    await this.syncCookies();
    return { html, finalUrl: this.page.url() };
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.attachedBrowser) {
      // Disconnect only: the user's own Chrome window must stay open.
      await this.attachedBrowser.close().catch(() => undefined);
      return;
    }
    await this.context.close().catch(() => undefined);
  }
}

async function moveDownload(source: string, destination: string, maxBytes: number) {
  const info = await stat(source);
  if (info.size > maxBytes) {
    throw new UcError(`Downloaded file is larger than the configured limit of ${Math.round(maxBytes / 1024 / 1024)} MB.`);
  }
  await mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
  await rename(source, destination);
  return { bytes: info.size };
}

