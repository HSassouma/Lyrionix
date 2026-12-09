import { CODE_CATEGORY, RETRYABLE_CODES, type ErrorCategory, type ErrorCode } from "./codes.js";
import { redactRecord, redactString } from "./redact.js";

const BRAND = Symbol.for("lyrionix.error");

export interface LyrionixErrorOptions {
  code: ErrorCode;
  message: string;
  provider?: string;
  model?: string;
  requestId?: string;
  statusCode?: number;
  retryable?: boolean;
  details?: Record<string, unknown>;
  cause?: unknown;
  /** Milliseconds the provider asked us to wait (from `Retry-After`). */
  retryAfterMs?: number;
  category?: ErrorCategory;
}

/**
 * Base class for every error the library throws.
 *
 * `instanceof` is intentionally *not* the contract: identity is `code` plus a
 * realm-global brand checked by {@link isLyrionixError}, so two copies of the
 * package (dual ESM/CJS) agree.
 */
export class LyrionixError extends Error {
  declare readonly [BRAND]: true;
  readonly code: ErrorCode;
  readonly category: ErrorCategory;
  readonly retryable: boolean;
  readonly provider?: string;
  readonly model?: string;
  readonly requestId?: string;
  readonly statusCode?: number;
  readonly details?: Record<string, unknown>;
  readonly retryAfterMs?: number;

  constructor(options: LyrionixErrorOptions) {
    super(
      redactString(options.message),
      options.cause === undefined ? undefined : { cause: options.cause },
    );
    this.name = "LyrionixError";
    Object.defineProperty(this, BRAND, { value: true, enumerable: false });
    this.code = options.code;
    this.category = options.category ?? CODE_CATEGORY[options.code];
    this.retryable = options.retryable ?? RETRYABLE_CODES.includes(options.code);
    if (options.provider !== undefined) this.provider = options.provider;
    if (options.model !== undefined) this.model = options.model;
    if (options.requestId !== undefined) this.requestId = options.requestId;
    if (options.statusCode !== undefined) this.statusCode = options.statusCode;
    if (options.retryAfterMs !== undefined) this.retryAfterMs = options.retryAfterMs;
    const details = redactRecord(options.details);
    if (details !== undefined) this.details = details;
  }

  /** Safe for logs and `JSON.stringify`: credentials are scrubbed at construction. */
  toJSON(): Record<string, unknown> {
    return {
      name: this.name,
      code: this.code,
      category: this.category,
      message: this.message,
      retryable: this.retryable,
      ...(this.provider === undefined ? {} : { provider: this.provider }),
      ...(this.model === undefined ? {} : { model: this.model }),
      ...(this.requestId === undefined ? {} : { requestId: this.requestId }),
      ...(this.statusCode === undefined ? {} : { statusCode: this.statusCode }),
      ...(this.retryAfterMs === undefined ? {} : { retryAfterMs: this.retryAfterMs }),
      ...(this.details === undefined ? {} : { details: this.details }),
    };
  }
}

export class AuthenticationError extends LyrionixError {
  constructor(options: Omit<LyrionixErrorOptions, "code">) {
    super({ ...options, code: "AUTHENTICATION_FAILED" });
    this.name = "AuthenticationError";
  }
}

export class PermissionError extends LyrionixError {
  constructor(options: Omit<LyrionixErrorOptions, "code">) {
    super({ ...options, code: "PERMISSION_DENIED" });
    this.name = "PermissionError";
  }
}

export class InvalidRequestError extends LyrionixError {
  constructor(options: Omit<LyrionixErrorOptions, "code">) {
    super({ ...options, code: "INVALID_REQUEST" });
    this.name = "InvalidRequestError";
  }
}

export class ModelNotFoundError extends LyrionixError {
  constructor(options: Omit<LyrionixErrorOptions, "code">) {
    super({ ...options, code: "MODEL_NOT_FOUND", retryable: false });
    this.name = "ModelNotFoundError";
  }
}

