import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import path from 'node:path';
import { log } from '../logger.js';

export interface StoredCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires?: number;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: string;
}

const UC_DOMAIN = '.unknowncheats.me';
const HOST = 'www.unknowncheats.me';
const exec = promisify(execFile);

async function protectWindowsCookieFile(file: string): Promise<void> {
  // POSIX mode bits do not restrict Windows access. Set a protected DACL
  // granting only the signed-in account access before writing cookie values.
  const script = "$ErrorActionPreference='Stop';$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User;$acl=New-Object Security.AccessControl.FileSecurity;$acl.SetOwner($sid);$acl.SetAccessRuleProtection($true,$false);$rule=New-Object Security.AccessControl.FileSystemAccessRule($sid,'FullControl','Allow');$acl.AddAccessRule($rule);Set-Acl -LiteralPath $env:UC_PRIVATE_COOKIE_PATH -AclObject $acl";
  const env: NodeJS.ProcessEnv = { ...process.env, UC_PRIVATE_COOKIE_PATH: file };
  // A PowerShell 7 parent can export module paths incompatible with 5.1.
  for (const key of Object.keys(env)) if (key.toLowerCase() === 'psmodulepath') delete env[key];
  await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
    env,
    windowsHide: true,
    timeout: 15000,
  });
}

function normaliseDomain(domain: string): string {
  const trimmed = domain.trim().toLowerCase();
  if (!trimmed) return UC_DOMAIN;
  if (trimmed.startsWith('.')) return trimmed;
  if (trimmed === 'unknowncheats.me' || trimmed === 'www.unknowncheats.me') return UC_DOMAIN;
  return '.' + trimmed;
}

export function domainMatches(cookieDomain: string, host: string): boolean {
  const domain = cookieDomain.toLowerCase().replace(/^\./, '');
  const target = host.toLowerCase();
  return target === domain || target.endsWith('.' + domain);
}

function isExpired(cookie: StoredCookie, now = Date.now()): boolean {
  if (cookie.expires === undefined) return false;
  return cookie.expires * 1000 <= now;
}

function parseSetCookie(raw: string, requestUrl: URL): StoredCookie | null {
  const parts = raw.split(';');
  const pair = parts.shift();
  if (!pair) return null;
  const eq = pair.indexOf('=');
  if (eq <= 0) return null;
  const cookie: StoredCookie = {
    name: pair.slice(0, eq).trim(),
    value: pair.slice(eq + 1).trim(),
    domain: UC_DOMAIN,
    path: '/',
  };
  for (const attribute of parts) {
    const idx = attribute.indexOf('=');
    const key = (idx === -1 ? attribute : attribute.slice(0, idx)).trim().toLowerCase();
    const value = idx === -1 ? '' : attribute.slice(idx + 1).trim();
    switch (key) {
      case 'domain':
        if (value) cookie.domain = normaliseDomain(value);
        break;
      case 'path':
        if (value.startsWith('/')) cookie.path = value;
        break;
      case 'expires': {
        const when = Date.parse(value);
        if (Number.isFinite(when)) cookie.expires = Math.floor(when / 1000);
        break;
      }
      case 'max-age': {
        const seconds = Number(value);
        if (Number.isFinite(seconds)) cookie.expires = Math.floor(Date.now() / 1000) + seconds;
        break;
      }
      case 'secure':
        cookie.secure = true;
        break;
      case 'httponly':
        cookie.httpOnly = true;
        break;
      case 'samesite':
        cookie.sameSite = value;
        break;
      default:
        break;
    }
  }
  if (!cookie.domain) cookie.domain = normaliseDomain(requestUrl.hostname);
  return cookie;
}

function cookieKey(cookie: StoredCookie): string {
  return `${cookie.domain}|${cookie.path}|${cookie.name}`;
}

export class CookieStore {
  private cookies = new Map<string, StoredCookie>();

  get size(): number {
    return [...this.cookies.values()].filter((cookie) => !isExpired(cookie)).length;
  }

  clear(): void {
    this.cookies.clear();
  }

  /** True when a vBulletin login cookie is present (the site sets it on sign-in). */
  hasSession(): boolean {
    return this.names().includes('bb_userid');
  }

  names(): string[] {
    return [...this.cookies.values()]
      .filter((cookie) => !isExpired(cookie))
      .map((cookie) => cookie.name);
  }

  /** Parse a raw `Cookie:` header value, e.g. "bb_userid=1; bb_password=abc". */
  addFromHeader(header: string): void {
    for (const chunk of header.split(';')) {
      const eq = chunk.indexOf('=');
      if (eq <= 0) continue;
      const name = chunk.slice(0, eq).trim();
      const value = chunk.slice(eq + 1).trim();
      if (!name) continue;
      const cookie: StoredCookie = { name, value, domain: UC_DOMAIN, path: '/' };
      this.cookies.set(cookieKey(cookie), cookie);
    }
  }

