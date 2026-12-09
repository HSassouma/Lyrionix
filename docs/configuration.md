# Configuration

Everything is configured on the client or on a request. There is no config file, no environment-variable loading and no global state.

```ts
const ai = new Lyrionix({
  providers: { openai: openai({ apiKey }) },
  defaultModel: "openai/gpt-4.1-mini",
  storage: new MemoryStore(),
  timeoutMs: 60_000,
  totalTimeoutMs: 300_000,
  retry: { maxAttempts: 3, initialDelayMs: 500, maxDelayMs: 8_000 },
  maxSteps: 5,
  logger: { warn: (entry) => console.warn(entry.message) },
});
```

## Client options

| Option | Default | Meaning |
| --- | --- | --- |
| `providers` | required | Map of provider id → adapter. The key is the id used in `"provider/model"`. |
| `defaultModel` | none | Model used when a request omits `model`. |
| `storage` | `new MemoryStore()` | Conversation store. The memory store is **not durable** across restarts. |
| `logger` | silent | `debug` / `info` / `warn` / `error` hooks. Never receives credentials. |
| `fetch` | `globalThis.fetch` | Injected transport for every adapter. |
| `headers` | none | Extra headers added to every provider request. |
| `timeoutMs` | `60_000` | Timeout for a single provider call. |
| `totalTimeoutMs` | `300_000` | Budget for a whole multi-step run (including tools). |
| `retry` | 3 attempts, 500 ms backoff | `false` disables retries; a number sets total attempts; an object sets a policy. |
| `maxSteps` | `5` | Maximum model↔tool round trips per request. |
| `maxConcurrentToolCalls` | `4` | Concurrent tool executions within a step. |
| `maxToolCallsPerStep` | `8` | Tool calls accepted from one model response. |
| `toolTimeoutMs` | `30_000` | Hard cap for any single tool execution. |
| `capabilities` | built-in registry | Replace or extend capability data. |

## Request options

Each of these may also be set per request and override the client default: `timeoutMs`, `maxSteps`, `maxConcurrentToolCalls`, `maxToolCallsPerStep`, `toolTimeoutMs`, `logger`, `fetch`, `headers`, `signal`, `metadata`, `providerOptions`.

```ts
await ai.generate({
  model: "anthropic/claude-sonnet-4-5",
  prompt: "hi",
  signal: AbortSignal.timeout(10_000),
  params: { temperature: 0.2, maxOutputTokens: 200 },
  providerOptions: { anthropic: { top_k: 40 } },
});
```

## Model references

The string form splits on the **first** `/`:

```ts
"openai/gpt-4.1"                    // provider: openai, model: gpt-4.1
"openrouter/meta-llama/Llama-3-70b" // provider: openrouter, model: meta-llama/Llama-3-70b
```

When the provider id itself cannot be guessed, use the object form:

```ts
model: { provider: "openai", model: "gpt-4.1" }
```

## Messages

```ts
// sugar
{ role: "user", content: "hello" }

// typed parts
{
  role: "user",
  parts: [
    { type: "text", text: "What is in this image?" },
    { type: "image", mediaType: "image/png", source: { type: "url", url: "https://…" } },
  ],
}
```

`generate()` requires `messages` or `prompt`, not both. `system` is hoisted into the provider's system field where the provider has one.

## Credential forms

```ts
openai({ apiKey: "…" })                          // server-side
openai({ authorization: async () => token })     // short-lived token; browser-safe
openai({ baseURL: "/api/ai", authorization: … }) // your own server route
```

The library never reads environment variables. Resolving `process.env.OPENAI_API_KEY` is your choice, so a misconfigured deploy fails loudly instead of silently using an unintended key.
