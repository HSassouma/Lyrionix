# Custom providers

A provider adapter translates your provider's wire format into normalized types. It does not retry, execute tools, persist, or stream-frame — the engine owns all of that, so a new provider inherits identical reliability behaviour.

```ts
import type { ProviderAdapter, LanguageModel, ModelRequest, ModelResponse, CallOptions } from "lyrionix/provider";
import { defineCapabilities, emptyUsage, httpRequest } from "lyrionix/provider";

export function myProvider(options: { apiKey: string; baseURL?: string }): ProviderAdapter {
  const baseURL = options.baseURL ?? "https://api.example.com/v1";
  const capabilities = defineCapabilities(
    { … }, // start from unknownCapabilities() in practice
    { streaming: true, tools: true, structuredOutput: "native" },
  );

  const model: LanguageModel = {
    providerId: "example",
    modelId: "example-large",
    capabilities,
    browserAccess: "proxy-required",

    async generate(request: ModelRequest, call: CallOptions): Promise<ModelResponse> {
      const response = await httpRequest(
        `${baseURL}/completions`,
        {
          method: "POST",
          headers: { authorization: `Bearer ${options.apiKey}`, "content-type": "application/json" },
          body: JSON.stringify({
            messages: request.messages.map((message) => ({
              role: message.role,
              content: message.parts
                .filter((part) => part.type === "text")
                .map((part) => part.text)
                .join(""),
            })),
          }),
        },
        {
          provider: "example",
          model: "example-large",
          signal: call.signal,
          fetch: call.fetch,
        },
      );

      const json = response.json() as { text: string };
      return {
        content: [{ type: "text", text: json.text }],
        finishReason: "stop",
        usage: emptyUsage(),
      };
    },

    async stream() {
      throw new Error("streaming not implemented for this provider");
    },
  };

  return {
    providerId: "example",
    browserAccess: "proxy-required",
    listModels: () => ["example-large"],
    model: () => model,
  };
}
```

## What `lyrionix/provider` gives you

| Export | Purpose |
| --- | --- |
| `httpRequest`, `joinUrl`, `safeJsonParse` | JSON transport with normalized errors (401/429/5xx, `Retry-After`, request ids) |
| `openSseResponse`, `parseSse` | SSE transport and a parser that handles CRLF, comments and multi-line data |
| `withTimeout`, `raceSignal`, `delay` | Timeout/cancellation primitives, including custom `fetch` implementations that ignore the signal |
| `resolveAuthHeaders`, `resolveBaseURL`, `assertBrowserCredentialPolicy` | Credential handling and the per-provider browser policy |
| `normalizeHttpError`, `normalizeStreamError`, `extractProviderError`, `parseRetryAfter` | One error mapper for every provider |
| `redact`, `redactString` | Credential scrubbing |
| `defineCapabilities`, `CapabilityRegistry` | Capability data with provenance |

This entry is marked **experimental** during 0.x. It is not imported by the root entry and does not import an adapter.

## Contract rules to respect

1. `generate()` returns normalized `content` parts, a `finishReason`, and `usage` with honest provenance. Absent token counts stay `undefined`.
2. `stream()` returns `{ parts }` — an async iterable of adapter-level parts. Do not add framing, retries, or ids beyond what the protocol provides.
3. Map provider errors to a shape that `normalizeHttpError` understands; do not invent new error codes.
4. Never throw a raw provider response body into an error message; redaction happens at construction, but you should still avoid embedding secrets.
5. Declare `browserAccess` truthfully (`direct`, `header-gated`, `proxy-required`) and fail loudly for policies that cannot work.

## Verifying an adapter

```ts
import { providerContractChecks } from "lyrionix/testing";

for (const check of providerContractChecks(adapter, "example-large", { fetch: myFixtureFetch })) {
  await check.run();
}
```

The checks assert the normalized contract (shape, usage provenance, a stream `finish` part, cancellation as `CANCELLED`). They do not prove provider correctness — use recorded fixtures for that, and live tests behind credentials.
