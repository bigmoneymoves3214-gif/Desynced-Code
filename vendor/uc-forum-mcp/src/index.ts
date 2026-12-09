#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadConfig } from './config.js';
import { log, setLogLevel } from './logger.js';
import { createServer, SERVER_NAME, SERVER_VERSION } from './server.js';
import { UcClient } from './site/client.js';

const USAGE = [
  `${SERVER_NAME} ${SERVER_VERSION}`,
  '',
  'Usage:',
  '  uc-mcp                 Start the MCP server on stdio (same as `uc-mcp serve`).',
  '  uc-mcp serve           Start the MCP server on stdio.',
  '  uc-mcp login           Open a browser to sign in to UnknownCheats and save cookies.',
  '  uc-mcp status          Show session, cookie and index status as JSON.',
  '  uc-mcp --help          Show this help.',
  '',
  'Environment: UC_MCP_DATA_DIR, UC_MCP_DOWNLOAD_DIR, UC_COOKIE, UC_COOKIE_FILE,',
  'UC_BROWSER, UC_HEADLESS, UC_CHROME_CHANNEL, UC_CHROME_PATH, UC_CDP_URL, UC_PROFILE_DIR,',
  'UC_USER_AGENT, UC_REQUEST_DELAY_MS, UC_MAX_DOWNLOAD_MB, UC_CACHE_TTL_S,',
  'UC_NAV_TIMEOUT_MS, UC_CHALLENGE_WAIT_MS, UC_LOGIN_TIMEOUT_S, UC_LOG_LEVEL, VIRUSTOTAL_API_KEY.',
].join('\n');

async function serve(): Promise<void> {
  const cfg = loadConfig(process.env);
  setLogLevel(cfg.logLevel);
  const client = new UcClient(cfg);
  await client.init();
  const server = createServer(client, cfg);
  const transport = new StdioServerTransport();

  let shuttingDown = false;
  const shutdown = async (reason: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info('shutting down', { reason });
    await server.close().catch(() => undefined);
    await client.close().catch(() => undefined);
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.stdin.on('end', () => void shutdown('stdin closed'));
  process.on('uncaughtException', (error) => {
    log.error('uncaught exception', { error: error.message });
  });
  process.on('unhandledRejection', (reason) => {
    log.error('unhandled rejection', {
      error: reason instanceof Error ? reason.message : String(reason),
    });
  });

  await server.connect(transport);
  log.info('MCP server ready on stdio', {
    browserMode: cfg.browserMode,
    headless: cfg.headless,
    dataDir: cfg.dataDir,
    loggedIn: client.cookies.hasSession(),
  });
}

async function login(): Promise<number> {
  const cfg = loadConfig(process.env);
  setLogLevel('info');
  const client = new UcClient(cfg);
  await client.init();
  try {
    const result = await client.interactiveLogin();
    if (!result.loggedIn) {
      console.error('No login detected before the timeout. Run `uc-mcp login` again and finish signing in.');
      return 1;
    }
    console.log(`Logged in${result.username ? ` as ${result.username}` : ''}.`);
    console.log(`Saved ${result.cookieCount} cookie(s) to ${result.cookieFile}.`);
    return 0;
  } finally {
    await client.close();
  }
}

async function status(): Promise<number> {
  const cfg = loadConfig(process.env);
  setLogLevel(cfg.logLevel);
  const client = new UcClient(cfg);
  await client.init();
  try {
    const state = await client.authState(true);
    console.log(
      JSON.stringify(
        {
          loggedIn: state.loggedIn,
          username: state.username,
          authSource: state.source,
          cookies: client.cookies.size,
          hasSessionCookie: client.cookies.hasSession(),
          browserMode: cfg.browserMode,
          headless: cfg.headless,
          dataDir: cfg.dataDir,
          downloadDir: cfg.downloadDir,
          cookieFile: cfg.cookieFile,
          profileDir: cfg.profileDir,
          ...(cfg.cdpUrl ? { cdpUrl: cfg.cdpUrl } : {}),
          userAgent: cfg.userAgent,
          indexedThreads: client.index.size,
          virusTotal: Boolean(cfg.virusTotalApiKey),
        },
        null,
        2,
      ),
    );
    return 0;
  } finally {
    await client.close();
  }
}

async function main(): Promise<number> {
  const command = (process.argv[2] ?? 'serve').toLowerCase();
  switch (command) {
    case 'serve':
      await serve();
      return 0;
    case 'login':
      return login();
    case 'status':
      return status();
    case 'help':
    case '--help':
    case '-h':
      console.log(USAGE);
      return 0;
    case '--version':
    case '-v':
      console.log(SERVER_VERSION);
      return 0;
    default:
      console.error(`Unknown command: ${command}\n`);
      console.error(USAGE);
      return 1;
  }
}

main()
  .then((code) => {
    if (code !== 0) process.exitCode = code;
  })
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.stack ?? error.message : String(error));
    process.exitCode = 1;
  });

