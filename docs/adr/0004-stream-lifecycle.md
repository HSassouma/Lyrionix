# ADR 0004 — Stream lifecycle, cancellation and retries

**Status:** Accepted (2026-12-09)

## Context

Streaming is a first-class capability, and consumers build UIs on its event sequence. The lifecycle must be identical for every provider, including when things go wrong.

## Decision

1. The engine is the only writer of public stream events. Adapters emit low-level parts (`text-delta`, `tool-call-*`, `finish`); the engine assigns `seq`, runs the tool loop, and emits the terminal events.
2. Invariants: `seq` starts at 0 and is contiguous; `stream-start` first; `stream-end` last and exactly once; exactly one of `message-finish` / `stream-error` precedes it.
3. Cancellation ends the stream with `status: "cancelled"` and a `CANCELLED` `stream-error`. The promise does not reject — a consumer that only awaits `result()` still gets a result.
4. Retries apply only while opening the stream. After the first delivered part, a retry would duplicate output, so a failure ends the stream.
5. `toReadableStream()` is pull-based (NDJSON default, SSE optional) and cancels the provider body reader when the consumer stops.

## Consequences

- `assertStreamInvariants()` can be applied to any recorded stream, including from third-party adapters.
- A cancelled conversation turn is persisted with `status: "cancelled"` and the parts received so far.
- Durable resumption is not implemented; the event shape (`streamId`, `messageId`, `seq`) is already resumable-friendly.
