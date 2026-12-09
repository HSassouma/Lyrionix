# Runtimes and security

## Runtime support

| Capability | Node 22+ (ESM/CJS) | Browsers | Edge (workerd, Deno, Bun) |
| --- | --- | --- | --- |
| Message model, client wiring, tools, structured output, stream consumption | Yes | Yes | Yes |
| In-memory store | Yes | Yes (per page, non-durable) | Yes (per isolate, non-durable) |
| Conversation persistence | your store | your store | your store |
| `lyrionix/openai` | Yes | Blocked by CORS — use your own route | Yes |
| `lyrionix/anthropic` | Yes | Header-gated; key is public | Yes |
| `lyrionix/google` | Yes | CORS allowed; key is public | Yes |

The library contains no `node:` imports in any entry point, uses `Uint8Array`/`TextEncoder` rather than `Buffer`, and relies only on platform APIs that ship in Node 22, evergreen browsers and workerd: `fetch`, `AbortSignal`, `ReadableStream`, `structuredClone`, `crypto.randomUUID`.

## Browser credentials

A library cannot make a key secret once it is in a browser bundle. Lyrionix therefore refuses to pretend otherwise.

| Adapter | `browserAccess` | Behaviour with a static key in a browser |
| --- | --- | --- |
| OpenAI | `proxy-required` | `InsecureCredentialError` — CORS blocks it regardless |
| Anthropic | `header-gated` | `InsecureCredentialError` unless `allowBrowserCredentials: true` |
| Google | `direct` | `InsecureCredentialError` unless `allowBrowserCredentials: true` |

The supported browser pattern is your own server route:

```ts
// browser bundle
const ai = new Lyrionix({
  providers: {
    openai: openai({ baseURL: "/api/ai", authorization: async () => sessionToken() }),
  },
});
```

```ts
// your route (server)
export async function POST(request: Request) {
  const upstream = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      "content-type": "application/json",
      "x-session": request.headers.get("x-session") ?? "",
    },
    body: await request.text(),
  });
  return new Response(upstream.body, { status: upstream.status, headers: upstream.headers });
}
```

Honesty about the guard: detection is best-effort (bundlers and edge runtimes evaluate code in unexpected places). It is a mistake-prevention aid, not a security boundary.

## Credential handling

- Credentials are passed explicitly. The library never reads `process.env`, so a deployment cannot silently pick up an unintended key.
- API keys live in a closure. `JSON.stringify(provider)`, `String(provider)` and model objects do not expose them.
- Errors redact `authorization`, `api-key`, `x-api-key`, `key`, `token`, `secret`, `password` keys and secret-shaped strings (`sk-…`, `sk-ant-…`, `AIza…`, bearer tokens) at construction. `error.toJSON()` is safe to log.
- Gemini keys go in a header, not the URL, so they never appear in request-line logs.
- The logger never receives credentials; message content is only included when you opt in.

## Tool execution

- Model output is untrusted: schema validation always precedes execution.
- Your application owns authorization; `approval` and `ToolContext` exist so you can enforce it.
- Tool outputs are size-limited before being sent back to the model.
- If an application-provided tool throws, the error becomes a tool result for the model and a record with a sanitized message.

## Data flow

| Where data goes | When |
| --- | --- |
| Your configured provider endpoint | On a request; nowhere else |
| Your configured store | On conversation writes |
| Your logger | Only when you supply one |

Nothing is sent to a Lyrionix-operated service, because there isn't one. No telemetry, no analytics, no hidden collection.

## Reporting a vulnerability

See [SECURITY.md](../SECURITY.md).
