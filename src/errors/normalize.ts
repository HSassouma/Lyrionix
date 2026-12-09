import type { ErrorCode } from "./codes.js";
import {
  AuthenticationError,
  LyrionixError,
  NetworkError,
  ProviderError,
  RateLimitError,
  TimeoutError,
} from "./index.js";

export interface ProviderErrorShape {
  status: number;
  provider: string;
  model?: string;
  message: string;
  providerType?: string;
  providerCode?: string;
  retryAfterMs?: number;
  requestId?: string;
}

const MESSAGE_OVERRIDES: ReadonlyArray<[RegExp, ErrorCode]> = [
  [
    /context (length|window)|maximum context|too many tokens|prompt is too long|token count exceeds/i,
    "CONTEXT_LENGTH_EXCEEDED",
  ],
  [/content (filter|policy)|safety|blocked by|responsible ai/i, "CONTENT_FILTERED"],
  [/model.*(not found|does not exist|unsupported)/i, "MODEL_NOT_FOUND"],
  [/overloaded|capacity/i, "PROVIDER_OVERLOADED"],
  [/rate.?limit|quota/i, "RATE_LIMITED"],
  [
    /invalid api key|api key (?:is )?(?:not valid|invalid|expired)|incorrect api key|authentication|unauthorized/i,
    "AUTHENTICATION_FAILED",
  ],
];

function codeForStatus(status: number): ErrorCode {
  switch (status) {
    case 401:
      return "AUTHENTICATION_FAILED";
    case 403:
      return "PERMISSION_DENIED";
    case 404:
      return "MODEL_NOT_FOUND";
    case 408:
      return "TIMEOUT";
    case 409:
      return "INVALID_REQUEST";
    case 413:
      return "INVALID_REQUEST";
    case 422:
      return "INVALID_REQUEST";
    case 429:
      return "RATE_LIMITED";
    case 529:
      return "PROVIDER_OVERLOADED";
    default:
      if (status >= 500) return "PROVIDER_UNAVAILABLE";
      return "INVALID_REQUEST";
  }
}

/** Map any provider HTTP failure to one normalized error. The single mapper. */
export function normalizeHttpError(shape: ProviderErrorShape): LyrionixError {
  let code = codeForStatus(shape.status);
  if (shape.status >= 400 && shape.status < 500 && shape.status !== 429 && shape.status !== 401) {
    for (const [pattern, override] of MESSAGE_OVERRIDES) {
      if (pattern.test(shape.message)) {
        code = override;
        break;
      }
    }
  } else if (shape.status === 429) {
    for (const [pattern, override] of MESSAGE_OVERRIDES) {
      if (override === "CONTEXT_LENGTH_EXCEEDED" && pattern.test(shape.message)) {
        code = override;
        break;
      }
    }
  }

  const details: Record<string, unknown> = {
    providerStatus: shape.status,
    ...(shape.providerType === undefined ? {} : { providerType: shape.providerType }),
    ...(shape.providerCode === undefined ? {} : { providerCode: shape.providerCode }),
  };

  const base = {
    message: `${shape.provider} request failed (${shape.status}): ${shape.message}`,
    provider: shape.provider,
    ...(shape.model === undefined ? {} : { model: shape.model }),
    ...(shape.requestId === undefined ? {} : { requestId: shape.requestId }),
    statusCode: shape.status,
    ...(shape.retryAfterMs === undefined ? {} : { retryAfterMs: shape.retryAfterMs }),
    details,
  };

  switch (code) {
    case "AUTHENTICATION_FAILED":
      return new AuthenticationError(base);
    case "RATE_LIMITED":
      return new RateLimitError(base);
    case "TIMEOUT":
      return new TimeoutError(base);
    default:
      return new LyrionixError({ ...base, code });
  }
}

