# Structured output

Ask for JSON, validate it against any Standard Schema, and get a typed value — or a typed error. Validation and provider enforcement are reported separately, because they are different things.

```ts
import { Lyrionix } from "lyrionix";
import type { StandardSchemaV1 } from "lyrionix";

interface Ticket {
  title: string;
  kind: "bug" | "feature" | "question";
}

const ticketSchema: StandardSchemaV1<unknown, Ticket> = {
  "~standard": {
    version: 1,
    vendor: "my-app",
    validate: (value) => {
      const ticket = value as Partial<Ticket>;
      if (typeof ticket?.title !== "string") return { issues: [{ message: "title is required" }] };
      if (!["bug", "feature", "question"].includes(ticket.kind ?? "")) {
        return { issues: [{ message: "kind is invalid" }] };
      }
      return { value: ticket as Ticket };
    },
  },
};

const result = await ai.generate<Ticket>({
  model: "openai/gpt-4.1-mini",
  prompt: "Turn this into a ticket: 'let me export my chat history'",
  output: {
    schema: ticketSchema,
    jsonSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        kind: { type: "string", enum: ["bug", "feature", "question"] },
      },
      required: ["title", "kind"],
      additionalProperties: false,
    },
    name: "ticket",
  },
});

result.output;                 // Ticket | undefined
result.providerEnforcedOutput; // boolean: did the provider enforce the schema?
```

## Output options

| Option | Default | Meaning |
| --- | --- | --- |
| `schema` | required | Standard Schema validator; its output type flows into `result.output` |
| `jsonSchema` | — | Wire schema. Required unless the validator exposes one. |
| `name` | `"output"` | Schema name sent to the provider (sanitised) |
| `description` | — | Extra instruction included in prompt-shaped mode |
| `mode` | `"auto"` | `"provider"` or `"prompt"` to force a strategy |
| `strict` | `true` | Request strict provider enforcement where supported; your wire schema must already set `additionalProperties: false` where the provider requires it |
| `repair` | `{ maxAttempts: 0 }` | Reserved for bounded repair; see limitations |

## Modes

| Model capability | Behaviour | `providerEnforcedOutput` |
| --- | --- | --- |
| `native` | JSON Schema sent in the provider's structured-output field | `true` |
| `json-mode` | JSON mode plus prompt instructions | `false` |
| `prompt` | Prompt-injected instructions only | `false` |
| `unknown` | Attempts native, reports uncertainty | `false` (unverified support is never reported as enforced) |
| `unsupported` | Throws `UnsupportedFeatureError` before the request | — |

OpenAI and Gemini support native schema enforcement for the curated models. Anthropic does not, so it is prompt-shaped and labelled as such — never presented as provider-enforced.

## Failures

Invalid JSON or a schema mismatch throws `StructuredOutputError` with `code: "STRUCTURED_OUTPUT_INVALID"`:

```ts
try {
  await ai.generate({ …, output: { schema, jsonSchema } });
} catch (error) {
  // error.details.issues: [{ path: "kind", message: "kind is invalid" }]
  // error.details.rawText: the model output, for diagnosis
  // error.details.providerEnforced: boolean
}
```

Invalid output is never returned as validated data. A fenced ```` ```json ```` block is tolerated because models add it despite instructions; anything else is a failure.

## No validator is required

The library has no runtime dependency on Zod or any other validator. Any Standard Schema implementation works — Zod 3.24+, Zod 4, Valibot, ArkType, Effect Schema, or a hand-written object like the one above.

```ts
// with Zod
import { z } from "zod";
const schema = z.object({ title: z.string(), kind: z.enum(["bug", "feature", "question"]) });

await ai.generate({
  model,
  prompt,
  output: { schema, jsonSchema: z.toJSONSchema(schema) }, // you own the wire schema
});
```

The library deliberately does not detect Zod and convert it with its own copy: that breaks for applications on a different Zod major or with a second copy installed.
