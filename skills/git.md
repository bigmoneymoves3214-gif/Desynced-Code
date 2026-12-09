---
name: Git and agent collaboration
version: 1.0.0
tags: git, worktree, branch, diff, commit, merge, checkpoint
source: Desynced editorial reference; Git documentation
---

Inspect repository status, current branch, existing user changes and worktrees before modifying history or files. Preserve user edits and avoid destructive reset/clean operations unless explicitly requested. Explain what is staged and what remains unstaged before committing. Do not treat ignored files as safe to delete.

Use a separate worktree and branch for agents working concurrently on the same repository. Sharing a working directory does not provide isolation. Exchange concise task results and patch references rather than silently sharing all conversation data. Track which agent owns a file change and compare the expected version before overwriting.

Review both staged and unstaged diffs. For conflicts, understand both intents and rerun relevant checks after resolution. A clean merge does not prove semantic compatibility. A checkpoint should preserve the relevant files without accidentally staging unrelated user changes or credentials.

Example: before reverting an agent edit, compare current content with the version produced by that edit. If the user changed the file afterward, stop automatic restoration and show the conflict. Reverting by blindly restoring the oldest snapshot loses work.

Reference: https://git-scm.com/docs ; https://git-scm.com/docs/git-worktree
