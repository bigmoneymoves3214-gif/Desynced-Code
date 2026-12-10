# Continue chats from Codex and Claude Code

Desynced lists locally saved conversations under **FROM OTHER APPS**, below its own chats in the sidebar. The Chats page has a separate searchable section with a refresh control. Discovery runs at startup and periodically while the app is open.

## Continue a conversation

1. Select a Codex or Claude Code conversation to preview its locally saved text.
2. Review any partial-history or format warnings.
3. Choose an existing Desynced project and model provider. A matching working directory can be preselected; Desynced does not register an arbitrary directory from a log as a new project.
4. Choose **Continue in Desynced**. This creates a separate Desynced chat. Review the copied context and send a new prompt when ready.

If a copy already exists, open that copy to continue. Original files are never rewritten or deleted. Later edits in the source app are not merged automatically into a continued Desynced copy. Unsent Desynced drafts are preserved.

## What is imported

Visible user and assistant text is copied. Original tool calls/results, hidden reasoning, system/developer instructions, permissions, credentials, pending commands and live runtime state are not restored. Desynced uses its own current provider, skills, tools, workspace boundaries and approval policy. A copied chat starts idle; importing does not execute its historical commands.

Discovery and preview are local operations. Once you send a new prompt, the copied conversation context can be sent to the provider you selected, subject to the normal context budget. Attachments and side effects from the original app may be missing; review warnings and reattach or identify needed files in your selected project.

## Sources and compatibility

The adapters read Codex session rollouts and archived rollouts under the Codex home directory, and Claude Code main-session JSONL files under the Claude configuration directory's projects folder. Custom `CODEX_HOME` and `CLAUDE_CONFIG_DIR` values are supported. API credential files are not discovery sources. Subagent/sidechain logs are excluded.

Source logs can contain duplicate representations, edited records, compaction metadata, rollbacks and branches. The reader projects supported visible history and marks incomplete or unsupported cases rather than claiming a complete restoration of the source agent. Discovery, individual lines and imported text are bounded to keep a damaged or huge log from exhausting memory. Active files can change while being read; refresh after the source app finishes writing if needed.

The current bounds are 2,000 candidate files / 20,000 directory entries per scan, 256 MiB of changed source files per refresh, 64 MiB per source file, 100,000 records and 2 MiB per JSONL record. A complete import supports up to 4,000 visible messages / 8 MiB of text. Preview shows at most the latest 100 supported messages / 1 MiB. A larger or damaged source remains discoverable with warnings where possible, but continuing is unavailable when supported history cannot be reconstructed reliably. Repeated refreshes can index more changed files after unchanged files are skipped.

Format references: [Codex persisted item schemas](https://github.com/openai/codex/blob/8d68176ff463daa88e826ade0dce486e3e60518b/codex-rs/protocol/src/items.rs), [Codex history projection](https://github.com/openai/codex/blob/8d68176ff463daa88e826ade0dce486e3e60518b/codex-rs/app-server-protocol/src/protocol/thread_history.rs), and [Claude SDK session reader](https://github.com/anthropics/claude-agent-sdk-python/blob/8411d8eae17fd9531805be343123692d11f23b56/src/claude_agent_sdk/_internal/sessions.py). Source formats can change; other apps and cloud-only histories need separate adapters.
