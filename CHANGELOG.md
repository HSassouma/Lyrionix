# Lyrionix — Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). From the next release onward,
entries are generated from [Changesets](https://github.com/changesets/changesets).

## [0.1.0] — 2026-12-09

First release.

### Added

- **Providers.** OpenAI (Chat Completions), Anthropic (Messages) and Google Gemini
  (`generateContent`) adapters behind one `ProviderAdapter` contract, plus
  `lyrionix/provider` for authoring your own.
- **Generation.** `generate()`, `stream()`, `chat()` and `regenerate()` on a single
  `Lyrionix` client with typed, per-provider configuration.
- **Conversations.** Durable conversation and message resources with stable ids,
  store-assigned ordering, explicit `complete` / `incomplete` / `cancelled` / `failed`
  statuses, non-destructive edit, regeneration, and versioned export/import.
- **Streaming.** Async-iterable streams with contiguous `seq`, typed events, one terminal
  event, `toReadableStream()` bridging, NDJSON and SSE projections, abort handling and
  a documented cleanup path.
- **Tools.** Standard Schema input validation, JSON Schema on the wire, approval gates
  (`always`, `never`, predicate), per-call timeouts, bounded parallel execution, step
  limits and per-run duplicate protection.
- **Structured output.** Any Standard Schema validator, provider-native enforcement where
  available, explicit `providerEnforcedOutput` reporting, and `StructuredOutputError` with
  validation issues.
- **Capabilities.** Tri-state (`true` / `false` / `"unknown"`) model capabilities with
  provenance, override support and no false equivalence between providers.
- **Errors.** Stable error codes, typed error classes, provider context, redaction of
  secrets, retry classification and bounded retries.
- **Storage.** `MemoryStore` default and a documented `ConversationStore` / `EventStore`
  contract for developer-owned persistence.
- **Testing toolkit.** `lyrionix/testing` with a deterministic mock provider, stream
  invariant assertions, adapter contract checks and wire-format fixtures.
- **Packaging.** ESM and CommonJS builds with declarations for every subpath, dual
  `exports`, `publint` and `attw` validation, and a provider-free root entry.
