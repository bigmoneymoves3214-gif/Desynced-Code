# Security model and current limits

## Boundaries that exist

- Rust owns credentials, filesystem operations, subprocesses and model requests. React invokes a limited action dispatcher. Tauri capabilities do not grant generic shell/filesystem access to the webview.
- Provider URLs require HTTPS except loopback HTTP for local model servers. Embedded URL credentials, queries and fragments are rejected. Provider HTTP redirects are disabled to prevent credential forwarding.
- Keys use native `keyring`. The frontend submits a key when saving; it can later inspect only presence. Agent prompts and provider metadata do not contain the stored key.
- Native tool JSON is validated against its registered schema before permission evaluation or effects. Unknown tools fail closed.
- Filesystem tools require relative, scoped paths and reject parent traversal and symlinks. Git metadata access uses Git tools. Writes/deletes/renames require a matching version hash from a prior read; new files use the explicit `missing` sentinel.
- Native file changes save a before/after snapshot. Revert refuses to replace newer content. Renames refuse to overwrite an existing destination.
- Commands, MCP invocations and deletion require approval in normal/trusted modes. The explicit Bypass Permissions mode skips approval for registered tools, including VM tools. Approval is single-use, cancellable and time bounded. Trusted mode automatically permits only writes/renames in addition to read tools.
- Provider tools and retrieved material are explicitly treated as untrusted task data. Runtime authorization never depends on a model following that instruction.
- Shell output, file reads, search results, model responses and MCP results have bounds. Terminal operations have deadlines and cancellation. Unix process groups and Windows tree termination handle normal cancellation.

## Boundaries that do not exist yet

Bypass still enforces registered schemas, VM enable flags and target selection; it intentionally removes per-call confirmation. This is an application permission system, **not an OS isolation mechanism**. Approved commands and MCP servers run as the current user. They can read outside the project, create network connections, launch processes and mutate files outside native snapshots. Disconnecting a transport does not undo a remote tool effect.

Path checking and atomic replacement reduce accidental errors but do not constitute a race-free kernel-enforced sandbox against an adversarial process changing directory components. Strong confinement requires descriptor-relative safe filesystem APIs and platform sandbox mechanisms.

Provider/MCP output may contain sensitive project data. Messages and snapshots are plaintext in the user's native app-data SQLite database; OS file permissions and device encryption protect that data. Credential-store encryption is not database encryption. Shell environments can include ambient user secrets other than the explicitly removed common API-key variables. Do not approve untrusted commands merely because their working directory is scoped.

Verification reminders check for a successful command after native writes. They cannot prove the command was a meaningful test. External service connections and target platforms require their own integration evidence.

## Next security work

Implement project-specific path/secret rules, per-project MCP tool policies, network egress policy, native sandbox profiles, Windows Job Objects for stronger process lifecycle guarantees, race-resistant filesystem handles, crash-recovery transactions and structured audit export/retention. Add a dedicated credential-store integration test suite that never touches user entries. Review dependency advisories before publishing releases.

## VM execution target

A VM-backed chat binds one enabled target for its lifetime. The engine excludes host shell, host mutations, Git commands and MCP from that chat, including in Bypass Permissions mode. Host source inspection is read-only; explicit uploads and crash-artifact collection are controlled transfer paths. This boundary is an application tool boundary, not a sandbox around Windows or the Hyper-V management process. Ordinary host chats retain their configured host tool access.

Creation copies a detached standalone VHDX or creates a new dynamic disk for an ISO. Rollback removes only the VM created by that request and its uniquely marked directory. An interrupted creation can leave partial resources; inspect Hyper-V inventory and the recorded creation error before retrying. The app does not load drivers on the host. Specialized lab operations reject detected physical/GPU assignments.
