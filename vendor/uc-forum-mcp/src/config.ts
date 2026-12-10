import os from 'node:os';
import path from 'node:path';

export type BrowserMode = 'auto' | 'off' | 'always';
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface Config {
  dataDir: string;
  downloadDir: string;
  cookieFile: string;
  profileDir: string;
  cookieHeader?: string;
  browserMode: BrowserMode;
  connector?: 'chrome' | 'separate';
  headless: boolean;
  chromeChannel?: string;
  chromePath?: string;
  cdpUrl?: string;
  userAgent: string;
  requestDelayMs: number;
  cacheTtlMs: number;
  maxDownloadBytes: number;
  navTimeoutMs: number;
  challengeWaitMs: number;
  loginTimeoutMs: number;
  virusTotalApiKey?: string;
  logLevel: LogLevel;
}

export const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const FORUM_BASE = 'https://www.unknowncheats.me/forum/';

function expandHome(value: string): string {
  if (value === '~') return os.homedir();
  if (value.startsWith('~/')) return path.join(os.homedir(), value.slice(2));
  return value;
}

export function envString(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const raw = env[name];
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function envNumber(env: NodeJS.ProcessEnv, name: string, fallback: number, min: number, max: number): number {
  const raw = envString(env, name);
  if (raw === undefined) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function envBool(env: NodeJS.ProcessEnv, name: string, fallback: boolean): boolean {
  const raw = envString(env, name)?.toLowerCase();
  if (raw === undefined) return fallback;
  if (['1', 'true', 'yes', 'on'].includes(raw)) return true;
  if (['0', 'false', 'no', 'off'].includes(raw)) return false;
  return fallback;
}

function envEnum<T extends string>(
  env: NodeJS.ProcessEnv,
  name: string,
  allowed: readonly T[],
  fallback: T,
): T {
  const raw = envString(env, name)?.toLowerCase();
  if (raw && (allowed as readonly string[]).includes(raw)) return raw as T;
  return fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const dataDir = path.resolve(
    expandHome(envString(env, 'UC_MCP_DATA_DIR') ?? path.join(os.homedir(), '.uc-mcp')),
  );
  const downloadDir = path.resolve(
    expandHome(envString(env, 'UC_MCP_DOWNLOAD_DIR') ?? path.join(dataDir, 'downloads')),
  );
  const cookieFile = path.resolve(
    expandHome(envString(env, 'UC_COOKIE_FILE') ?? path.join(dataDir, 'cookies.json')),
  );
  const profileDir = path.resolve(
    expandHome(envString(env, 'UC_PROFILE_DIR') ?? path.join(dataDir, 'profile')),
  );
  return {
    dataDir,
    downloadDir,
    cookieFile,
    profileDir,
    cookieHeader: envString(env, 'UC_COOKIE'),
    connector: envString(env, 'UC_CONNECTOR') === undefined ? undefined : envEnum(env, 'UC_CONNECTOR', ['chrome', 'separate'] as const, 'chrome'),
    browserMode: envEnum(env, 'UC_BROWSER', ['auto', 'off', 'always'] as const, 'auto'),
    headless: envBool(env, 'UC_HEADLESS', true),
    chromeChannel: envString(env, 'UC_CHROME_CHANNEL'),
    chromePath: envString(env, 'UC_CHROME_PATH'),
    cdpUrl: envString(env, 'UC_CDP_URL'),
    userAgent: envString(env, 'UC_USER_AGENT') ?? DEFAULT_USER_AGENT,
    requestDelayMs: envNumber(env, 'UC_REQUEST_DELAY_MS', 1200, 0, 60_000),
    cacheTtlMs: envNumber(env, 'UC_CACHE_TTL_S', 600, 0, 86_400) * 1000,
    maxDownloadBytes: envNumber(env, 'UC_MAX_DOWNLOAD_MB', 512, 1, 4096) * 1024 * 1024,
    navTimeoutMs: envNumber(env, 'UC_NAV_TIMEOUT_MS', 45_000, 5_000, 180_000),
    challengeWaitMs: envNumber(env, 'UC_CHALLENGE_WAIT_MS', 60_000, 0, 300_000),
    loginTimeoutMs: envNumber(env, 'UC_LOGIN_TIMEOUT_S', 300, 30, 1800) * 1000,
    virusTotalApiKey: envString(env, 'VIRUSTOTAL_API_KEY'),
    logLevel: envEnum(env, 'UC_LOG_LEVEL', ['debug', 'info', 'warn', 'error'] as const, 'info'),
  };
}

