# Lyrionix

One interface for AI providers — inside your own application.

Lyrionix is a TypeScript library you install into an application you already own. It gives you one consistent API for OpenAI, Anthropic and Google Gemini, plus conversations, streaming, tool calling, validated structured output, capability reporting and a testing toolkit. There is no Lyrionix account, server, proxy or dashboard: your credentials, data and deployment stay with you.

```bash
npm install lyrionix
```

```ts
import { Lyrionix } from "lyrionix";
import { openai } from "lyrionix/openai";

const ai = new Lyrionix({
  providers: { openai: openai({ apiKey: process.env.OPENAI_API_KEY }) },
});

const response = await ai.generate({
  model: "openai/gpt-4.1-mini",
  system: "You are concise.",
  prompt: "Explain JavaScript in one sentence.",
});

console.log(response.text);
```

## What you get

| Capability | Entry point | Guide |
| --- | --- | --- |
| Text generation | `ai.generate()` | this page |
| Conversations with persistence | `ai.chat()`, `ai.conversations` | [Chat and conversations](./chat-and-conversations.md) |
| Streaming | `ai.stream()` | [Streaming](./streaming.md) |
| Tool calling with validation and approval | `tools: [...]` | [Tools](./tools.md) |
| Structured output validated against any Standard Schema | `output: {...}` | [Structured output](./structured-output.md) |
| Honest model capability data | `ai.capabilities()` | [Capabilities](./capabilities.md) |
| Normalized errors | `error.code` | [Errors](./errors.md) |
| Developer-owned persistence | `storage` | [Storage](./storage.md) |
| Custom providers | `lyrionix/provider` | [Custom providers](./custom-providers.md) |
| Deterministic tests without keys | `lyrionix/testing` | [Testing](./testing.md) |

## Design rules the library holds itself to

- **No false equivalence.** If a provider or model cannot do something, you get an error before the request or a warning on the result — never a silent downgrade. Unverified support is reported as `unknown`, not as `true`.
- **No mandatory infrastructure.** Nothing leaves your process unless you configured a provider endpoint.
- **Provider differences are data, not defects.** Every result identifies its provider and model, carries usage with explicit provenance, and keeps the raw provider payload available for diagnostics.
- **One install, per-provider weight.** `lyrionix` is a single package; adapters live at `lyrionix/openai`, `lyrionix/anthropic` and `lyrionix/google`, and the root entry contains no provider code.

## Requirements

- Node.js 22 or newer (ESM or CommonJS), or any modern runtime with `fetch`, `AbortSignal`, `ReadableStream` and `crypto.randomUUID` — including Browsers, Deno, Bun and edge workers. See [Runtimes and security](./runtimes-and-security.md) for the per-provider browser picture.

## Next steps

1. [Installation and quick start](./installation.md)
2. [Configuration](./configuration.md)
3. [Provider setup](./providers.md)
4. [API reference](./api-reference.md)
