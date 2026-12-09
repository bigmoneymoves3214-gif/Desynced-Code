---
name: Advanced software engineering
version: 1.0.0
tags: architecture, implementation, refactoring, testing, performance
source: Desynced built-in editorial knowledge; verify library-specific claims against installed versions
---

Inspect the repository's instructions, manifests, entry points and tests before choosing an implementation. Identify the observed behavior, desired behavior and acceptance criteria. Make a short dependency-aware plan for tasks spanning modules. Prefer a small vertical slice with observable behavior over broad stubs.

Keep domain rules separate from transport, persistence and presentation. Use explicit contracts and structured errors. Define ownership of state, cancellation, retries, resources and transactions. A failed operation must leave a recoverable state; test errors and cancellation as deliberately as success. Use idempotency keys for remote operations that may be retried. Never retry an unknown-success mutation blindly.

Before modifying a file, read the current version. Preserve unrelated user edits. Do not report a build, test, API connection or deployment as successful unless a tool result supports that statement. Match verification to the failure mode: regression tests for logic bugs, integration tests for boundaries, visual inspection for layout. Distinguish passing fixtures from a verified external service.

For performance investigations, establish a baseline, measure the bottleneck, change one variable and compare. Treat a hypothesis as uncertain until measured. Avoid unbounded buffers, recursive retries and database locks held across network awaits. Prefer bounded queues and backpressure.

Example: for an intermittent save error, capture the exact failing path and OS error, reproduce concurrent modification, inspect write/rename atomicity and transaction order, add a conflict test, then run it on the target OS. A success-only test does not verify this bug.

Reference: repository manifests, existing tests, language/toolchain documentation pinned to the project. Record the versions used in final verification notes.
