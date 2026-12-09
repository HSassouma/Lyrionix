# Tool calling

A tool is a name, a description, a Standard Schema validator, a JSON Schema for the wire, and an `execute` function. The library validates input **before** anything runs, and only executes tools you registered on the request.

```ts
import { tool } from "lyrionix";

const getWeather = tool({
  name: "get_weather",
  description: "Get the current weather for a city",
  inputSchema: {
    "~standard": {
      version: 1,
      vendor: "my-app",
      validate: (value) => {
        const input = value as { city?: unknown };
        return typeof input?.city === "string"
          ? { value: input as { city: string } }
          : { issues: [{ message: "city must be a string" }] };
      },
    },
  },
  inputJsonSchema: {
    type: "object",
    properties: { city: { type: "string" } },
    required: ["city"],
  },
  execute: async (input, ctx) => {
    // ctx: toolCallId, conversationId?, messageId, stepIndex, signal, logger, metadata
    return { city: input.city, temperatureC: 18 };
  },
});

const result = await ai.generate({
  model: "openai/gpt-4.1-mini",
  prompt: "What is the weather in Lisbon?",
  tools: [getWeather],
  toolChoice: "auto",
});

console.log(result.text);
console.log(result.toolExecutions);
```

## Why two schemas?

Validation and the wire format are separate needs. Standard Schema standardises validation, not JSON Schema introspection, and every provider tool API takes a JSON Schema. So:

1. `inputJsonSchema` (or an explicit JSON Schema exposed on the validator) is what goes to the provider.
2. `inputSchema` is what validates the arguments before execution.

If a tool has no wire schema, the request fails fast with `INVALID_REQUEST_SCHEMA` **before** any network call, rather than silently sending a tool the model cannot call correctly.

## Definition options

| Option | Default | Meaning |
| --- | --- | --- |
| `name` | required | `^[a-zA-Z0-9_-]{1,64}$` |
| `description` | required | Non-empty; models use it to choose the tool |
| `inputSchema` | required | Any Standard Schema v1 validator |
| `inputJsonSchema` | — | Wire schema (required when the validator exposes none) |
| `execute` | required | Receives the **validated** input and a `ToolContext` |
| `approval` | `"never"` | `"always"`, or `(input, ctx) => boolean` |
| `timeoutMs` | `30_000` | Hard per-tool timeout (raced, so tools ignoring the signal are still bounded) |
| `idempotent` | `false` | Declares the tool safe to retry (the engine never retries tools automatically) |
| `maxOutputChars` | `32_000` | Oversized output is truncated before going back to the model |

## Approval

```ts
const deleteAccount = tool({
  name: "delete_account",
  description: "Permanently delete an account",
  inputSchema,
  inputJsonSchema,
  approval: "always",
  execute: async ({ accountId }) => { … },
});

await ai.generate({
  model,
  prompt,
  tools: [deleteAccount],
  onToolApproval: async ({ toolName, input }) => policy.may(actingUser, toolName, input),
});
```

With `approval: "always"` and no `onToolApproval`, the call throws `TOOL_APPROVAL_REQUIRED` before making a request. A denial becomes a tool result with `isError: true` and `output: { denied: true }` so the model can respond gracefully — never a silently missing result.

## Failure semantics

Every terminal state produces a `tool-result` part with `isError` set, and a record with a `reason`:

| `reason` | Cause |
| --- | --- |
| `validation` | Schema rejected the arguments, or the model called an unregistered tool |
| `execution` | `execute` threw |
| `timeout` | Exceeded `timeoutMs` |
| `denied` | Approval refused |
| `duplicate` | The same `toolCallId` was repeated inside one run; the recorded result was reused |
| `cancelled` | Aborted before execution |

Tool failures are distinguishable from model failures: the record carries `error` with `category: "tool"`, and the loop continues so the model can recover.

## Limits

`maxSteps` (default 5), `maxToolCallsPerStep` (8), `maxConcurrentToolCalls` (4) and `totalTimeoutMs` (300s) bound the loop. Hitting `maxSteps` ends the run with `finishReason: "step-limit"` and a warning — not an exception, because a partial answer is a legitimate outcome.

## What the library does not do

- It never authorizes a tool. Your `execute` and `approval` see the input; your application decides what is allowed.
- It does not provide exactly-once execution across process restarts. `toolCallId` is stable and exposed so you can implement your own idempotency key.
- It does not retry side-effecting tools. `idempotent: true` is a declaration you make; the engine still does not retry tool execution automatically.