  /** Merge a Playwright/Chrome style cookie object. */
  add(cookie: StoredCookie): void {
    const normalised: StoredCookie = {
      name: cookie.name,
      value: cookie.value,
      domain: normaliseDomain(cookie.domain || UC_DOMAIN),
      path: cookie.path || '/',
      secure: cookie.secure,
      httpOnly: cookie.httpOnly,
      sameSite: cookie.sameSite,
    };
    if (cookie.expires !== undefined && cookie.expires >= 0) {
      normalised.expires = cookie.expires > 1e12 ? Math.floor(cookie.expires / 1000) : cookie.expires;
    }
    this.cookies.set(cookieKey(normalised), normalised);
  }

  mergeSetCookie(headers: string[], requestUrl: string): void {
    const url = new URL(requestUrl);
    for (const header of headers) {
      const cookie = parseSetCookie(header, url);
      if (!cookie) continue;
      if (cookie.expires !== undefined && cookie.expires * 1000 <= Date.now()) {
        this.cookies.delete(cookieKey(cookie));
        continue;
      }
      this.cookies.set(cookieKey(cookie), cookie);
    }
  }

  header(url: string): string {
    let host = HOST;
    let pathname = '/';
    let secure = true;
    try {
      const parsed = new URL(url);
      host = parsed.hostname;
      pathname = parsed.pathname || '/';
      secure = parsed.protocol === 'https:';
    } catch {
      // fall back to UC defaults
    }
    const pairs: string[] = [];
    for (const cookie of this.cookies.values()) {
      if (isExpired(cookie)) continue;
      if (!domainMatches(cookie.domain, host)) continue;
      if (!pathname.startsWith(cookie.path)) continue;
      if (cookie.secure && !secure) continue;
      pairs.push(`${cookie.name}=${cookie.value}`);
    }
    return pairs.join('; ');
  }

  toJSON(): { savedAt: string; cookies: StoredCookie[] } {
    return {
      savedAt: new Date().toISOString(),
      cookies: [...this.cookies.values()].filter((cookie) => !isExpired(cookie)),
    };
  }

  /** Load cookies from JSON (Playwright storage state, extension export) or Netscape cookies.txt. */
  async loadFile(file: string): Promise<boolean> {
    let raw: string;
    try {
      raw = await readFile(file, 'utf8');
    } catch {
      return false;
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      const list = Array.isArray(parsed)
        ? parsed
        : ((parsed as { cookies?: unknown }).cookies as unknown) ?? [];
      if (!Array.isArray(list)) return false;
      let added = 0;
      for (const entry of list) {
        if (!entry || typeof entry !== 'object') continue;
        const record = entry as Record<string, unknown>;
        const name = typeof record.name === 'string' ? record.name : undefined;
        const value = typeof record.value === 'string' ? record.value : undefined;
        if (!name || value === undefined) continue;
        this.add({
          name,
          value,
          domain: typeof record.domain === 'string' ? record.domain : UC_DOMAIN,
          path: typeof record.path === 'string' ? record.path : '/',
          expires: typeof record.expires === 'number' ? record.expires : undefined,
          secure: typeof record.secure === 'boolean' ? record.secure : undefined,
          httpOnly: typeof record.httpOnly === 'boolean' ? record.httpOnly : undefined,
          sameSite: typeof record.sameSite === 'string' ? record.sameSite : undefined,
        });
        added += 1;
      }
      log.debug('loaded cookies from json', { file, added });
      return added > 0;
    } catch {
      return this.loadNetscape(raw);
    }
  }

  loadNetscape(text: string): boolean {
    let added = 0;
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const httpOnly = trimmed.startsWith('#HttpOnly_');
      const content = httpOnly ? trimmed.slice('#HttpOnly_'.length) : trimmed;
      if (content.startsWith('#')) continue;
      const fields = content.split('\t');
      if (fields.length < 7) continue;
      const [domain, , cookiePath, secure, expiry, name, ...rest] = fields;
      if (!domain || !name) continue;
      this.add({
        name,
        value: rest.join('\t'),
        domain,
        path: cookiePath || '/',
        secure: secure.toUpperCase() === 'TRUE',
        httpOnly,
        expires: Number(expiry) > 0 ? Number(expiry) : undefined,
      });
      added += 1;
    }
    log.debug('loaded cookies from netscape file', { added });
    return added > 0;
  }

  async persist(file: string): Promise<void> {
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, '', { flag: 'wx', mode: 0o600 });
      if (process.platform === 'win32') await protectWindowsCookieFile(temp);
      await writeFile(temp, JSON.stringify(this.toJSON(), null, 2), { encoding: 'utf8' });
      await rename(temp, file);
    } finally {
      await rm(temp, { force: true });
    }
  }
}