export class RateLimitError extends LyrionixError {
  constructor(options: Omit<LyrionixErrorOptions, "code">) {
    super({ ...options, code: "RATE_LIMITED" });
    this.name = "RateLimitError";
  }
}

export class TimeoutError extends LyrionixError {
  constructor(options: Omit<LyrionixErrorOptions, "code">) {
    super({ ...options, code: "TIMEOUT" });
    this.name = "TimeoutError";
  }
}

export class CancelledError extends LyrionixError {
  constructor(options: Omit<LyrionixErrorOptions, "code" | "retryable">) {
    super({ ...options, code: "CANCELLED", retryable: false });
    this.name = "CancelledError";
  }
}

export class NetworkError extends LyrionixError {
  constructor(options: Omit<LyrionixErrorOptions, "code">) {
    super({ ...options, code: "NETWORK_ERROR" });
    this.name = "NetworkError";
  }
}

export class ProviderError extends LyrionixError {
  constructor(options: Omit<LyrionixErrorOptions, "code"> & { code?: ErrorCode }) {
    super({ ...options, code: options.code ?? "PROVIDER_UNAVAILABLE" });
    this.name = "ProviderError";
  }
}

export class UnsupportedFeatureError extends LyrionixError {
  constructor(options: Omit<LyrionixErrorOptions, "code" | "retryable">) {
    super({ ...options, code: "UNSUPPORTED_FEATURE", retryable: false });
    this.name = "UnsupportedFeatureError";
  }
}

export class StructuredOutputError extends LyrionixError {
  constructor(options: Omit<LyrionixErrorOptions, "code"> & { code?: ErrorCode }) {
    super({ ...options, code: options.code ?? "STRUCTURED_OUTPUT_INVALID", retryable: false });
    this.name = "StructuredOutputError";
  }
}

export class ToolExecutionError extends LyrionixError {
  constructor(options: Omit<LyrionixErrorOptions, "code" | "retryable">) {
    super({ ...options, code: "TOOL_EXECUTION_FAILED", retryable: false });
    this.name = "ToolExecutionError";
  }
}

export class StorageError extends LyrionixError {
  constructor(options: Omit<LyrionixErrorOptions, "code"> & { code?: ErrorCode }) {
    super({ ...options, code: options.code ?? "STORAGE_FAILED" });
    this.name = "StorageError";
  }
}

export class StorageConflictError extends StorageError {
  constructor(options: Omit<LyrionixErrorOptions, "code" | "retryable">) {
    super({ ...options, code: "STORAGE_CONFLICT" });
    this.name = "StorageConflictError";
  }
}

export class SerializationError extends LyrionixError {
  constructor(options: Omit<LyrionixErrorOptions, "code" | "retryable">) {
    super({ ...options, code: "SERIALIZATION_FAILED", retryable: false });
    this.name = "SerializationError";
  }
}

export class InsecureCredentialError extends LyrionixError {
  constructor(options: Omit<LyrionixErrorOptions, "code" | "retryable">) {
    super({ ...options, code: "INSECURE_CREDENTIAL", retryable: false });
    this.name = "InsecureCredentialError";
  }
}

export function isLyrionixError(value: unknown): value is LyrionixError {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as Record<symbol, unknown>)[BRAND] === true
  );
}

/** True for an abort-signal rejection, whichever way it surfaced. */
export function isAbortError(value: unknown): boolean {
  if (isLyrionixError(value)) return value.code === "CANCELLED";
  return (
    typeof value === "object" &&
    value !== null &&
    ((value as { name?: unknown }).name === "AbortError" ||
      (value as { name?: unknown }).name === "TimeoutError")
  );
}

export function toLyrionixError(value: unknown, fallbackMessage = "Unknown error"): LyrionixError {
  if (isLyrionixError(value)) return value;
  if (value instanceof Error) {
    return new LyrionixError({
      code: "INTERNAL_ERROR",
      message: value.message || fallbackMessage,
      cause: value,
    });
  }
  return new LyrionixError({ code: "INTERNAL_ERROR", message: fallbackMessage });
}
