# Built-in and discovered MCP servers

UnknownCheats is included as a built-in stdio MCP. Its modified source is in `vendor/uc-forum-mcp`; the originally supplied directory is unchanged. The app bundles the server, its required JavaScript dependencies and an official Node 24 LTS runtime verified against the vendor's SHA-256 manifest. An end user does not need npm or a separate Node installation for this built-in server. Regular Chrome 144 or newer must be installed for the built-in connector; Chromium is not bundled.

Open **MCP servers → UnknownCheats → Connect Chrome**. In Chrome 144 or newer, enable remote debugging at `chrome://inspect/#remote-debugging` and approve the connection when Chrome asks. Desynced opens a forum tab in your regular profile and checks its account controls. If you already signed in there, you can immediately read and search. If the tab shows a login form or a verification challenge, complete it there. **Check session** rechecks the regular Chrome connection. Chrome keeps the account cookies. The built-in connector is pinned to regular Chrome (`UC_CONNECTOR=chrome`), migrates old separate-profile preferences, and reads only from the forum tab it creates. The model cannot change profiles. The connector can download attachments available to that tab using the same forum session.

Closing the MCP forum tab recreates only that tab, retaining the approved Chrome connection. Concurrent reconnect requests share one MCP process. A browser restart or revoked connection can still require Chrome’s approval; this is separate from signing in to UnknownCheats. Site maintenance and browser verification are reported separately from a signed-out account, and pending verification screens or filled login fields are preserved.

The supplied implementation exposes ten tools: search, forums, thread listings, thread reading, post reading, downloads, attachment reading, local indexing, login and status. Local tests cover parsers, cookies, URLs, files, auth failure, actual stdio initialization/discovery/invocation, and app-side login gating with the bundled runtime. Browser integration tests exercise authenticated browsing, search, attachment download/extraction, logout, legacy preference migration, closed-tab recovery, connection failures, and verification/maintenance states with a local forum fixture. Live access still depends on the site and Chrome’s connection approval. Site layout changes or Cloudflare challenges can still require user action.

## Reading an attachment

Ask Desynced to download a thread attachment or Downloads-section ZIP and read a file inside it. Use `file:53884` or a `downloads.php?do=file&id=53884` URL for a Downloads file; `attachment:53884` is a different namespace. Signed Download-button URLs (`do=file&act=down&actionhash=…`) are supported, and the connector gets a fresh button from the listing in regular Chrome before each transfer. The default download cap is 512 MiB, with up to ten minutes for the transfer. Downloads share a queue with at least 21 seconds between completed attempts. The forum’s “Slow Down” replies are recognized and waited out, with up to two retries and a fresh signed link each time. Login and verification failures are not retried as cooldowns. Queued waits can be cancelled. Server filenames are preserved, and logs can be read with `format: "text"` even if an older download was named `.bin`. For example, “Download the ZIP from this post and summarize its README.”

`uc_download` saves the original, extracts ZIPs into a separate directory for that download and returns a download ID and the first page of filenames. `uc_read_download` uses that ID to list more entries or read a listed file as UTF-8 text or hexadecimal bytes. Saved IDs also work after restarting Desynced or signing out. The tool returns a continuation offset for longer results.

Each ZIP can contain up to 2,048 entries, with a 512 MiB limit per file and 1 GiB across extracted files. Nested archives stay intact. Encrypted, damaged or unsupported archives keep their original download and report the extraction error. Files are handled as data.

## Discovery

Desynced scans supported configurations on startup and periodically, including user Codex/Claude/Cursor configurations, Claude Desktop configuration, and opened projects' `.mcp.json`, `.codex/config.toml`, `.cursor/mcp.json` and `.vscode/mcp.json`. JSON `mcpServers`/`servers` and TOML `mcp_servers` entries are recognized. Environment secrets are imported into the OS credential store. Entries whose credentials cannot be imported remain disabled. Explicit `cwd` is supported.

Existing user-scope configurations are eligible for automatic connection. New project commands appear disabled for review; **Enable & connect** launches them. Changed executable/arguments/URL/cwd also require review. Enabled saved connections reconnect after restart or a detected transport failure. **Find local MCPs** requests another discovery pass. Disconnect disables automatic reconnection for that saved entry.

The HTTP probe checks `/mcp` and `/` on loopback ports 3001, 8000, 8080, 8123, 8765, 9000, 9876, 12345 and 13337 with bounded timeouts. It accepts a server only after MCP negotiation and tool discovery succeed. This is bounded local discovery, not universal network discovery. Authentication-only endpoints, custom ports/paths, SSE-only transports and other protocols may require configuration. It does not scan LAN machines.

A running stdio process's private pipes cannot be attached to by another app. Desynced starts its own instance from a discovered configuration. Running Streamable HTTP servers can be reused. Unknown formats and malformed entries are skipped. OAuth flows for arbitrary third-party MCPs are not implemented; the existing credential-backed bearer-token option remains available.

Tool calls use the selected permission mode. Bypass Permissions skips per-call prompts. MCP servers are external processes/services with their own authority; the client is not an OS sandbox.

## Source fixes

- Require positive forum-page and session evidence for login.
- Fail closed when authentication verification fails; never promote a stale cookie to a verified session.
- Remove browser automation-concealment launch flags.
- Update Zod to resolve the reported dependency vulnerability.
- Surface MCP `isError` results as failures in the app.
- Allow the explicit interactive-login timeout rather than cutting it off at the generic tool timeout.

Third-party notices and the original MIT license are included in the bundled resources. Default built-in operation uses its own profile/cookie directory and does not inherit a CDP browser attachment or raw-cookie override from the launching environment.

Reference configuration shapes: [Codex MCP](https://developers.openai.com/codex/mcp/) and [Claude MCP](https://code.claude.com/docs/en/mcp).
