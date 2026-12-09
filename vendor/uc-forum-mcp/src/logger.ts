import type { LogLevel } from './config.js';

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

let threshold = ORDER.info;

export function setLogLevel(level: LogLevel): void {
  threshold = ORDER[level];
}

/**
 * All diagnostics go to stderr: stdout is reserved for the MCP protocol.
 */
function write(level: LogLevel, message: string, extra?: unknown): void {
  if (ORDER[level] < threshold) return;
  const suffix = extra === undefined ? '' : ' ' + safeJson(extra);
  process.stderr.write(`[uc-mcp] ${level}: ${message}${suffix}\n`);
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export const log = {
  debug: (message: string, extra?: unknown) => write('debug', message, extra),
  info: (message: string, extra?: unknown) => write('info', message, extra),
  warn: (message: string, extra?: unknown) => write('warn', message, extra),
  error: (message: string, extra?: unknown) => write('error', message, extra),
};

