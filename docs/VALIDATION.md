# Validation record

## Scope

Checks run in the development environment on macOS Apple Silicon. Local contract fixtures use generated data and disposable temporary directories. No external model keys or real IDA server were supplied.

Validation results are recorded by increment below. The December 11 reliability review passes 115 native tests, 64 frontend tests and 46 MCP tests, including the opt-in Chrome fixture and packaged MCP startup, with strict TypeScript/production build and native desktop all-target clippy with warnings denied. Windows EXE/MSI build and install/launch evidence is tied to each linked CI artifact. External provider accounts and the physical Hyper-V/driver matrix remain separate live checks.

## Reliability review (December 11, 2026)

Five regression cases reproduced before fixing: a native file picker completing after a workspace switch; a history snapshot overwriting newly streamed messages; a late start response restoring a completed run's spinner; a workspace refresh overwriting a newer running status; and a refresh removing newly arrived edit cards. All five now pass. Message history loads merge the live tail by message identity; status/change updates received after a refresh starts take precedence over its snapshot. File selections from an obsolete workspace are ignored.

Dispatch now serves its bundled PNG icon assets while retaining its restricted asset paths. The production browser test exercises pairing, a real fixture transcript, the UnknownCheats icon, inline diffs, the file-restore confirmation at phone width, chat branching, context panel bounds, navigation and paired reload. It uses a disposable SQLite database and loopback-only service. This test is also part of the Windows package smoke check and now runs on Mac CI.

The native suite passed 115 tests. Two opt-in tests are excluded from that count: the production Dispatch browser test was separately executed and passed; the live provider probe was attempted but stopped before any API request because macOS Keychain denied the separate test process access to the saved DeepSeek credential. This does not establish a failure of credential access in the installed app. The probe sends only synthetic text and one no-op tool round trip, and is never run automatically in CI.

All 64 frontend tests and 46 MCP tests passed. MCP coverage includes a disposable real Chrome profile with routed fixture pages, session reuse/logout, forum downloads, cooldown handling, archive reading, source-server negotiation and negotiation/status using the bundled server with its actual standalone Node executable. It does not certify a currently signed-in session on the live forum. Both the MCP typecheck and desktop production build passed; native desktop clippy passed with warnings denied. Release publication contracts and runtime architecture tests passed.

A headless Chrome fixture with 120 messages measured median streamed-update frame latency at approximately 54 ms before and 33 ms after caching unchanged Markdown and tool-result parsing. Each sample waits for two animation frames; this is a local comparison, not a universal performance guarantee. The composer remained in bounds without horizontal page overflow at 1280×800, 900×650 and 390×740. Separate desktop bridge checks covered file/folder drops, paste, attachment removal and code-intelligence settings. Browser bridge fixtures do not replace physical OS input testing.