/** Extract `{ message, type, code }` from the three provider error envelopes. */
export function extractProviderError(body: unknown): {
  message: string;
  providerType?: string;
  providerCode?: string;
} {
  if (typeof body !== "object" || body === null) {
    return {
      message: typeof body === "string" && body.length > 0 ? body : "Unknown provider error",
    };
  }
  const record = body as Record<string, unknown>;
  const nested =
    typeof record.error === "object" && record.error !== null
      ? (record.error as Record<string, unknown>)
      : record;

  // Gemini reports prompt-level blocks without an `error` envelope.
  const blockReason = (record.promptFeedback as { blockReason?: unknown } | undefined)?.blockReason;
  const message =
    typeof nested.message === "string"
      ? nested.message
      : typeof record.message === "string"
        ? record.message
        : typeof blockReason === "string"
          ? `Request blocked by safety settings (${blockReason})`
          : "Unknown provider error";

  const providerType =
    typeof nested.type === "string"
      ? nested.type
      : typeof nested.status === "string"
        ? nested.status
        : typeof record.status === "string"
          ? record.status
          : undefined;
  const providerCode =
    typeof nested.code === "string" || typeof nested.code === "number"
      ? String(nested.code)
      : undefined;

  return {
    message,
    ...(providerType === undefined ? {} : { providerType }),
    ...(providerCode === undefined ? {} : { providerCode }),
  };
}

/** Parse `Retry-After` (seconds or HTTP date) into milliseconds, clamped. */
export function parseRetryAfter(
  value: string | null | undefined,
  maxMs = 8_000,
): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.min(Math.max(seconds * 1000, 0), maxMs);
  const date = Date.parse(value);
  if (Number.isNaN(date)) return undefined;
  return Math.min(Math.max(date - Date.now(), 0), maxMs);
}

export function normalizeNetworkError(
  cause: unknown,
  provider: string,
  model?: string,
): LyrionixError {
  const message = cause instanceof Error ? cause.message : "Network request failed";
  return new NetworkError({
    message: `${provider} request failed: ${message}`,
    provider,
    ...(model === undefined ? {} : { model }),
    cause,
  });
}

export function normalizeStreamError(
  cause: unknown,
  provider: string,
  model?: string,
): LyrionixError {
  if (cause instanceof LyrionixError) return cause;
  const message = cause instanceof Error ? cause.message : "Provider stream failed";
  return new ProviderError({
    message: `${provider} stream failed: ${message}`,
    provider,
    ...(model === undefined ? {} : { model }),
    code: "PROVIDER_UNAVAILABLE",
    cause,
  });
}

/** Map an in-stream provider error envelope (OpenAI/OpenRouter, Anthropic, Gemini) to a normalized error. */
export function normalizeStreamErrorPayload(
  payload: { message?: unknown; type?: unknown; code?: unknown; status?: unknown },
  provider: string,
  model?: string,
): LyrionixError {
  const type = typeof payload.type === "string" ? payload.type : undefined;
  const rpcStatus = typeof payload.status === "string" ? payload.status : undefined;
  const numericCode =
    typeof payload.code === "number" && payload.code >= 400 && payload.code < 600
      ? payload.code
      : undefined;

  let status = numericCode ?? 500;
  if (numericCode === undefined) {
    if (type === "overloaded_error") status = 529;
    else if (type === "rate_limit_error" || rpcStatus === "RESOURCE_EXHAUSTED") status = 429;
    else if (type === "authentication_error" || rpcStatus === "UNAUTHENTICATED") status = 401;
    else if (type === "permission_error" || rpcStatus === "PERMISSION_DENIED") status = 403;
    else if (type === "not_found_error" || rpcStatus === "NOT_FOUND") status = 404;
    else if (type === "invalid_request_error" || rpcStatus === "INVALID_ARGUMENT") status = 400;
  }

  const providerType = type ?? rpcStatus;
  const providerCode =
    typeof payload.code === "string" || typeof payload.code === "number"
      ? String(payload.code)
      : undefined;

  return normalizeHttpError({
    status,
    provider,
    ...(model === undefined ? {} : { model }),
    message: typeof payload.message === "string" ? payload.message : `${provider} stream error`,
    ...(providerType === undefined ? {} : { providerType }),
    ...(providerCode === undefined ? {} : { providerCode }),
  });
}
