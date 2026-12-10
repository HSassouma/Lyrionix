# Lyrionix

**One interface for AI providers — inside your own application.**

Lyrionix is a TypeScript library for building AI features with OpenAI, Anthropic and Google Gemini through one consistent API. It adds conversations, streaming, tool calling, validated structured output, honest capability reporting and a testing toolkit — without a hosted service, an account, or a proxy.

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

## Why another AI library?

Because provider differences are real, and hiding them is how applications break.

- **No false equivalence.** Unsupported features throw before the request; unverified ones are reported as `unknown` and carry a warning. Anthropic structured output is labelled prompt-shaped, not "supported".
- **Conversations are durable resources.** Stable ids, store-assigned ordering, explicit `incomplete` / `cancelled` / `failed` states, non-destructive edit and regeneration, versioned export/import.
- **Streaming has a contract.** Contiguous `seq`, one terminal event, cancellation that ends cleanly, NDJSON or SSE projection, and no retry that could duplicate output.
- **Tools are validated before they run.** Standard Schema validation, JSON Schema on the wire, approval gates, timeouts, duplicate protection and bounded loops.
- **Your infrastructure stays yours.** No Lyrionix server, database, dashboard or key. Credentials are passed explicitly and never read from the environment by the library.

## Features

| | |
| --- | --- |
| Providers | OpenAI, Anthropic, Google Gemini — plus a documented adapter contract for your own |
| Generation | `generate()`, `chat()`, `regenerate()`, multi-turn conversations |
| Streaming | async iterators, WHATWG `ReadableStream`, NDJSON/SSE, cancellation, tool events |
| Tools | validation, approval, timeouts, parallel execution, step limits, duplicate protection |
| Structured output | any Standard Schema validator, native enforcement where the provider has it |
| Capabilities | tri-state (`true` / `false` / `"unknown"`) with provenance and overrides |
| Errors | stable codes, provider context, redacted details, bounded retries |
| Storage | in-memory default, documented contract for your own database |
| Testing | deterministic mock provider, fixtures, contract checks — no keys needed |

## Install and run

```bash
npm install lyrionix
```

```ts
import { Lyrionix } from "lyrionix";
import { anthropic } from "lyrionix/anthropic";

const ai = new Lyrionix({ providers: { anthropic: anthropic({ apiKey }) } });

const stream = ai.stream({
  model: "anthropic/claude-sonnet-4-5",
  messages: [{ role: "user", content: "Write a haiku about queues." }],
});

for await (const event of stream) {
  if (event.type === "text-delta") process.stdout.write(event.delta);
}
```

CommonJS works from the same install:

```js
const { Lyrionix } = require("lyrionix");
const { openai } = require("lyrionix/openai");
```

## Documentation

| Guide | |
| --- | --- |
| [Introduction](https://github.com/HSassouma/Lyrionix/blob/main/docs/index.md) | What Lyrionix is and is not |
| [Installation](https://github.com/HSassouma/Lyrionix/blob/main/docs/installation.md) | Install, first request, no-key quick start |
| [Configuration](https://github.com/HSassouma/Lyrionix/blob/main/docs/configuration.md) | Client and request options |
| [Providers](https://github.com/HSassouma/Lyrionix/blob/main/docs/providers.md) | OpenAI, Anthropic, Gemini setup and differences |
| [Chat and conversations](https://github.com/HSassouma/Lyrionix/blob/main/docs/chat-and-conversations.md) | Persistence, statuses, edit, regenerate, export |
| [Streaming](https://github.com/HSassouma/Lyrionix/blob/main/docs/streaming.md) | Events, invariants, projections, cancellation |
| [Tools](https://github.com/HSassouma/Lyrionix/blob/main/docs/tools.md) | Definitions, validation, approval, limits |
| [Structured output](https://github.com/HSassouma/Lyrionix/blob/main/docs/structured-output.md) | Schemas, modes, validation errors |
| [Capabilities](https://github.com/HSassouma/Lyrionix/blob/main/docs/capabilities.md) | Tri-state data, provenance, overrides |
| [Errors](https://github.com/HSassouma/Lyrionix/blob/main/docs/errors.md) | Codes, classes, retries, warnings |
| [Storage](https://github.com/HSassouma/Lyrionix/blob/main/docs/storage.md) | The store contract and concurrency |
| [Custom providers](https://github.com/HSassouma/Lyrionix/blob/main/docs/custom-providers.md) | Writing an adapter |
| [Testing](https://github.com/HSassouma/Lyrionix/blob/main/docs/testing.md) | Mock provider, fixtures, contract checks |
| [Runtimes and security](https://github.com/HSassouma/Lyrionix/blob/main/docs/runtimes-and-security.md) | Node, browsers, edge, credentials |
| [API reference](https://github.com/HSassouma/Lyrionix/blob/main/docs/api-reference.md) | Every public export |
| [Known limitations](https://github.com/HSassouma/Lyrionix/blob/main/docs/limitations.md) | What is not implemented, and why |

## Examples

Runnable after `npm run build`:

```bash
node examples/basic-node.mjs          # no credentials needed
node examples/streaming.mjs
node examples/tools.mjs
node examples/structured-output.mjs
node --experimental-strip-types examples/typescript.ts
node examples/openai.mjs              # needs OPENAI_API_KEY
node examples/anthropic.mjs           # needs ANTHROPIC_API_KEY
node examples/gemini.mjs              # needs GOOGLE_API_KEY
node examples/custom-fetch.mjs
```

## Development

```bash
npm install
npm run typecheck     # tsc --noEmit
npm run lint          # eslint
npm run test          # vitest
npm run build         # tsdown (ESM + CJS + declarations)
npm run validate:exports   # root entry is provider-free and universal
npm run validate:package   # publint + attw
npm run verify        # all of the above
```

## Requirements

Node.js 22+ (ESM or CommonJS), or any runtime with `fetch`, `AbortSignal`, `ReadableStream` and `crypto.randomUUID`. No `node:` imports anywhere in the library.

## Status

`0.1.0` — first release. See [Known limitations](https://github.com/HSassouma/Lyrionix/blob/main/docs/limitations.md) for what is deliberately not implemented, and [the roadmap](https://github.com/HSassouma/Lyrionix/blob/main/ROADMAP.md) for what comes next.

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](https://github.com/HSassouma/Lyrionix/blob/main/CONTRIBUTING.md) before
opening a pull request, and report vulnerabilities privately per
[SECURITY.md](https://github.com/HSassouma/Lyrionix/blob/main/SECURITY.md). Participation
follows the [Code of Conduct](https://github.com/HSassouma/Lyrionix/blob/main/CODE_OF_CONDUCT.md).

## License

MIT
