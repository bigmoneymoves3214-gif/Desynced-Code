import { downloadFailure } from './download-response.js';
import { DownloadCooldownError } from '../errors.js';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import type { Config } from '../config.js';
import { CloudflareError, LoginRequiredError, UcError } from '../errors.js';
import { log } from '../logger.js';
import { assertUcUrl } from '../site/urls.js';
import type { CookieStore } from './cookies.js';

export interface HttpResult {
  status: number;
  headers: Headers;
  body: Buffer;
  url: string;
  contentType: string;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Serialises requests with a minimum gap so the forum is never hammered. */
export class RateLimiter {
  private tail: Promise<void> = Promise.resolve();
  private nextAt = 0;

  constructor(private readonly minIntervalMs: number) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    const previous = this.tail;
    let release: () => void = () => undefined;
    this.tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      const wait = this.nextAt - Date.now();
      if (wait > 0) await sleep(wait);
      this.nextAt = Date.now() + this.minIntervalMs + Math.floor(Math.random() * 250);
      return await task();
    } finally {
      release();
    }
  }
}

const CF_MARKERS = [
  'Just a moment...',
  'Checking your browser',
  'cf-browser-verification',
  'cf-challenge',
  'Enable JavaScript and cookies to continue',
  'openwaf/challenge',
  'Verifying your browser',
];

export function looksLikeChallenge(status: number, headers: Headers, bodyText: string): boolean {
  if (headers.get('cf-mitigated')?.toLowerCase() === 'challenge') return true;
  const markerHit = CF_MARKERS.some((marker) => bodyText.includes(marker));
  const challengeScript =
    bodyText.includes('/cdn-cgi/challenge-platform') || bodyText.includes('openwaf/challenge');
  if (status === 403 || status === 503) {
    return challengeScript || (markerHit && bodyText.length < 20_000);
  }
  return markerHit && challengeScript;
}

/** Heuristic for a Cloudflare/interstitial page in already-rendered HTML. */
export function looksLikeChallengeHtml(html: string): boolean {
  if (html.includes('/cdn-cgi/challenge-platform') || html.includes('openwaf/challenge')) return true;
  return html.length < 60_000 && CF_MARKERS.some((marker) => html.includes(marker));
}

export function looksLikeLoginWall(bodyText: string): boolean {
  return bodyText.includes('You are not logged in or you do not have permission');
}

export function looksLikeNotFound(status: number, bodyText: string): boolean {
  return (
    status === 404 ||
    /<title>\s*404 Not Found\s*<\/title>/i.test(bodyText) ||
    bodyText.includes('The requested URL was not found on this server')
  );
}

