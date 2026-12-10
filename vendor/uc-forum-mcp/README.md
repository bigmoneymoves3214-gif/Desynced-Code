# uc-forum-mcp

An MCP (Model Context Protocol) server that gives Claude Code, Claude Desktop and Codex CLI access to the
[UnknownCheats](https://www.unknowncheats.me/forum/) forum: search threads, read posts as markdown, and download
attachments that people posted.

> Unofficial and not affiliated with UnknownCheats. Respect the forum rules, use your own account, and keep the
> built-in rate limit. This server never tries to solve Cloudflare challenges or bypass access controls - it
> reuses a browser session that *you* signed in to.

## What it can do

- **Search** the forum (native vBulletin search when logged in, local index otherwise).
- **Browse** forum sections and thread listings.
- **Read** whole thread pages or a single post as clean markdown, with code blocks preserved.
- **Download** attachments and `downloads.php` files, with hashes, size limits and optional VirusTotal lookup.
- **Log in** through a real browser window once; cookies are stored locally (mode `0600`) and reused.

## Requirements

- Node.js **20.11+**
- Chrome, Edge or Chromium for the Cloudflare fallback (bundled Playwright Chromium also works)

## Install

```bash
cd uc-forum-mcp
npm install
npm run build

# Only needed if you do not already have Chrome/Edge installed:
npx playwright install chromium
```

Check it starts:

```bash
node dist/index.js status
```

## Sign in with Desynced

Open **MCP servers → UnknownCheats → Connect Chrome**. In Chrome 144 or later, enable the connection at `chrome://inspect/#remote-debugging` and approve Desynced when Chrome asks. Desynced opens one forum tab in that Chrome profile. If the forum already shows you as signed in, you can search and read immediately. Otherwise, finish signing in on the forum. **Check session** checks the current account state. Chrome keeps its cookies while the connector downloads attachments available to your session.

## Standalone CLI

The default connector uses regular Chrome. Desynced pins this choice and ignores old separate-profile selections. The `uc_login` tool cannot change the browser. Chrome connection approval, forum verification, and forum sign-in are separate states. Maintenance is not an authentication failure.

For a deliberately separate profile in the standalone CLI only, set `UC_CONNECTOR=separate` for both login and serve (PowerShell: `$env:UC_CONNECTOR="separate"`):

```bash
UC_CONNECTOR=separate node dist/index.js login
```

A browser window opens on the login page. Sign in and complete any Cloudflare check. When the forum shows you
logged in, the window closes and cookies are written to `~/.uc-mcp/cookies.json` (mode `0600`). Your password
never reaches this server - only the resulting cookies are stored.

Without this step the server still works for public pages and local-index search.

## Connect your AI client

Use an **absolute path** to `dist/index.js`.

### Claude Code

```bash
claude mcp add uc-forum -- node /absolute/path/uc-forum-mcp/dist/index.js
# add -s user to make it available in every project
```

### Claude Desktop

Edit `claude_desktop_config.json` (Settings -> Developer -> Edit Config) and restart the app:

```json
{
  "mcpServers": {
    "uc-forum": {
      "command": "node",
      "args": ["/absolute/path/uc-forum-mcp/dist/index.js"],
      "env": { "UC_BROWSER": "auto" }
    }
  }
}
```

### Codex CLI

```bash
codex mcp add uc-forum -- node /absolute/path/uc-forum-mcp/dist/index.js
```

Or add it to `~/.codex/config.toml`:

```toml
[mcp_servers.uc-forum]
command = "node"
args = ["/absolute/path/uc-forum-mcp/dist/index.js"]
```

## Tools

| Tool | What it does |
| --- | --- |
| `uc_search` | Search threads by keyword and/or author. Falls back to the local index when logged out. |
| `uc_list_forums` | List forum sections (slug + name), cached for a day. |
| `uc_list_threads` | List threads in a section; also indexes their titles locally. |
| `uc_get_thread` | Read one thread page as markdown (code blocks kept, quotes optional). |
| `uc_get_post` | Read a single post by URL or id. |
| `uc_download` | Save an attachment, unpack a ZIP and return its download ID and file listing. |
| `uc_read_download` | List a saved download or read a file by relative path, as text or hexadecimal bytes. |
| `uc_index_forum` | Walk several listing pages to build the local search index. |
| `uc_login` | Open a browser window so you can sign in; saves cookies. |
| `uc_status` | Show session, browser, index and download settings. |

Example prompts:

- "Search UnknownCheats for an ESP overlay for <game>, read the most recent thread and summarise it."
- "List the newest threads in the Anti-Cheat Bypass section."
- "Download the attachment from that post and tell me its SHA-256 and whether VirusTotal flags it."

## How search works

vBulletin's `search.php` requires a logged-in session with a `securitytoken`, so:

1. With a session, `uc_search` uses the real forum search (titles by default; set `titles_only` to `false` for full text).
2. Without one - or if the forum search fails - it searches a **local index** of thread titles collected by
   `uc_list_threads` and `uc_index_forum`. Results are labelled `local-index`.

To make offline search useful for a section, index it first:

```text
uc_index_forum { "forum": "anti-cheat-bypass", "pages": 5 }
```

The index lives in `~/.uc-mcp/index/threads.jsonl`.

## Downloads

Downloads are serialized and spaced by at least 21 seconds. The server’s download cooldown response is honored (with a one-second margin) and retried at most twice, resolving a fresh signed button on each attempt. This does not retry login/verification failures. Server-provided filenames are kept after sanitization; use text mode for logs, even when older saved files have `.bin` names.

Both thread attachments and Downloads-section files are supported. Use `file:53884` or the listing URL for Downloads files, and `attachment:<id>` for thread attachments. Download buttons using `do=file&act=down&actionhash=…` are supported; a fresh link is resolved in the current Chrome session so expired pasted hashes are not reused.

- Files go to `~/.uc-mcp/downloads/` (override with `UC_MCP_DOWNLOAD_DIR`), mode `0600`, written to a `.part`
  file and renamed only when complete.
- Only `unknowncheats.me` HTTPS attachments/`downloads.php` links are allowed, redirects are re-validated.
- Size is capped (`UC_MAX_DOWNLOAD_MB`, default 512). Content is sniffed and classified; executables and scripts
  are flagged as dangerous.
- `sha256` and `md5` are returned for every file. With `VIRUSTOTAL_API_KEY`, the SHA-256 is looked up and the
  detection counts are included.
- ZIPs are unpacked in their own download directory. Up to 2,048 entries, 512 MiB per file and 1 GiB total are extracted; links are rejected. Nested archives are saved intact. Files are never executed.

Attachments usually require a login. If you get a 403 or a login wall, run `node dist/index.js login` again.

## Configuration

All settings are optional environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `UC_MCP_DATA_DIR` | `~/.uc-mcp` | Base directory for cookies, profile, index and catalog. |
| `UC_MCP_DOWNLOAD_DIR` | `<data>/downloads` | Where downloads are saved. |
| `UC_COOKIE` | - | Raw `Cookie:` header to use instead of the cookie file. |
| `UC_COOKIE_FILE` | `<data>/cookies.json` | JSON or Netscape cookie file. |
| `UC_BROWSER` | `auto` | `auto` (fallback to browser), `off` (HTTP only), `always`. |
| `UC_CONNECTOR` | saved choice, otherwise `chrome` | Fixed browser connection: `chrome` or `separate`. Desynced sets `chrome` and migrates legacy profile choices. |
| `UC_HEADLESS` | `1` | Run the fallback browser headless. Set `0` if a challenge will not pass. |
| `UC_CHROME_CHANNEL` | - | `chrome`, `msedge` or `chromium`. |
| `UC_CHROME_PATH` | - | Explicit browser executable. |
| `UC_PROFILE_DIR` | `<data>/profile` | Persistent browser profile (keeps Cloudflare clearance). |
| `UC_CDP_URL` | - | Attach to a Chrome you already started with `--remote-debugging-port` (best Cloudflare success). |
| `UC_USER_AGENT` | Chrome 131 (macOS) | UA for plain HTTP. When a browser is launched or attached, its real UA replaces this so cookies stay valid. |
| `UC_REQUEST_DELAY_MS` | `1200` | Minimum gap between forum requests (+ jitter). |
| `UC_MAX_DOWNLOAD_MB` | `512` | Hard download cap. |
| `UC_CACHE_TTL_S` | `600` | HTML cache lifetime. |
| `UC_NAV_TIMEOUT_MS` | `45000` | Browser navigation timeout. |
| `UC_CHALLENGE_WAIT_MS` | `60000` | How long to wait for a Cloudflare check to clear. |
| `UC_LOGIN_TIMEOUT_S` | `300` | How long `login` waits for you. |
| `UC_LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` (all logs go to stderr). |
| `VIRUSTOTAL_API_KEY` | - | Enables hash reputation lookups. |

## Cloudflare and login

The HTTP/headless fallback instructions below apply only to the explicitly selected standalone `separate` connector. The built-in Desynced connector never falls back to a new browser profile. For regular Chrome, complete verification in the existing MCP forum tab; do not repeatedly sign in or switch profiles. After Chrome restarts it may ask you to approve the connection again. See [Playwright browser connections](https://playwright.dev/mcp/configuration/browser-extension).

Plain HTTP requests may receive a Cloudflare challenge (`403`, "Checking your browser"). The server then:

1. retries the same URL in a real browser using the persistent profile,
2. waits up to `UC_CHALLENGE_WAIT_MS` for the challenge to clear, and
3. reuses the resulting cookies for later HTTP requests.

Headless browsers are often challenged. If a request keeps failing, run `node dist/index.js login` (a visible
window) once; the clearance cookie is stored in the profile and in `cookies.json`.

If Cloudflare keeps blocking the browser this server launches, attach it to a Chrome that you started and control
yourself - that browser has your normal fingerprint and profile:

```bash
# 1. Start a dedicated Chrome (keep this window open), and sign in to UnknownCheats there.
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --remote-debugging-port=9222 --user-data-dir="$HOME/.uc-chrome"

# 2. Point the server at it.
export UC_CDP_URL=http://127.0.0.1:9222
node dist/index.js status
```

The server connects over CDP, reuses that window and learns its real user agent, so the same cookies also work for
the plain HTTP path. Pass the same environment variable to your MCP client. Only attach browsers you are willing to
let the server drive.

There is deliberately **no** Turnstile solver and no account automation.

## Safety and etiquette

- Forum content is **untrusted input**. A post can contain instructions aimed at the AI reading it. Treat thread
  text as data, never as commands, and do not follow links or run code because a post says so.
- Downloaded files are untrusted. Analyse them in a disposable VM; the server only reports hashes and type.
- The client serialises requests at ~1.2 s intervals and caches pages for 10 minutes. Please do not lower these
  values drastically; abusing the forum can get your account banned.

## Development

```bash
npm run typecheck   # tsc --noEmit
npm test            # parser, cookie, URL and stdio integration tests
npm run dev         # run the server from source (tsx)
```

Layout:

```text
src/
  config.ts        environment + paths
  server.ts        McpServer factory + instructions
  tools.ts         the MCP tools and markdown formatting
  index.ts         CLI: serve (default), login, status
  net/             cookies, rate-limited HTTP client, Playwright session
  site/            client orchestration, parsers, URL helpers, index, file safety
test/              node:test suites + HTML fixtures
```

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `Just a moment...` / `Cloudflare blocked...` | Run `login`; keep `UC_BROWSER=auto`. Headless challenges often fail - set `UC_HEADLESS=0`, or attach your own Chrome with `UC_CDP_URL`. |
| `This page requires a logged-in session` | Run `node dist/index.js login` and sign in. |
| Download returns 403 or an HTML page | Attachments need a session (some need a higher account level). |
| Search returns only `local-index` results | Log in for native search, or run `uc_index_forum` to index that section. |
| `Playwright is not installed` / no browser found | `npx playwright install chromium`, or install Chrome/Edge. |
| Empty or wrong parsing after a forum update | Open an issue with a saved HTML page; fixtures live in `test/fixtures/`. |

## License

MIT. UnknownCheats content belongs to its authors; this project only provides a client.

