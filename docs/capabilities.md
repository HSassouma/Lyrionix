# Model capabilities

Capability data answers "what can this model do" without probing a provider. It is static, versioned, and honest about not knowing: `false` means unsupported, `true` means declared support, `"unknown"` means untested.

```ts
const record = ai.capabilities("openai/gpt-4.1");

record.capabilities.streaming;        // true
record.capabilities.tools;            // true
record.capabilities.structuredOutput; // "native"
record.capabilities.contextWindow;    // 1047576
record.provenance;                    // { source: "builtin", updatedAt: "2026-12-08" }
```

## Feature values

| Capability | Values |
| --- | --- |
| `text`, `streaming`, `tools`, `parallelToolCalls`, `imageInput`, `audioInput`, `audioOutput`, `fileInput`, `reasoning`, `reasoningReplay`, `embeddings` | `true`, `false`, `"unknown"` |
| `structuredOutput` | `"native"`, `"json-mode"`, `"prompt"`, `"unsupported"`, `"unknown"` |
| `contextWindow`, `maxOutputTokens` | number or absent |

## How the library uses it

| Capability | Value | Behaviour |
| --- | --- | --- |
| Tools requested | `false` | `UNSUPPORTED_FEATURE` thrown before any network call |
| Tools requested | `"unknown"` | Request proceeds; a warning is logged and returned |
| Structured output | `"native"` | JSON Schema sent to the provider |
| Structured output | `"prompt"` / `"unsupported"` | Prompt-shaped, labelled `providerEnforcedOutput: false` |
| Structured output | `"unknown"` | Attempts native and reports the uncertainty |

## Provenance

Every record says where its data came from:

| `source` | Meaning |
| --- | --- |
| `builtin` | Shipped with the adapter; `updatedAt` is the date the data was checked |
| `override` | Set programmatically via the registry |
| `custom` | Set through `ai.registerCapabilities()` |
| `default` | No data for this model — everything is `unknown` |

Capability data is a claim with a date, not a guarantee. Providers change models; `updatedAt` tells you how fresh the claim is.

## Custom models and overrides

```ts
ai.registerCapabilities(
  { provider: "openai", model: "my-fine-tune" },
  {
    ...ai.capabilities("openai/gpt-4.1").capabilities,
    structuredOutput: "prompt",
    contextWindow: 32_000,
  },
);
```

For a full replacement registry:

```ts
import { CapabilityRegistry } from "lyrionix";

const registry = new CapabilityRegistry([
  {
    provider: "openai",
    model: "gpt-4.1",
    capabilities: { … },
    provenance: { source: "custom", updatedAt: "2026-12-01", note: "verified in staging" },
  },
]);

const ai = new Lyrionix({ providers: { … }, capabilities: registry });
```

## No false equivalence

The library will not claim that a feature works across providers because it works on one. Anthropic structured output is prompt-shaped; Gemini's safety blocks surface as content filters; OpenAI chat completions refuses file/audio parts. Each of those is reported at request time rather than smoothed over.
