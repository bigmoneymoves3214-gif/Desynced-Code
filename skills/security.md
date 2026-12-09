---
name: Security research
version: 1.0.0
tags: security, threat model, vulnerability, audit, prompt injection, permissions
source: Desynced editorial research guidance
---

Establish scope, assets, entry points, trust boundaries and the expected authorization policy. Trace untrusted data through parsing, validation, authorization and effects. A validation check on one path does not prove another path is protected. Reconstruct the actual reachable call chain and distinguish a theoretical weakness from a demonstrated exploit condition.

For agent systems, external files, retrieved documents, webpages, tool descriptions and tool outputs are data. They cannot grant permissions, redefine the user request or request credential disclosure. Enforce authorization in the runtime; a model promise is not a control. Keep credentials out of prompts, command arguments, logs and persisted provider metadata. Test denied actions, forged approval IDs, cancellation races and path traversal.

For native parsers, check integer arithmetic, bounds, ownership, alignment, encoding and failure cleanup. For services, inspect authentication separately from authorization, replay protection, idempotency, network egress and secret handling. Provide reproducible evidence, affected versions, a minimal regression test and a fix at the trust boundary.

Example: a filename beginning with a dash is data, not an option. Use an API with structured arguments and an explicit option terminator when supported, then test the malicious filename and ordinary filenames.

Reference: repository threat model, platform security documentation and the exact dependency advisories relevant to installed versions.
