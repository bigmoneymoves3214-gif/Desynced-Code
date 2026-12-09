# Architecture decision: independent native agent runtime

## Shape

The application has three boundaries: a React conversation/review surface, a native Rust application layer, and replaceable external model/tool transports. Provider APIs supply inference only. Planning, permission enforcement, execution, persistence and verification belong to this repository.

```mermaid
flowchart LR
 UI[React conversation and review] --> IPC[Tauri command boundary]
 IPC --> Engine[Native agent loop]
 Engine --> Providers[Normalized provider adapters]
 Providers --> APIs[User-configured model APIs]
 Engine --> Gate[Schema validation and permission gate]
 Gate --> Native[Filesystem / process / Git tools]
 Gate --> MCP[Official MCP SDK client]
 Engine --> SQLite[(SQLite / audit / FTS5)]
 Providers --> Keyring[Native OS credential store]
 Native --> Events[Structured events]
 MCP --> Events
 Events --> UI
```

## Domain contracts

`Project` identifies a canonical local directory. `Session` identifies a conversation, model choice and execution state. `Message` represents a model turn or tool result. `ToolCall` contains an identifier, registered name, JSON arguments and optional opaque provider state. `ToolSchema` is a provider-neutral JSON Schema. `Change` stores before/after text and review status. `AgentEvent` carries activity to the UI and audit log.

The engine depends on `ModelProvider`, not a vendor SDK or wire format. An adapter returns normalized text, tool calls and usage. Anthropic/Gemini/OpenAI conversions end in `providers.rs`. Provider state such as Gemini function-call thought signatures is opaque data, not agent instructions.

The current native composition layer is one action dispatcher. It keeps credentials, filesystem APIs and process APIs outside the webview. As the IPC surface grows, split the dispatcher into typed command groups; do not expose an unrestricted shell plugin to React.

## Execution lifecycle

1. Validate the request, session/provider and canonical workspace; obtain the key from the OS store.
2. Acquire an execution lease. Reject another run in an overlapping root; a separate Git worktree permits concurrency.
3. Persist the user turn and running state. Retrieve relevant versioned knowledge locally.
4. Build bounded context from complete turns. Keep tool results next to their assistant call, including after interruption. Never replay an interrupted tool automatically.
5. Request a completion with only supported configured capabilities. Stream text events while accumulating structured calls.
6. Reject unknown tools and arguments that fail JSON Schema validation.
7. Apply the permission policy, await a one-shot approval where required, then execute through the controlled runtime.
8. Persist the structured result and return it to the provider. Denials/errors are observations, allowing recovery or clarification.
9. Continue until final response, cancellation, error or iteration limit. After native mutations, request verification and record an explicit warning if no subsequent command succeeds. A successful command is evidence, not a formal proof that tests were adequate.
10. Persist terminal state and release the workspace lease.

## Persistence and recovery

SQLite WAL stores domain records and append-only execution events. No API keys are serialized into provider records. File snapshots are recorded before mutation. Restart converts running/approval sessions to interrupted; pending approvals and native processes cannot survive restart. Conversation data remains available to resume deliberately.

The record schema is intentionally small for the first increment. Before large histories, migrate messages/sessions/changes into indexed relational tables with explicit foreign keys and transactional updates; add schema migration versions and retention/export controls. Current snapshot preparation can leave a `prepared` record after an interrupted write; surface and reconcile these rather than claiming a transaction spans SQLite and the filesystem.

## Concurrency and permissions

Different canonical roots may execute concurrently. Parent/child overlaps cannot. Worktrees share Git object storage but have independent working directories. Agent context is per session; no implicit cross-agent transcript sharing exists. Enabled Hyper-V guests are leased to the first agent that uses them until that run ends, preventing two agents from using the same guest concurrently.

Reads are automatic. Ask and automatic-read modes approve mutations. Trusted-file mode permits native writes/renames, while deletion, command execution and MCP calls still require approval. Approval identifiers resolve once, expire after ten minutes and are removed on cancellation. The model cannot approve itself. The user can explicitly select Bypass Permissions to skip all per-call approval gates; tool schema validation and configured VM access remain enforced.

Filesystem tools check path components, symlinks, root containment and content versions. Shell/MCP processes require approval because they are not confined by those checks. Add actual OS sandboxing before promising workspace or network isolation for arbitrary commands.

## Knowledge

Eleven source-controlled skill files are indexed locally at startup. Documents are split into bounded paragraph-oriented UTF-8 chunks without breaking code points. FTS5 ranks a task's terms with BM25, returning relevant chunks and source/version metadata. User documents enter the same index. The engine supplies them as lower-trust reference material. Embeddings, semantic retrieval, evaluation datasets, provenance maintenance and enabled-skill policies are the next knowledge phase.

## Extension points

- Provider: implement `ModelProvider`, normalized request/response conversion, capability handling and contract tests.
- Native tool: add a schema, permission classification, controlled handler and failure/cancellation tests.
- MCP server: configure it; discovery supplies schemas to the same execution gate. No server names are hardcoded.
- Knowledge: add/version files, references and examples; test retrieval relevance. Do not hardcode undocumented kernel offsets.
- UI: consume typed events and persisted records. Represent disconnected, unverified and failed states explicitly.

## VM driver laboratory

Sessions optionally bind an immutable executionTarget. Schema selection removes host effect tools and MCP from guest sessions; call dispatch checks target binding before approval/execution. Guest leases cover VM and lab operations. Hyper-V creation is an explicit native settings action, with source/resources validated before invoking a fixed host bridge. A short encoded bootstrap receives the complete host/guest scripts and credentials through stdin, avoiding the Windows command-line length limit.

Lab runs are persisted before checkpoint creation and before driver execution. Guest boot identity, event-query status, fresh dump metadata, load/test exit codes and observation history distinguish evidence from transport errors. Collection writes a new project artifact folder and SHA-256 manifest. Project uploads stage bounded regular files, omitting links, generated directories and .env files.

The 13 research chapters are compiled through research.rs and indexed individually with source/version metadata. Frontend browsing includes chapters and release layout references; retrieval still supplies bounded relevant chunks instead of the entire library.
