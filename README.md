# Desynced

An independent, local-first AI coding agent desktop application. Tauri 2, React, TypeScript and Rust. The agent runtime is implemented here; it does not launch or wrap Codex, Claude Code, Cursor or another coding agent.

**Status: working alpha / first implementation increment.** This is not a finished implementation of every requirement in the original brief. See [the implementation roadmap](docs/ROADMAP.md) for explicit gaps and release gates.

## Run

Install Node.js 22.12+ (or a supported newer LTS), npm, Rust 1.94+ and [Tauri platform prerequisites](https://v2.tauri.app/start/prerequisites/). Git must be on PATH for repository operations. The protocol integration tests also use Node.js.

```sh
npm ci
npm run desktop:dev
```

For a browser-only UI preview:

```sh
npm run dev
```

The browser preview cannot access credentials, execute agents or manipulate local projects. It shows that limitation and never substitutes fabricated agent activity.

## First real agent run

1. Open a local folder from Projects.
2. Open Settings → Model providers. Choose a provider, enter its API base URL and exact model ID, configure the documented context/output limits and capabilities, and save your API key.
3. Test the **saved** connection. Tests make a small real request and may incur API charges. Model discovery is optional; it returns IDs, not verified model capabilities.
4. Start a session, choose the project/model and send a task. The native loop can make multiple tool calls over multiple model turns.
5. Approve sensitive operations individually. Review native file-tool snapshots under Changes. Stop the agent before accepting/reverting a snapshot.

Keys are stored with `keyring` in macOS Keychain or Windows Credential Manager. There is no plaintext fallback. A missing/locked/unavailable credential store is an error, not a reason to save the secret elsewhere. No provider credentials are bundled.

## Move a chat between computers

On either Mac or Windows, open the chat’s **…** menu and choose **Export chat → Save chat file**. For older chats, use the download icon in **Chats**. Move the resulting `.desyncedchat` file privately. On the destination computer, use **Import chat** next to the Chats heading, review the preview, choose a local project and a configured model, then select **Import as new chat**. Both installations need chat transfer support (0.1.43 or newer).

Each import creates a separate idle chat. It carries messages, tool activity, included screenshots, usage, compaction notes, goals and read-only edit snapshots. Unfinished goals arrive paused. Import never replays commands or applies edits. Project files and attachments referenced by path must be transferred separately. VM connections, enabled skills, saved credentials, provider continuation data and queued prompts stay on the original computer.

Chat files are unencrypted JSON, up to 256 MiB. Code, tool output, screenshots and messages may contain private information. Only import files you trust. Continuing a chat can send its history to the provider you choose.

## Web search

Ask a tool-capable model to search the web, for example “Find the official Tokio tutorial and link it.” In a regular chat, including Dispatch, the agent can call `web_search` without configuring an MCP server or search API key. Expand the search in chat activity to see sources. Guest-bound and text-only sessions do not expose this tool.

Desynced sends the search query to [Exa’s hosted search endpoint](https://exa.ai/docs/get-started/exa-mcp) after approval. Bypass Permissions skips this confirmation. Check the query for private information before approving it. The tool returns up to five titles, links and snippets. It does not open pages, use browser cookies or attach your chat or files to the request. Search results go to the selected model as tool output. If Exa rate-limits the search, the tool reports that to the agent.

## What works

- [Local Codex and Claude Code chat discovery](docs/EXTERNAL-CHATS.md), a separate other-apps section, offline previews and explicit continuation in a Desynced copy.
- A local [reversing workbench](docs/REVERSING-TOOLS.md): PE metadata, hashes, imports/exports, PDB identity, hex/strings views, exact 64-bit address conversions, and reusable debugging workflow drafts. The agent can use the same read-only binary tools inside its workspace.
- Subtle page/dialog/menu motion and control feedback, with operating-system reduced-motion support and stable streamed text.
- Local projects; persisted conversations; rename/delete/search; model selection per session and changes between runs; file/folder attachments; Markdown and code highlighting.
- OpenAI-compatible adapters for DeepSeek, OpenAI, OpenRouter and custom endpoints; native Anthropic Messages and Gemini GenerateContent adapters. Streaming, tool-call assembly, cancellation, bounded retry for 429/5xx, usage normalization and optional configured price estimates.
- Provider-independent agent loop, structured plans, schema-validated native/MCP tools, automatic checkpoint compaction, error feedback, verification reminders and cancellation-controlled runs without a fixed iteration limit.
- Scoped text-file tools with symlink/traversal checks and expected-version hashes. Reads/search, writes, renames, deletions, metadata, snapshots and conflict-aware reverts.
- Approved native shell execution with incremental output, exit codes, bounded buffers, timeout/cancellation and process-tree cleanup. PowerShell on Windows, zsh on macOS. xterm.js displays read-only command output.
- Git status/history/diff, staging, unstaging, commit creation and isolated worktree creation.
- Windows-only Hyper-V VM creation from your ISO or a cloned standalone VHDX; checkpoint/restore, guest commands/files, project upload and persisted driver-crash experiments with dump/event collection. VM-backed chats exclude host shell/writes/MCP even in Bypass Permissions. See [Windows VM setup](docs/WINDOWS-VM.md); live Hyper-V validation requires a Windows host.
- 14 built-in skills plus 13 searchable research chapters covering Windows build-specific offsets, DDI contracts, VMCS encodings, VMCB byte offsets, WHP, TLFS, ARM64 and driver/hypervisor experiments. See [research guide](docs/RESEARCH.md).
- Concurrent independent sessions in separate workspace directories. Overlapping workspace roots are locked against concurrent agent runs.
- Official Rust MCP SDK client: stdio and Streamable HTTP, negotiation, discovery, invocation, disconnect, per-call approval, bearer-token and environment-secret references in the OS credential store.
- Eleven versioned knowledge files, local SQLite FTS5/BM25 retrieval, automatic task-based retrieval, source/version reporting and text/Markdown imports. No IDA plugin or IDAPython integration is installed; connect your own MCP server.

### Chat questions, Persistence, and dictation

When a tool-capable model needs a decision, it can pause the current run and show a question above the composer. Pick an option, type your own answer, or skip. The run continues with the result. Questions work from the desktop and paired Dispatch.

Turn on **Persistence** beside the composer to carry the next prompt as a chat goal. The agent continues through intermediate turns and reviews its work before reporting completion. Stop the run to pause the goal and resume it with `/goal resume`. Model calls use your configured provider and its billing. Long tasks can stop at a blocker or provider limit.

Click the microphone beside Send to dictate into the draft. macOS uses Apple Speech and Windows uses the installed Windows speech recognizer. Allow microphone access and install speech support for your language if needed. Apple Speech may use its online service when on-device recognition is unavailable. Dispatch uses browser speech recognition on browsers that support it. Dictation inserts editable text and does not send the draft.

## Boundaries to understand

- Shell commands and MCP processes **are not OS-sandboxed**. Filesystem-tool confinement is not process confinement. Their capabilities are disclosed in approval dialogs. Commands, MCP calls and deletions require approval in normal/trusted modes. The explicit Bypass Permissions mode runs registered tools without prompts.
- Snapshots cover native text-file tools, not arbitrary shell/MCP side effects. Git diff can expose tracked-file changes from those sources. Whole-repository transactional checkpoints are pending.
- Review is snapshot/file based. Unified highlighted diff and two-version split view are available; per-hunk acceptance, aligned split diff, and aggregate batch review remain on the roadmap. Changes are applied after execution approval; accepting marks them reviewed. Reverting checks the current version first.
- Knowledge retrieval is lexical, not embedding/vector search. The built-in library includes detailed Windows/kernel/driver workflows and sourced release-specific x64 structure offsets. Reference layouts are not verified against the user’s exact target image/PDB. Match symbols/PDBs to the exact target before using internal structure layouts.
- Capabilities are explicit configuration. Model-ID discovery does not establish tool/vision/reasoning support. OpenAI uses Chat Completions with `max_completion_tokens`; compatible providers use `max_tokens`. Responses-only models need a future adapter. Gemini function-call signatures are preserved.
- Context estimates use a conservative serialized-content budget, not a model tokenizer. Automatic/manual compaction summarizes earlier exchanges and preserves the latest request verbatim; the database retains the original transcript. The provider's real input/output limits still apply.
- Desktop file/folder drops and clipboard paste create project-relative references, with external files copied into an ignored attachment directory. Browser/Dispatch uploads support files up to 32 MiB. Attaching an image/PDF as a file does not automatically send it as vision input. Provider-specific effort controls and read-only reviewer subagents are available; OAuth, CMD/WSL/shell selection, delegation graphs and persistent scoped policy rules remain pending.
- Windows CI builds and installs the EXE, launches its native window, and checks the bundled runtime. Physical Windows 10/11 and Hyper-V workflows still need testing on those machines. Signing/notarization and an auto-update channel are release work, not implied by a successful local build.

## Validate and package

**Dispatch** lets a paired phone send prompts to this computer's agent, follow chats, approve tools and view diffs. Enable it in Settings → Dispatch. Use the same Wi-Fi or a private VPN while away; keep Desynced open and the computer awake. See [Dispatch setup](docs/DISPATCH.md).

For Windows downloads, prerequisites and installation, see [Install Desynced on Windows](docs/WINDOWS-INSTALL.md). The manual Windows validation workflow produces EXE/MSI installers and SHA-256 checksums under the `Desynced-windows-x64` artifact.

```sh
npm run build
npm test
npm run test:native
cargo check --manifest-path src-tauri/Cargo.toml
npm run desktop:build
```

For a faster local macOS development bundle:

```sh
npm run desktop:build -- --debug --bundles app,dmg
```

Artifacts are under `src-tauri/target/{debug,release}/bundle/`. The build script selects a macOS-compatible UTF-8 locale for installer helpers. A local unsigned package is not a signed production release. Build and validate installers locally by default, then upload the matching Windows EXE/MSI and Apple Silicon Mac DMG with SHA-256 checksums and build provenance. GitHub Actions validation runs only when manually requested. Packages are not publisher-signed or notarized.

Local HTTP/MCP fixtures test protocol contracts without contacting model providers. They are under `tests/fixtures/` and are never connected automatically or used to generate fake product history. Passing fixtures do not establish compatibility with every live provider/model/server.

## Source map

```text
src/
  App.tsx                    desktop shell, navigation, event subscriptions
  components/                conversation, approvals, review, settings, managers
  lib/                       IPC client, types, diff parser, highlighting
src-tauri/src/
  desktop.rs                 Tauri IPC boundary and composition root
  engine.rs                  provider-independent autonomous loop
  providers.rs               normalized API dialects and SSE processing
  tools.rs                   controlled filesystem/process/Git execution
  permissions.rs             one-shot approval lifecycle
  mcp.rs                     official SDK client and tool namespaces
  store.rs                   SQLite records, audit, knowledge retrieval
  credentials.rs             native credential storage only
  types.rs                   shared native domain contracts
skills/                      versioned research/software knowledge
tests/                       UI-logic/security checks and protocol fixtures
docs/                        architecture, security model, roadmap, validation
```

See [architecture](docs/ARCHITECTURE.md), [security model](docs/SECURITY.md) and [validation](docs/VALIDATION.md).

Computer Use is selectable beside the composer: [setup and scope](docs/COMPUTER-USE.md). UnknownCheats ships as a built-in MCP with a browser login flow; [MCP setup and discovery](docs/MCP.md) covers automatic configuration/local discovery and its limits. File-edit cards expand inline to show the stored diff and review controls.
