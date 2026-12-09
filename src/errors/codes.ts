/** Stable public error taxonomy. `code` values are part of the API contract. */

export const ERROR_CODES = [
  "AUTHENTICATION_FAILED",
  "PERMISSION_DENIED",
  "INVALID_REQUEST",
  "MODEL_NOT_FOUND",
  "RATE_LIMITED",
  "TIMEOUT",
  "CANCELLED",
  "NETWORK_ERROR",
  "PROVIDER_UNAVAILABLE",
  "PROVIDER_OVERLOADED",
  "CONTEXT_LENGTH_EXCEEDED",
  "CONTENT_FILTERED",
  "UNSUPPORTED_FEATURE",
  "CAPABILITY_UNVERIFIED",
  "INVALID_REQUEST_SCHEMA",
  "STRUCTURED_OUTPUT_INVALID",
  "TOOL_INPUT_INVALID",
  "TOOL_EXECUTION_FAILED",
  "TOOL_TIMEOUT",
  "TOOL_DENIED",
  "TOOL_APPROVAL_REQUIRED",
  "TOOL_STEP_LIMIT",
  "STORAGE_FAILED",
  "STORAGE_CONFLICT",
  "STORAGE_NOT_FOUND",
  "CONVERSION_LOSSY",
  "SERIALIZATION_FAILED",
  "INSECURE_CREDENTIAL",
  "INTERNAL_ERROR",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export type ErrorCategory =
  | "auth"
  | "permission"
  | "invalid_request"
  | "not_found"
  | "rate_limit"
  | "timeout"
  | "cancelled"
  | "network"
  | "provider"
  | "unsupported"
  | "context"
  | "content_filter"
  | "schema"
  | "tool"
  | "storage"
  | "serialization"
  | "security"
  | "internal";

/** Which codes a bounded retry policy may retry by default. */
export const RETRYABLE_CODES: readonly ErrorCode[] = [
  "RATE_LIMITED",
  "TIMEOUT",
  "NETWORK_ERROR",
  "PROVIDER_UNAVAILABLE",
  "PROVIDER_OVERLOADED",
];

export const CODE_CATEGORY: Readonly<Record<ErrorCode, ErrorCategory>> = {
  AUTHENTICATION_FAILED: "auth",
  PERMISSION_DENIED: "permission",
  INVALID_REQUEST: "invalid_request",
  MODEL_NOT_FOUND: "not_found",
  RATE_LIMITED: "rate_limit",
  TIMEOUT: "timeout",
  CANCELLED: "cancelled",
  NETWORK_ERROR: "network",
  PROVIDER_UNAVAILABLE: "provider",
  PROVIDER_OVERLOADED: "provider",
  CONTEXT_LENGTH_EXCEEDED: "context",
  CONTENT_FILTERED: "content_filter",
  UNSUPPORTED_FEATURE: "unsupported",
  CAPABILITY_UNVERIFIED: "unsupported",
  INVALID_REQUEST_SCHEMA: "schema",
  STRUCTURED_OUTPUT_INVALID: "schema",
  TOOL_INPUT_INVALID: "tool",
  TOOL_EXECUTION_FAILED: "tool",
  TOOL_TIMEOUT: "tool",
  TOOL_DENIED: "tool",
  TOOL_APPROVAL_REQUIRED: "tool",
  TOOL_STEP_LIMIT: "tool",
  STORAGE_FAILED: "storage",
  STORAGE_CONFLICT: "storage",
  STORAGE_NOT_FOUND: "storage",
  CONVERSION_LOSSY: "serialization",
  SERIALIZATION_FAILED: "serialization",
  INSECURE_CREDENTIAL: "security",
  INTERNAL_ERROR: "internal",
};
