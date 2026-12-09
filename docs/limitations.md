# Known limitations

This page is part of the product, not an afterthought. Everything here is a deliberate boundary of the 0.1 release, stated so nobody discovers it in production.

## Not implemented

| Area | Status | Notes |
| --- | --- | --- |
| Durable stream resumption | Not implemented | `EventStore` is defined; replaying stored events is not wired into `stream()`. Provider-side generation cannot be resumed at all. |
| Automatic context trimming / summarisation | Not implemented | No silent truncation and no token estimation. Oversized prompts surface as `CONTEXT_LENGTH_EXCEEDED`. |
| Structured-output repair round-trip | Not implemented | `repair.maxAttempts` is accepted but not acted on; a validation failure throws. |
| Provider routing / fallback | Not implemented | One model per request; switching providers is an application decision. |
| Cost estimation | Not implemented | Usage is reported; prices are not. |
| Embeddings, RAG, agents, workflows | Not implemented | Out of scope for 0.1. |
| Middleware / plugin pipeline | Not implemented | The seams that exist are `fetch`, `logger`, `storage`, `capabilities`, `onToolApproval`. |
| `lyrionix/node` stream piping | Not implemented | Use `toReadableStream()` and the platform's own adapters. |
| Official SQL/file storage adapters | Not implemented | The contract is documented; adapters are yours or community packages. |
| Astro Starlight documentation site | Not implemented | Documentation ships as Markdown in `docs/`. |

## Behavioural limits

- **Exactly-once tool execution across restarts is not provided.** Duplicate protection is per-run, in memory.
- **`MemoryStore` is not durable.** It is the default so that nothing persists by accident.
- **Capability data is dated, not live.** It is checked on the date in `provenance.updatedAt`; providers change models without notice.
- **Browser credential detection is best-effort.** It prevents obvious mistakes, not determined misuse.
- **OpenAI adapter uses Chat Completions, not the Responses API.** See ADR 0002.
- **Anthropic structured output is prompt-shaped.** The Messages API has no JSON Schema response format, so `providerEnforcedOutput` is `false`.
- **OpenAI chat completions does not accept file/audio parts.** They produce `MEDIA_UNSUPPORTED` warnings.
- **Streaming retries only cover opening the stream.** Once bytes are delivered, a failure ends the stream rather than duplicating output.
- **`maxToolCallsPerStep` truncates extra calls** with a warning instead of failing the run.

## Verification status

| Claim | How it was verified |
| --- | --- |
| TypeScript strict build | `tsc --noEmit` in CI |
| Unit/integration behaviour | 148 deterministic offline tests, no network |
| Provider wire formats | Fixture-based request/response tests per adapter |
| Streaming lifecycle | Invariant assertions over recorded event arrays |
| Package correctness | `publint`, `attw` (node16 + bundler), export-graph script, ESM + CJS import smoke |
| Live provider calls | **Not executed** in this environment — no credentials were available (and Gemini live generation additionally requires active billing/quota on the caller's Google account). Adapters are verified against documented wire formats and offline fixtures only. |
| Browser runtime | Not executed in a browser; the browser column is derived from documented provider CORS policy plus the absence of `node:` imports. |
| Node 22 / 24 / 26 | Node 24.20 was used locally; CI matrix covers 22, 24 and 26. |
