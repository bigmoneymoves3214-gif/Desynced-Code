import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';

test('uses sensible defaults', () => {
  const cfg = loadConfig({} as NodeJS.ProcessEnv);
  assert.equal(cfg.dataDir, path.join(os.homedir(), '.uc-mcp'));
  assert.equal(cfg.downloadDir, path.join(os.homedir(), '.uc-mcp', 'downloads'));
  assert.equal(cfg.browserMode, 'auto');
  assert.equal(cfg.headless, true);
  assert.equal(cfg.maxDownloadBytes, 64 * 1024 * 1024);
  assert.equal(cfg.requestDelayMs, 1200);
  assert.equal(cfg.cacheTtlMs, 600_000);
});

test('reads environment overrides', () => {
  const cfg = loadConfig({
    UC_MCP_DATA_DIR: '/tmp/uc-mcp-test',
    UC_REQUEST_DELAY_MS: '50',
    UC_CACHE_TTL_S: '30',
    UC_MAX_DOWNLOAD_MB: '5',
    UC_BROWSER: 'off',
    UC_HEADLESS: '0',
    UC_LOG_LEVEL: 'debug',
    UC_COOKIE: 'bb_userid=1',
    VIRUSTOTAL_API_KEY: 'key',
  } as NodeJS.ProcessEnv);
  assert.equal(cfg.dataDir, '/tmp/uc-mcp-test');
  assert.equal(cfg.downloadDir, '/tmp/uc-mcp-test/downloads');
  assert.equal(cfg.cookieFile, '/tmp/uc-mcp-test/cookies.json');
  assert.equal(cfg.profileDir, '/tmp/uc-mcp-test/profile');
  assert.equal(cfg.requestDelayMs, 50);
  assert.equal(cfg.cacheTtlMs, 30_000);
  assert.equal(cfg.maxDownloadBytes, 5 * 1024 * 1024);
  assert.equal(cfg.browserMode, 'off');
  assert.equal(cfg.headless, false);
  assert.equal(cfg.logLevel, 'debug');
  assert.equal(cfg.cookieHeader, 'bb_userid=1');
  assert.equal(cfg.virusTotalApiKey, 'key');
});

test('clamps invalid numbers and ignores unknown enums', () => {
  const cfg = loadConfig({
    UC_REQUEST_DELAY_MS: 'nope',
    UC_MAX_DOWNLOAD_MB: '99999',
    UC_BROWSER: 'sometimes',
  } as NodeJS.ProcessEnv);
  assert.equal(cfg.requestDelayMs, 1200);
  assert.equal(cfg.maxDownloadBytes, 4096 * 1024 * 1024);
  assert.equal(cfg.browserMode, 'auto');
});

