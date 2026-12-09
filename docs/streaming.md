# Streaming

`ai.stream()` returns a stream handle that is an async iterator of normalized events, a WHATWG `ReadableStream` projection, a tool-approval controller and a result promise — all from one request.

```ts
const stream = ai.stream({
  model: "openai/gpt-4.1-mini",
  messages: [{ role: "user", content: "Write a haiku about queues." }],
});

for await (const event of stream) {
  if (event.type === "text-delta") process.stdout.write(event.delta);
}

const result = await stream.result();
console.log(result.text, result.usage);
```

## Events

| Event | Fields |
| --- | --- |
| `stream-start` | `seq: 0`, `streamId`, `messageId`, `provider`, `model`, `conversationId?` |
| `step-start` | `stepIndex` |
| `text-delta` | `partIndex`, `delta` |
| `reasoning-delta` | `partIndex`, `delta` |
| `tool-call-start` | `partIndex`, `toolCallId`, `toolName` |
| `tool-call-delta` | `toolCallId`, `argumentsDelta` |
| `tool-call-end` | `toolCallId`, `input`, `inputRaw` |
| `tool-approval-request` | `toolCallId`, `toolName`, `input` |
| `tool-result` | `toolCallId`, `toolName`, `output`, `isError`, `durationMs` |
| `step-finish` | `stepIndex`, `finishReason`, `usage` |
| `message-finish` | `finishReason`, `usage`, `providerMetadata?`, `warnings` |
| `stream-error` | `error` (serialized, secret-free) |
| `stream-end` | `status: "complete" \| "failed" \| "cancelled"` |

## Guarantees

1. `seq` starts at `0` and increases by exactly one.
2. `stream-start` is always first; `stream-end` is always last and occurs exactly once.
3. Exactly one of `message-finish` / `stream-error` precedes `stream-end`.
4. No event is emitted after `stream-end`.
5. Cancellation produces `stream-end` with `status: "cancelled"` and a `CANCELLED` `stream-error`; the promise does not reject.
6. `partIndex` is stable for a given part within a step.

`assertStreamInvariants()` from `lyrionix/testing` checks 1–3 against a recorded event array.

## Projections

```ts
// NDJSON (default): one JSON event per line
return new Response(stream.toReadableStream(), {
  headers: { "content-type": "application/x-ndjson" },
});

// Server-sent events
return new Response(stream.toReadableStream({ framing: "sse" }), {
  headers: { "content-type": "text/event-stream" },
});
```

Both projections are pull-based: a slow consumer throttles the source and the provider body reader is cancelled when the consumer stops.

## Cancellation

```ts
const controller = new AbortController();
const stream = ai.stream({ model, prompt, signal: controller.signal });

for await (const event of stream) {
  if (event.type === "text-delta") controller.abort();
}
```

The provider request body is cancelled, partial output is retained in the result message with `status: "cancelled"`, and — in a conversation — the stored assistant message is marked `cancelled` with the parts received so far.

`stream.abort()` does the same from the stream side, and `stream.return()` (implicit when you `break` out of `for await`) closes the underlying reader.

## Tool calls while streaming

Tool calls stream as `tool-call-start` → `tool-call-delta` → `tool-call-end` (with parsed `input`), then execution produces `tool-result`, then the loop continues with a new `step-start`. With `approval: "always"` the stream suspends:

```ts
for await (const event of stream) {
  if (event.type === "tool-approval-request") {
    event.input;                 // show it to the user
    stream.approve(event.toolCallId);
    // or stream.deny(event.toolCallId, { reason: "not allowed" })
  }
}
```

Suspension is a pending promise, not polling. If the stream is aborted or abandoned while waiting, the tool is recorded as denied and the run ends as cancelled.

## Timeouts and retries

- The stream is bounded by `totalTimeoutMs` (default 300s).
- Retries apply **only while opening** the stream. Once a byte has been delivered, a retry would duplicate output, so a mid-stream failure ends with `stream-error` and `status: "failed"`.
- If a consumer keeps up, no whole-response buffering happens; the library never holds the full body before emitting.

## Non-streaming equivalent

```ts
const result = await ai.generate({ … });
// result.steps[] contains per-step finishReason/usage/content
// result.text concatenates assistant text across steps
```
