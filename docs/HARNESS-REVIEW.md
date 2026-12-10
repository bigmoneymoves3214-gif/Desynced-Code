# Empryo review and Desynced changes

Reviewed the public repository at https://github.com/proxysoul/Empryo.
The README distinguishes the public SoulForge core from the newer private Empryo desktop implementation. This comparison covers the public source, not unpublished v3 behavior.

Useful patterns inspected:

- `src/core/instructions.ts`: explicit instruction sources, global versus project scope, and bounded loading. Desynced now independently implements global defaults, explicit project guidance, and directory-scoped AGENTS.md/AGENTS.override.md discovery. The project dialog shows loaded files and discovery warnings.
- `src/core/agents/agent-verification.ts`: project check discovery and verification tied to edited work. Desynced now detects existing package scripts and root Rust manifests and supplies verification candidates to the model. It does not automatically execute repository scripts or silently enable lint fixes.
- `src/core/intelligence/repo-map.ts`: token-budgeted symbol and dependency context. Desynced now includes a bounded Tree-sitter declaration/import index with content-hash invalidation and opt-in LSP definition/reference navigation. Import syntax is kept distinct from semantic references; it is not a whole-program resolved dependency graph.

No Empryo source code or assets were copied. Its public LICENSE is Business Source License 1.1 with restrictions on commercial distribution; these changes are independent implementations of general harness ideas.

## Instruction behavior

Settings → Custom instructions saves personal defaults for all projects. Projects → project details saves explicit project instructions and shows detected repository guidance and checks. They apply on the next run, including an existing chat, and their size is included when estimating manual compaction overhead.

Priority: current user request, explicit project instructions, nearest applicable repository instructions, global defaults. Application permissions remain authoritative. AGENTS.override.md replaces AGENTS.md in its own directory. Nested files apply only to that directory subtree. Instruction reads reject symlinks, non-UTF-8 data and files above 16 KiB. Total repository text is bounded to 32 KiB; traversal stops at 8192 entries and excludes hidden directories and common dependency/build folders. Omitted guidance produces warnings; the agent is told to check for applicable omitted instructions before editing. This is scoped prompt guidance, not filesystem access enforcement.

## Releases

Each main-branch push gets its own validation run and commit-tagged release after both platform jobs succeed. Windows EXE/MSI and a Mac DMG come from that same run, with installer version 0.1.<workflow run number> so successive builds can upgrade cleanly. Publication checks the Windows artifact checksums, requires all installer types, and publishes SHA256SUMS.txt plus BUILD.txt. A draft stays unpublished until all uploads finish. Retries do not overwrite published builds. Only a build matching current main becomes Latest. Failed or pending builds leave the previous working release available. Mac architecture is identified by the DMG filename; this workflow does not promise a universal Mac binary or publisher signing/notarization.

## Repository mapping and semantic navigation

Projects → project details → Repository map offers on-demand declaration search. The agent can call `repository_map`, `code_symbols`, and `code_navigate`. Tree-sitter parses C/C++, Rust, TypeScript/TSX/JavaScript/JSX and Python. Unsupported files are omitted explicitly. C/C++ macros and incomplete files can produce partial parses; check the reported parseErrors flag.

AST results are cached in the local database by workspace/file and a content hash, so same-size edits invalidate cached results. Deleted files disappear from live scans. A scan is limited to 1000 source files, 16 MiB of source, 20,000 filesystem entries and an eight-second cooperative budget; a single file is limited to 256 KiB and 200 declarations. Parsing has a 200 ms budget per file. Returned maps contain at most 60 declarations within a 16 KB serialized budget. Generated/dependency directories and symlinks are excluded from scans. Narrow the query or call code_symbols for a specific file when results are incomplete.

Settings → Code intelligence configures installed language-server executables and arguments. No language server is downloaded or launched by saving settings or opening the map. The agent's code_navigate tool starts a stdio LSP process under normal permission checks; host LSP execution is unavailable in a VM session. AST host-source inspection remains available there. For clangd, configure compile_commands.json for accurate project flags and includes. Rust needs a Cargo workspace; TypeScript/Python servers must be installed separately.

Each navigation request initializes a server, opens the current file text, requests a definition or references, shuts down and cleans up the process. The session is capped at 45 seconds, frame sizes and returned locations are bounded, and cancellation terminates the process. Positions use one-based UTF-16 columns. Workspace-edit requests are rejected by this client, and external-workspace locations are omitted. The executable is an external program, not an OS sandbox; repository/plugin configuration loaded by that server follows the server's own behavior. Large projects may exceed the cold-start budget. Persistent server pooling and whole-program graph ranking are not implemented.
