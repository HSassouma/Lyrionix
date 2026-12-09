# Error handling

Every failure is a `LyrionixError` with a stable `code`. Codes are part of the public API; messages are not.

```ts
import { isLyrionixError } from "lyrionix";

try {
  await ai.generate({ model: "openai/gpt-4.1-mini", prompt: "hi" });
} catch (error) {
  if (isLyrionixError(error)) {
    if (error.code === "RATE_LIMITED") {
      // error.retryAfterMs is set when the provider said so
    }
    console.error(error.code, error.message, error.requestId);
  }
}
```

## Shape

| Field | Meaning |
| --- | --- |
| `code` | Stable `UPPER_SNAKE` identifier |
| `category` | Coarse group (`auth`, `rate_limit`, `tool`, `storage`, …) |
| `retryable` | Whether the default policy would retry this code |
| `provider`, `model` | When known |
| `statusCode` | Provider HTTP status, when applicable |
| `requestId` | Correlation id for support and logs |
| `retryAfterMs` | Provider hint, clamped to the max backoff |
| `details` | Extra diagnostics, redacted at construction |
| `cause` | The underlying error, when one exists |

`error.toJSON()` and `JSON.stringify(error)` are safe: credentials are scrubbed when the error is constructed.

## Codes

| Code | Category | Typical cause |
| --- | --- | --- |
| `AUTHENTICATION_FAILED` | auth | 401, invalid key |
| `PERMISSION_DENIED` | permission | 403, key lacks access |
| `INVALID_REQUEST` | invalid_request | 400/422, bad parameters |
| `MODEL_NOT_FOUND` | not_found | 404, unknown model id |
| `RATE_LIMITED` | rate_limit | 429 |
| `TIMEOUT` | timeout | Library timeout fired |
| `CANCELLED` | cancelled | Caller aborted |
| `NETWORK_ERROR` | network | DNS, TLS, connection reset |
| `PROVIDER_UNAVAILABLE` | provider | 5xx |
| `PROVIDER_OVERLOADED` | provider | 529 / capacity errors |
| `CONTEXT_LENGTH_EXCEEDED` | context | Prompt too long |
| `CONTENT_FILTERED` | content_filter | Safety/refusal |
| `UNSUPPORTED_FEATURE` | unsupported | Capability declared `false` |
| `CAPABILITY_UNVERIFIED` | unsupported | Reserved for unverified-capability signalling |
| `INVALID_REQUEST_SCHEMA` | schema | Missing wire JSON Schema |
| `STRUCTURED_OUTPUT_INVALID` | schema | Output failed validation |
| `TOOL_INPUT_INVALID` | tool | Arguments failed the schema |
| `TOOL_EXECUTION_FAILED` | tool | `execute` threw |
| `TOOL_TIMEOUT` | tool | Tool exceeded its timeout |
| `TOOL_DENIED` | tool | Approval refused |
| `TOOL_APPROVAL_REQUIRED` | tool | `approval: "always"` with no handler |
| `TOOL_STEP_LIMIT` | tool | Reserved; step limits are reported as warnings |
| `STORAGE_FAILED` | storage | Store threw |
| `STORAGE_CONFLICT` | storage | Revision mismatch |
| `STORAGE_NOT_FOUND` | storage | Missing conversation/message |
| `CONVERSION_LOSSY` | serialization | Strict mode rejected a lossy conversion |
| `SERIALIZATION_FAILED` | serialization | Bad export/import payload |
| `INSECURE_CREDENTIAL` | security | Static key refused in a browser |
| `INTERNAL_ERROR` | internal | Unexpected failure |

## Error classes

`AuthenticationError`, `PermissionError`, `InvalidRequestError`, `ModelNotFoundError`, `RateLimitError`, `TimeoutError`, `CancelledError`, `NetworkError`, `ProviderError`, `UnsupportedFeatureError`, `StructuredOutputError`, `ToolExecutionError`, `StorageError`, `StorageConflictError`, `SerializationError`, `InsecureCredentialError`.

Use `code` rather than class identity. `isLyrionixError()` checks a realm-global brand instead of `instanceof`, so two copies of the package (ESM + CJS) agree.

## Distinguishing the three "stopped early" cases

| Situation | How it shows |
| --- | --- |
| Caller cancelled | `code: "CANCELLED"`; a stream ends `status: "cancelled"` |
| Library timeout | `code: "TIMEOUT"` |
| Provider failed | provider-specific code, e.g. `PROVIDER_UNAVAILABLE` |

## Retries

Retries apply to a single provider call, only for `RATE_LIMITED`, `TIMEOUT`, `NETWORK_ERROR`, `PROVIDER_UNAVAILABLE` and `PROVIDER_OVERLOADED`. Total attempts and total delay are bounded, `Retry-After` is honoured up to `maxDelayMs`, and cancellation short-circuits immediately.

```ts
new Lyrionix({ providers, retry: false });                       // no retries
new Lyrionix({ providers, retry: 5 });                           // 5 total attempts
new Lyrionix({ providers, retry: { maxAttempts: 3, maxDelayMs: 2_000 } });
```

## Warnings

Not every degradation is an error. `result.warnings` carries `{ code, message, path?, provider? }` entries for things like dropped reasoning, unsupported media, a parameter a provider ignores, or prompt-shaped structured output. Warnings are never silently swallowed.
