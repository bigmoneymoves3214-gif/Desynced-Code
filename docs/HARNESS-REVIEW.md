# Empryo review and Desynced changes

Reviewed the public repository at https://github.com/proxysoul/Empryo.
The README distinguishes the public SoulForge core from the newer private Empryo desktop implementation. This comparison covers the public source, not unpublished v3 behavior.

Useful patterns inspected:

- `src/core/instructions.ts`: explicit instruction sources, global versus project scope, and bounded loading. Desynced now independently implements global defaults, explicit project guidance, and directory-scoped AGENTS.md/AGENTS.override.md discovery. The project dialog shows loaded files and discovery warnings.
- `src/core/agents/agent-verification.ts`: project check discovery and verification tied to edited work. Desynced now detects existing package scripts and root Rust manifests and supplies verification candidates to the model. It does not automatically execute repository scripts or silently enable lint fixes.
- `src/core/intelligence/repo-map.ts`: token-budgeted symbol and dependency context. A persistent AST/LSP graph could improve large-project navigation, but it needs language-server lifecycle, invalidation, and reference-resolution tests. This change does not claim to implement that subsystem.

No Empryo source code or assets were copied. Its public LICENSE is Business Source License 1.1 with restrictions on commercial distribution; these changes are independent implementations of general harness ideas.

## Instruction behavior

Settings → Custom instructions saves personal defaults for all projects. Projects → project details saves explicit project instructions and shows detected repository guidance and checks. They apply on the next run, including an existing chat, and their size is included when estimating manual compaction overhead.

Priority: current user request, explicit project instructions, nearest applicable repository instructions, global defaults. Application permissions remain authoritative. AGENTS.override.md replaces AGENTS.md in its own directory. Nested files apply only to that directory subtree. Instruction reads reject symlinks, non-UTF-8 data and files above 16 KiB. Total repository text is bounded to 32 KiB; traversal stops at 8192 entries and excludes hidden directories and common dependency/build folders. Omitted guidance produces warnings; the agent is told to check for applicable omitted instructions before editing. This is scoped prompt guidance, not filesystem access enforcement.

## Releases

Each main-branch push gets its own validation run and commit-tagged release after both platform jobs succeed. Windows EXE/MSI and a Mac DMG come from that same run, with installer version 0.1.<workflow run number> so successive builds can upgrade cleanly. Publication checks the Windows artifact checksums, requires all installer types, and publishes SHA256SUMS.txt plus BUILD.txt. A draft stays unpublished until all uploads finish. Retries do not overwrite published builds. Only a build matching current main becomes Latest. Failed or pending builds leave the previous working release available. Mac architecture is identified by the DMG filename; this workflow does not promise a universal Mac binary or publisher signing/notarization.