export function decodeBody(body: Buffer, contentType: string | null): string {
  const charset = /charset=([^;\s]+)/i.exec(contentType ?? '')?.[1]?.replace(/"/g, '').toLowerCase();
  const candidates = charset ? [charset] : ['utf-8'];
  for (const candidate of candidates) {
    try {
      return new TextDecoder(candidate, { fatal: false }).decode(body);
    } catch {
      // unknown label, fall through
    }
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(body);
}

function setCookieHeaders(headers: Headers): string[] {
  const getter = (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  if (typeof getter === 'function') return getter.call(headers);
  const single = headers.get('set-cookie');
  return single ? [single] : [];
}

export interface RequestOptions {
  method?: 'GET' | 'POST';
  form?: Record<string, string>;
  referer?: string;
  accept?: string;
  timeoutMs?: number;
  retries?: number;
}

export class HttpClient {
  constructor(
    private readonly cfg: Config,
    private readonly cookies: CookieStore,
    private readonly limiter: RateLimiter,
  ) {}

  async get(url: string, options: RequestOptions = {}): Promise<HttpResult> {
    return this.request(url, { ...options, method: 'GET' });
  }

  async postForm(url: string, form: Record<string, string>, options: RequestOptions = {}): Promise<HttpResult> {
    return this.request(url, { ...options, method: 'POST', form });
  }

  async request(input: string, options: RequestOptions = {}): Promise<HttpResult> {
    const method = options.method ?? 'GET';
    let current = assertUcUrl(input).toString();
    let form = options.form;
    const maxRedirects = 5;
    const retries = options.retries ?? 1;

    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const headers = new Headers({
        'User-Agent': this.cfg.userAgent,
        Accept: options.accept ?? 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache',
        'Upgrade-Insecure-Requests': '1',
      });
      if (options.referer) headers.set('Referer', options.referer);
      const cookieHeader = this.cookies.header(current);
      if (cookieHeader) headers.set('Cookie', cookieHeader);

      let body: string | undefined;
      if (method === 'POST' && form) {
        body = new URLSearchParams(form).toString();
        headers.set('Content-Type', 'application/x-www-form-urlencoded');
      }

      let response: Response;
      try {
        response = await this.limiter.run(() =>
          fetch(current, {
            method,
            headers,
            body,
            redirect: 'manual',
            signal: AbortSignal.timeout(options.timeoutMs ?? 30_000),
          }),
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new UcError(`Request to ${current} failed: ${message}`);
      }

      this.cookies.mergeSetCookie(setCookieHeaders(response.headers), current);

      if ((response.status === 429 || response.status === 503) && retries > 0) {
        const retryAfter = Number(response.headers.get('retry-after') ?? '2');
        const waitMs = Number.isFinite(retryAfter) ? Math.min(retryAfter * 1000, 15_000) : 2_000;
        log.warn('rate limited by forum, backing off', { url: current, waitMs });
        await response.arrayBuffer().catch(() => undefined);
        await sleep(waitMs);
        return this.request(current, { ...options, retries: retries - 1 });
      }

      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location) {
        current = assertUcUrl(new URL(location, current).toString()).toString();
        await response.arrayBuffer().catch(() => undefined);
        if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === 'POST')) {
          form = undefined;
        }
        continue;
      }

      const buffer = Buffer.from(await response.arrayBuffer());
      const contentType = response.headers.get('content-type') ?? '';
      const text = decodeBody(buffer, contentType);
      if (looksLikeChallenge(response.status, response.headers, text)) {
        throw new CloudflareError(
          'Cloudflare blocked the plain HTTP request.',
          'Run `node dist/index.js login` once to create a browser session; the server also falls back to a real browser automatically when one is available.',
        );
      }
      return { status: response.status, headers: response.headers, body: buffer, url: current, contentType };
    }
    throw new UcError(`Too many redirects while fetching ${input}`);
  }

  async getText(url: string, options: RequestOptions = {}): Promise<{ text: string; result: HttpResult }> {
    const result = await this.get(url, options);
    return { text: decodeBody(result.body, result.contentType), result };
  }

  async postFormText(
    url: string,
    form: Record<string, string>,
    options: RequestOptions = {},
  ): Promise<{ text: string; result: HttpResult }> {
    const result = await this.postForm(url, form, options);
    return { text: decodeBody(result.body, result.contentType), result };
  }

  /**
   * Streams a file to disk while enforcing a byte cap (never buffers the whole
   * file in memory) and returns hashes for reputation lookups.
   */
  async downloadTo(
    input: string,
    destination: string,
    maxBytes: number,
  ): Promise<{
    bytes: number;
    contentType: string;
    contentDisposition?: string;
    finalUrl: string;
    sha256: string;
    md5: string;
  }> {
    let current = assertUcUrl(input).toString();
    for (let hop = 0; hop <= 5; hop += 1) {
      const headers = new Headers({
        'User-Agent': this.cfg.userAgent,
        Accept: '*/*',
        'Accept-Language': 'en-US,en;q=0.9',
        Referer: 'https://www.unknowncheats.me/forum/',
      });
      const cookieHeader = this.cookies.header(current);
      if (cookieHeader) headers.set('Cookie', cookieHeader);

      const response = await this.limiter.run(() =>
        fetch(current, { headers, redirect: 'manual', signal: AbortSignal.timeout(180_000) }),
      );
      this.cookies.mergeSetCookie(setCookieHeaders(response.headers), current);

      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location) {
        current = assertUcUrl(new URL(location, current).toString()).toString();
        await response.arrayBuffer().catch(() => undefined);
        continue;
      }

      const contentType = response.headers.get('content-type') ?? '';
      if (contentType.includes('text/html')) {
        const preview = await response.text().catch(() => '');
        const failure = downloadFailure(response.status, preview, response.headers.get('retry-after'));
        if (failure instanceof DownloadCooldownError) throw failure;
        if (looksLikeChallenge(response.status, response.headers, preview)) {
          throw new CloudflareError(
            'Cloudflare blocked the file download.',
            'Run `node dist/index.js login` to keep a browser session, then retry.',
          );
        }
        if (looksLikeLoginWall(preview)) {
          throw new LoginRequiredError(
            'The forum refused this download: login or a higher account level is required.',
            'Log in with `node dist/index.js login` using your own account, then retry.',
          );
        }
        throw new UcError(
          `The server returned an HTML page instead of a file (HTTP ${response.status}). The attachment may need a logged-in session.`,
        );
      }
      if (response.status === 429) throw downloadFailure(429, '', response.headers.get('retry-after'));
      if (response.status !== 200) {
        const suffix = response.status === 403 ? ' (login or permission required)' : '';
        throw new UcError(`Download failed with HTTP ${response.status}${suffix}.`);
      }
      const declared = Number(response.headers.get('content-length') ?? '0');
      if (Number.isFinite(declared) && declared > maxBytes) {
        throw new UcError(
          `File is ${Math.round(declared / 1024 / 1024)} MB, above the configured limit of ${Math.round(maxBytes / 1024 / 1024)} MB.`,
        );
      }

      const sha256 = createHash('sha256');
      const md5 = createHash('md5');
      await mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
      const part = `${destination}.part-${process.pid}-${randomUUID().slice(0, 8)}`;
      const handle = await open(part, 'w', 0o600);
      let bytes = 0;
      try {
        const reader = response.body?.getReader();
        if (!reader) throw new UcError('Empty response body.');
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          bytes += value.byteLength;
          if (bytes > maxBytes) {
            await reader.cancel().catch(() => undefined);
            throw new UcError(
              `File exceeds the configured limit of ${Math.round(maxBytes / 1024 / 1024)} MB.`,
            );
          }
          const chunk = Buffer.from(value);
          sha256.update(chunk);
          md5.update(chunk);
          await handle.write(chunk);
        }
        await handle.close();
        await rename(part, destination);
      } catch (error) {
        await handle.close().catch(() => undefined);
        await rm(part, { force: true }).catch(() => undefined);
        throw error;
      }
      return {
        bytes,
        contentType,
        contentDisposition: response.headers.get('content-disposition') ?? undefined,
        finalUrl: current,
        sha256: sha256.digest('hex'),
        md5: md5.digest('hex'),
      };
    }
    throw new UcError(`Too many redirects while downloading ${input}`);
  }
}

