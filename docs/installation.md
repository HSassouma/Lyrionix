# Installation and quick start

## Install

```bash
npm install lyrionix
```

One package. Provider adapters are subpath entry points, so importing the root does not pull provider code into your bundle.

```ts
import { Lyrionix } from "lyrionix";
import { openai } from "lyrionix/openai";
import { anthropic } from "lyrionix/anthropic";
import { google } from "lyrionix/google";
```

CommonJS works from the same install:

```js
const { Lyrionix } = require("lyrionix");
const { openai } = require("lyrionix/openai");
```

## First request

```ts
import { Lyrionix } from "lyrionix";
import { openai } from "lyrionix/openai";

const ai = new Lyrionix({
  providers: {
    openai: openai({ apiKey: process.env.OPENAI_API_KEY }),
  },
});

const result = await ai.generate({
  model: "openai/gpt-4.1-mini",
  messages: [
    { role: "system", content: "You are a helpful assistant." },
    { role: "user", content: "What is a provider adapter?" },
  ],
});

console.log(result.text);
console.log(result.usage);
```

## Try it without credentials

`lyrionix/testing` ships a deterministic provider, so you can run the whole API — including streaming and tools — before you have a key.

```ts
import { Lyrionix } from "lyrionix";
import { mockProvider } from "lyrionix/testing";

const ai = new Lyrionix({
  providers: { mock: mockProvider({ scripts: [{ text: "No key needed." }] }) },
});

const result = await ai.generate({ model: "mock/mock-model", prompt: "hi" });
console.log(result.text); // "No key needed."
```

## Runnable examples in this repository

```bash
npm run build
node examples/basic-node.mjs
node examples/streaming.mjs
node examples/tools.mjs
node examples/structured-output.mjs
node --experimental-strip-types examples/typescript.ts
```

Provider examples (`examples/openai.mjs`, `examples/anthropic.mjs`, `examples/gemini.mjs`) skip themselves unless the matching API key is set.

## Environment support

| Environment | Supported | Notes |
| --- | --- | --- |
| Node.js 22+ (ESM) | Yes | Tested in CI |
| Node.js 22+ (CommonJS) | Yes | Tested in CI |
| Browsers | Yes for orchestration and your own server routes | Provider keys in a browser bundle are public; see [Runtimes and security](./runtimes-and-security.md) |
| Deno / Bun / edge workers | Yes | No `node:` imports anywhere in the library |