The npm dependency audit initially reported four moderate entries through `css-what`. A root override pins the patched 8.1.0 parser; the unchanged Cheerio integration passes its parser, real-browser and bundled-server tests. The updated npm audit reports zero known vulnerabilities. Patch references: [selector parsing](https://github.com/advisories/GHSA-2xp8-p559-r942), [selector serialization](https://github.com/advisories/GHSA-9j36-46c5-8qff), [CSS delimiter handling](https://github.com/advisories/GHSA-4x64-245j-54h4). Keep this override until upstream selector dependencies adopt a patched release. The MCP's Node requirement now matches the app's 22.12+ requirement; packaged builds use Node 24.

Remaining live checks: external provider calls (Keychain access blocked this attempt), authenticated live-forum operations, a physical phone/private VPN, macOS permission-backed mouse/keyboard input, and a physical Windows/Hyper-V/driver-crash matrix. Installer build/install/launch results must be checked on the CI run for the specific source commit. These checks do not justify claiming the app has no remaining bugs.

## Native tests

`cargo test --manifest-path src-tauri/Cargo.toml --no-default-features`

The suite exercises the independent multi-turn engine; checkpoint compaction and shared serialized context budgets; one-shot cancellation; sensitive permission classification; traversal/symlink rejection; snapshot creation/revert and preservation of newer user work; stale version rejection; SQLite persistence/retrieval; normalized vendor dialects and partial tool-argument assembly; real loopback HTTP streaming/nonstreaming for all provider kinds; split UTF-8/SSE frames; usage normalization; truncated-stream rejection; actual MCP stdio and Streamable HTTP negotiation/discovery/invocation; command output/failure exit codes and timeout.

These are local integration tests, not live-provider interoperability certification. Native credential storage is implemented against the OS API but is not exercised by the unattended suite to avoid modifying the user's credential store.

## Frontend checks

`npm run build` performs strict TypeScript checking and a production Vite build. `npm test` verifies diff line numbers/stats, browser/native boundary behavior, model capability provenance, running-state classification and escaping of untrusted code in syntax highlighting.

Browser UI inspection covered the conversation empty state, navigation, provider configuration dialog and built-in knowledge search. Native project/credential operations intentionally fail in the browser preview.

## Desktop checks

`cargo check --manifest-path src-tauri/Cargo.toml` checks the Tauri application, native IPC registration and bundle configuration on macOS. A successful package build is reported separately when an actual artifact exists; configuration alone is not installer verification.

## Required live acceptance matrix

| Target         | Required check                                                                 | Current evidence                                                                                                     |
| -------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| DeepSeek       | User-keyed stream, tools, usage, error and cancellation                        | Local OpenAI-compatible contract fixture only                                                                        |
| OpenAI         | Compatible Chat Completions model, stream/tools, output limits                 | Local contract fixture only; Responses-only models pending                                                           |
| Anthropic      | Messages stream/tools, multi-tool results, usage                               | Local contract fixture only                                                                                          |
| Gemini         | GenerateContent, streamed tools and thought-signature continuation             | Local contract fixture; real model continuation still required                                                       |
| OpenRouter     | Chosen upstream model, capabilities and routing                                | Local compatible contract fixture only                                                                               |
| Custom         | User endpoint's supported API subset                                           | Local compatible contract fixture only                                                                               |
| User's IDA MCP | Real schemas, discovery, read operations, explicit edit approval               | No server supplied                                                                                                   |
| macOS Intel    | Launch, credential store, process lifecycle and installer                      | Not run on Intel                                                                                                     |
| Windows 10/11  | Launch, WebView2, Credential Manager, PowerShell/process cleanup and installer | Windows CI release build, EXE install/launch and bundled-runtime checks pass; physical Windows/Hyper-V checks remain |

Before release, run a real disposable-project task that reads code, asks to edit, writes a file, requests a test command, records the result and exposes an accurate diff. Also cancel while streaming, deny a tool, restart after an interrupted tool, and modify a file outside the app before an agent write/revert. Record model IDs, API versions, OS builds and failures.

## Desynced update

Verified provider logo assets, the renamed interface and removal of the BETA label. The Windows/kernel/driver skills are version 3.0.0 and are linked to 13 research chapters and a cited release-layout reference. A runtime test verifies that Bypass Permissions executes a native file write and command without approval events. Tests also cover rebrand database migration, per-guest agent leases, Windows platform gating and VM credential redaction. Hyper-V operations have not been exercised on this macOS host; no connected guest is simulated.

The rebuilt Desynced.app was launched successfully. The previously saved project migrated from the former application database, the v2.0.0 Windows skills were visible, and a native VadRoot search returned the indexed offset-reference profile. Provider marks were verified in the packaged native UI.

## VM creation, crash lab and research increment

35 native tests and 12 frontend tests pass, including creation payload/resource validation, guest-scope exclusion under bypass, bounded project staging with symlink/generated/environment exclusions, fail-closed crash classification, native FTS retrieval of VMCS/VMCB/DDI topics, creation-form submission and error reporting. Strict TypeScript/production build and all-target clippy with warnings denied pass.

Both compiled bridges parse with PowerShell 7.7.1 on macOS. A local PowerShell contract check executes actual text creation/replacement/read/hash/stale-write rejection and command failure/UTF-8 handling. It found and fixed a .NET null-string binding issue in atomic replacement. These checks do not use a VM and do not verify Hyper-V cmdlet behavior. Windows PowerShell 5.1 parser/contract checks are configured in CI but have not run in this session.

The library contains 13 root skills, 13 research chapters and one release-layout reference: 3,335 Markdown lines, including 2,593 research-chapter lines at this increment. Local reference links were checked; none were broken. The matrix contains 38 proposed experiments, separately labeled from executed application tests. The AMD current PDF could not be fetched; legacy layout facts use the explicitly pinned corroborating SVM header.

Live acceptance still requires a Windows host: ISO creation and manual install; detached VHDX clone; credential-backed remoting; guest project upload/build; a successful and a failed driver load; a deliberate guest bugcheck with fresh evidence; oversize artifact reporting; checkpoint restoration; nested feature discovery; and confirmation that host driver services/configuration remain untouched. This macOS host cannot supply that evidence.

The rebuilt packaged Desynced.app launched successfully with 27 bundled references and 13 skills / 13 research chapters in session context. Native search for nested_cr3 returned indexed AMD VMCB reference chunks, and the complete chapter opened in the native research reader. The final Apple Silicon DMG checksum was verified with hdiutil.

## Composer permission selector

The message composer now exposes all four saved permission modes beside Send. Selecting a mode uses the existing native settings.permission action and updates application state after persistence succeeds. Sending is held while a mode change is pending; errors retain the prior mode. Modes apply to the next run, matching the existing engine behavior. The selector remains available in compact layouts. Strict frontend build and all 12 frontend tests passed. The rebuilt native app was launched and its four dropdown entries and position beside Send were inspected. No permission broadening was applied during UI inspection.

## Computer Use, bundled MCP, discovery and inline edits

The application now includes selectable per-chat skills, screenshot image input adapters, desktop/guest controls, an integrated UnknownCheats server, periodic configuration/local HTTP discovery and inline snapshot cards. File cards open a unified/split diff with green additions, red removals, line numbers and guarded review/revert actions. Existing tool-result history supplies card identities after restart. Eligible text edits observed during shell/MCP calls also receive snapshots; scope is bounded to 2,000 files / 32 MiB with binary, large, generated and sensitive-name exclusions. Such snapshots record changes observed during a tool, and cannot prove attribution if another actor changes a file concurrently.

Executed checks: 46 native tests, 16 frontend tests and 32 UnknownCheats source tests; strict frontend build/type checking; native checks and all-target clippy with warnings denied. The actual bundled official Node runtime negotiated MCP, discovered all nine UC tools, invoked status and returned the required sign-in gate for a forum request. The first bundled-runtime test caught a dynamic-library dependency in the host's Node executable; the bundle was changed to a verified official standalone distribution and that test passed. npm audit reports no vulnerabilities at this increment.

PowerShell syntax and guest INPUT layout checks passed earlier on macOS without invoking desktop input. Full macOS permission-backed input, Windows desktop/guest interaction and a live external vision-model loop remain unverified. No forum credentials were supplied, so live signed-in forum operations remain unverified. CUA explicitly blocked inspection of the Codex app; the inline edit interaction follows the requested description and is covered by diff/revert UI tests.

The final packaged native app launched with the Computer Use skill in the composer, the built-in UnknownCheats connection and its Sign in/Check session controls. Check session returned “guest (sign in required)”. Existing external MCP configuration was detected and an enabled server connected without manually entering it. No login, desktop permission grant or model request was performed during UI inspection. The rebuilt macOS installer checksum was verified.

## Windows installers and Dispatch (December 9, 2026)

The Windows CI run for source commit `dfce53f` compiled the native release, built both the NSIS EXE and MSI installers, silently installed the EXE, verified the installed MCP server/Playwright/license resources, ran the installed standalone Node 24 runtime, and confirmed that the installed Desynced process opened a native window. SHA-256 manifests and the Windows installation guide are included in the `Desynced-windows-x64` artifact. These packages are unsigned.

[Download the verified Windows installers](https://github.com/bigmoneymoves3214-gif/Desynced-Code/actions/runs/48414201232/artifacts/16342525887). The artifact archive digest and every file in its SHA-256 manifest were verified after download. Both Windows and macOS CI jobs completed successfully; the Windows release suite passed all 49 native tests.

Windows execution found and fixed incompatible PowerShell 7 module-path inheritance, platform-specific test paths and permission assumptions, a redirected-input encoding prefix in the guest command bridge, and the missing explicit MSI icon configuration. Session cookies now receive a protected Windows ACL before any cookie values are written. PowerShell 5.1 bridge parsing, guest text/hash/stale-write/Unicode/exit-code contracts, and the Win32 INPUT layout check passed on the Windows runner. Background MCP, Git and cleanup processes use hidden console windows.

Dispatch uses the existing engine and approval queue. Its real loopback HTTP tests cover pairing expiry/attempt limits/single use, authentication, Origin/Host rejection, device revocation, shutdown, chat creation, persisted diffs and approval resolution. Transcript checks verify chronological ordering, the latest-60-message bound, exclusion of other chats and exclusion of screenshot payloads. UI checks cover native enable/pair/disable actions, phone prompt submission, diff additions and escaping of untrusted model output. The local suites pass 49 native tests, 18 UI tests and 32 MCP source tests, plus strict frontend compilation and all-target clippy with warnings denied. macOS CI also passes.

The rebuilt native app's Dispatch settings page was inspected and left off. The phone connection page was inspected at a 390×844 viewport using a loopback-only static preview; the preview was stopped afterward. Real HTTP behavior is covered separately by the integration tests. The final Apple Silicon app and DMG were rebuilt, and the DMG checksum was verified.

Remaining live acceptance: a physical phone and private-VPN connection; an external provider account; Windows Credential Manager user workflows; Windows desktop input on the user's display configuration; and the Hyper-V/driver-crash matrix above. A hosted Windows build and installer smoke test do not establish that a particular driver, guest image or hypervisor experiment is safe or correct.


## Reversing workbench and motion (December 9, 2026)

Source commit `5aef34c` adds the read-only binary inspector, exact 64-bit address calculations, saved workflow prompts and reduced-motion-aware interface feedback. The macOS core suite passed 62 tests; Windows release CI passed 61 platform-applicable tests. All 25 frontend tests, strict TypeScript/production build and all-target clippy with warnings denied passed. Frontend checks used a fresh installation of the unchanged lockfile and bundled official Node 24 after workers in the existing local dependency installation stalled before executing tests.

Binary fixtures cover PE32/PE32+, imports, exports/forwarders, PDB identity, raw/RVA boundaries, overflowing and overlapping ranges, virtual section tails, malformed metadata, bounded strings/hex and explicit entropy sampling. Workflow checks cover persistence and validation; the UI verifies draft preparation without execution and exact calculations beyond JavaScript's safe integer range.

Both macOS and Windows CI passed. The Windows job built EXE/MSI installers and the installed EXE opened a native window with bundled Node 24. The [Windows artifact for this increment](https://github.com/bigmoneymoves3214-gif/Desynced-Code/actions/runs/48448386795/artifacts/16354859211) was downloaded; its archive digest and every file in SHA256SUMS were verified. These packages are unsigned. This does not extend the physical Windows/Hyper-V/driver acceptance evidence above.


## Local conversation continuation (December 9, 2026)

Desynced now discovers locally persisted Codex and Claude Code main chats at startup and periodically, displays them separately, previews visible text offline and creates an idle Desynced copy only after project/provider selection. Original files remain untouched. Imported copies contain fresh message IDs and no historical tools, images, pending commands, skills or VM target. Copy links survive archival moves and cache eviction; the session, messages and link are committed in one SQLite transaction.

All 79 native tests and 35 frontend tests pass, as do strict TypeScript/production build, native desktop compilation and all-target clippy with warnings denied. Generated local fixtures cover mixed Codex formats, canonical/fallback rollback isolation, first physical source identity, hidden/internal sessions, display-restricted content updates, Claude main branches and sibling blocks, retractions, compaction exclusions, unsupported mutations/modes, cycles and missing parents, source replacement, symlinks, size/line limits, index-only renaming and duplicate-copy prevention. A forced SQLite write failure verifies atomic rollback.

The UI tests verify separate categories and brand icons, safe plain-text preview, explicit import without starting the engine, existing-copy reuse, preview-only sources, warnings/errors, provider/project selection, stable modal focus and pending/loaded attachment preservation. A browser inspection at 1000×640 confirmed that the sidebar's middle region scrolls, Settings remains visible and View all reaches the external-history section. Preview and parser fixtures do not establish live provider continuation or compatibility with every historical/future source-log schema. Limits and supported directories are documented in [EXTERNAL-CHATS.md](EXTERNAL-CHATS.md).


The rebuilt Apple Silicon app and DMG for source `3a4cf3b` were produced successfully, and `hdiutil verify` validated the DMG checksum. The native app automatically populated both Codex and Claude Code categories. It reported changing-source and discovery-budget warnings during real local indexing, as designed; no real chat was copied and no provider call was made. Native binary inspection of the previous verified Windows installer returned PE headers, sections/import counts, file size and SHA-256 matching an independent file hash; the hex viewer, section-mapped calculator and workflow controls were also inspected. Original binaries were only read.


[Windows installers for chat continuation](https://github.com/bigmoneymoves3214-gif/Desynced-Code/actions/runs/48453325319/artifacts/16358324568) were built from source `3a4cf3b`. Both CI jobs passed. The Windows release suite passed all 77 platform-applicable native tests; EXE/MSI creation, PowerShell 5.1 contracts and silent installation succeeded. The installed EXE opened a native window and its bundled Node reported `v24.24.0`. These packages are unsigned. Physical Windows/Hyper-V, signed-in forum operations and real provider continuation still require the separately documented live acceptance checks.

The final artifact archive digest, ZIP contents and every file in its SHA-256 manifest were verified after download. The local `artifacts/windows/` folder contains the updated EXE/MSI, installation guide and checksums. Generated packages are excluded from Git.
