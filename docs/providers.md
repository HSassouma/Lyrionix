# Provider setup

Each adapter is a subpath import. Construct it with your credentials, then reference its models as `"<providerId>/<modelId>"`.

## OpenAI

```ts
import { openai } from "lyrionix/openai";

const provider = openai({
  apiKey: process.env.OPENAI_API_KEY,
  baseURL: "https://api.openai.com/v1", // OpenAI-compatible gateways work too
  organization: "org_…",                // optional
  project: "proj_…",                    // optional
  headers: { "x-trace-id": "…" },       // optional
  allowBrowserCredentials: false,       // see security
});
```

- Endpoint used: `POST {baseURL}/chat/completions`.
- Supports: text, images (URL or base64), streaming, tools (including parallel tool calls), native `json_schema` structured output, usage details.
- `params.maxOutputTokens` is sent as `max_completion_tokens`.
- Reasoning content is not sent back to the API; doing so produces a `REASONING_DROPPED` warning.

### OpenAI-compatible gateways (including OpenRouter)

OpenAI-compatible providers such as OpenRouter, Azure gateways, vLLM, and local servers use the `openai` adapter with a custom `baseURL` (there is no separate built-in OpenRouter adapter):

```ts
const provider = openai({
  apiKey: process.env.OPENROUTER_API_KEY,
  baseURL: "https://openrouter.ai/api/v1",
  headers: {
    "http-referer": "https://your-app.example",
    "x-title": "Your App",
  },
});
```

Models outside OpenAI's curated list report `unknown` capabilities (`provenance.source === "default"`) and `providerEnforcedOutput: false` unless you declare verified support with `ai.registerCapabilities()`.

## Anthropic

```ts
import { anthropic } from "lyrionix/anthropic";

const provider = anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
  anthropicVersion: "2023-06-01", // default
});
```

- Endpoint used: `POST https://api.anthropic.com/v1/messages`.
- `max_tokens` is required by the API; Lyrionix sends `params.maxOutputTokens` or a default of 4096.
- System messages are hoisted to the top-level `system` field.
- Tool results are sent back as `tool_result` blocks in a user message — the adapter handles that conversion.
- **Structured output is prompt-shaped and SDK-validated**, not provider-enforced (`providerEnforcedOutput: false`). Anthropic's Messages API has no JSON Schema response format.
- `seed` is not supported and is reported as a `PARAM_UNSUPPORTED` warning.

## Google Gemini

```ts
import { google } from "lyrionix/google";

const provider = google({
  apiKey: process.env.GOOGLE_API_KEY,
  apiVersion: "v1beta", // default
});
```

- Endpoints used: `POST {baseURL}/models/{model}:generateContent` and `:streamGenerateContent?alt=sse` (`apiVersion` defaults to `"v1beta"` when `baseURL` is not overridden).
- The key is sent as the `x-goog-api-key` header (never in the URL, so it does not leak into logs of the request line).
- Roles map to `user` / `model`; `system` becomes `systemInstruction`.
- Native structured output uses `responseMimeType: application/json` plus `responseJsonSchema` (full JSON Schema, including `additionalProperties`). Tool parameters use `parametersJsonSchema` for the same reason.
- Prompt-level safety blocks surface as `CONTENT_FILTERED`.
- Gemini reports an invalid key as HTTP 400 or 401 (`API key not valid`); it is normalized to `AUTHENTICATION_FAILED`, not `INVALID_REQUEST`. Live requests require an account/project with active Gemini API quota and billing; quota or billing rejections surface as `RATE_LIMITED` or `PERMISSION_DENIED`.

## Multiple providers in one client

```ts
const ai = new Lyrionix({
  providers: {
    openai: openai({ apiKey: OPENAI_KEY }),
    anthropic: anthropic({ apiKey: ANTHROPIC_KEY }),
    google: google({ apiKey: GOOGLE_KEY }),
  },
});

await ai.generate({ model: "openai/gpt-4.1-mini", prompt: "…" });
await ai.generate({ model: "anthropic/claude-haiku-4-5", prompt: "…" });
```

The same application code drives all three. Provider-specific settings stay available through `providerOptions`:

```ts
await ai.generate({
  model: "google/gemini-2.5-flash",
  prompt: "…",
  providerOptions: { google: { safetySettings: [] } },
});
```

Unknown keys are passed through untouched; keys that collide with a field Lyrionix already builds are ignored, so the unified request cannot be silently corrupted.

## Capability matrix

Declared by the bundled capability data (see [Capabilities](./capabilities.md) for provenance and overrides):

| Provider | Text | Streaming | Tools | Parallel tools | Structured output | Image input |
| --- | --- | --- | --- | --- | --- | --- |
| OpenAI (curated chat models) | yes | yes | yes | yes (`o4-mini`: no) | native | yes |
| Anthropic (curated models) | yes | yes | yes | yes | prompt-shaped + SDK validation | yes |
| Google Gemini (curated models) | yes | yes | yes | yes | native | yes |

Models outside the curated list report `unknown` capabilities. The library then attempts the request and reports the uncertainty rather than claiming support. Never read "no error" as "verified".

## Audio, files and citations

These part types exist in the portable message model. OpenAI's chat completions API does not accept them, so they produce a `MEDIA_UNSUPPORTED` warning instead of being silently dropped. Gemini forwards image, file and audio parts (`inlineData` / `fileData`). Anthropic forwards images only.
