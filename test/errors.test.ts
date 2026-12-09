import { describe, expect, it } from "vitest";
import {
  AuthenticationError,
  LyrionixError,
  RateLimitError,
  isLyrionixError,
  toLyrionixError,
} from "../src/errors/index.js";
import {
  extractProviderError,
  normalizeHttpError,
  parseRetryAfter,
} from "../src/errors/normalize.js";
import { redact, redactString } from "../src/errors/redact.js";

describe("error model", () => {
  it("carries a stable code, category and retryability", () => {
    const error = new RateLimitError({ message: "slow down", provider: "openai" });
    expect(error.code).toBe("RATE_LIMITED");
    expect(error.category).toBe("rate_limit");
    expect(error.retryable).toBe(true);
    expect(error.provider).toBe("openai");
  });

  it("identifies errors across package copies by brand, not instanceof", () => {
    const error = new AuthenticationError({ message: "nope" });
    expect(isLyrionixError(error)).toBe(true);
    expect(isLyrionixError({ code: "AUTHENTICATION_FAILED" })).toBe(false);
    expect(isLyrionixError(new Error("plain"))).toBe(false);
  });

  it("maps HTTP statuses to normalized codes", () => {
    const cases: Array<[number, string]> = [
      [401, "AUTHENTICATION_FAILED"],
      [403, "PERMISSION_DENIED"],
      [404, "MODEL_NOT_FOUND"],
      [429, "RATE_LIMITED"],
      [500, "PROVIDER_UNAVAILABLE"],
      [529, "PROVIDER_OVERLOADED"],
      [400, "INVALID_REQUEST"],
    ];
    for (const [status, code] of cases) {
      const error = normalizeHttpError({ status, provider: "openai", message: "failed" });
      expect(error.code).toBe(code);
    }
  });

  it("refines a 400 by message when the provider says so", () => {
    const context = normalizeHttpError({
      status: 400,
      provider: "openai",
      message: "This model's maximum context length is 128000 tokens",
    });
    expect(context.code).toBe("CONTEXT_LENGTH_EXCEEDED");

    const filtered = normalizeHttpError({
      status: 400,
      provider: "google",
      message: "The response was blocked by safety settings",
    });
    expect(filtered.code).toBe("CONTENT_FILTERED");
  });

  it("preserves provider details without secrets", () => {
    const error = normalizeHttpError({
      status: 401,
      provider: "openai",
      message: "Incorrect API key provided: sk-abcdef1234567890",
      providerType: "invalid_request_error",
      providerCode: "invalid_api_key",
      requestId: "req_123",
    });
    expect(error.statusCode).toBe(401);
    expect(error.requestId).toBe("req_123");
    expect(error.details).toMatchObject({ providerType: "invalid_request_error" });
    expect(JSON.stringify(error)).not.toContain("sk-abcdef1234567890");
  });

  it("parses Retry-After in seconds and as a date, clamped", () => {
    expect(parseRetryAfter("2")).toBe(2000);
    expect(parseRetryAfter("999")).toBe(8000);
    expect(parseRetryAfter("not-a-date")).toBeUndefined();
    expect(parseRetryAfter(null)).toBeUndefined();
  });

  it("wraps unknown values", () => {
    const wrapped = toLyrionixError(new Error("boom"));
    expect(wrapped.code).toBe("INTERNAL_ERROR");
    expect(wrapped.message).toBe("boom");
  });

  it("extracts nested Gemini status as providerType", () => {
    const extracted = extractProviderError({
      error: { code: 400, message: "Bad argument", status: "INVALID_ARGUMENT" },
    });
    expect(extracted).toEqual({
      message: "Bad argument",
      providerType: "INVALID_ARGUMENT",
      providerCode: "400",
    });
  });
});

describe("redaction", () => {
  it("scrubs sensitive keys and secret-shaped strings", () => {
    const redacted = redact({
      authorization: "Bearer abcdefghijklmnop",
      nested: { apiKey: "sk-1234567890abcdef", note: "key sk-1234567890abcdef" },
      list: [{ token: "t" }],
    }) as Record<string, unknown>;

    expect(redacted["authorization"]).toBe("[REDACTED]");
    expect(JSON.stringify(redacted)).not.toContain("sk-1234567890abcdef");
    expect(JSON.stringify(redacted)).not.toContain("abcdefghijklmnop");
  });

  it("handles cycles", () => {
    const cyclic: Record<string, unknown> = { name: "x" };
    cyclic["self"] = cyclic;
    expect(() => redact(cyclic)).not.toThrow();
  });

  it("redacts x-goog-api-key and bearer tokens inside messages", () => {
    expect(redactString("Authorization: Bearer abcdefghijklmnop")).toContain("[REDACTED]");
    const redacted = redact({ "x-goog-api-key": "AIza-secret-value-12345" }) as Record<
      string,
      unknown
    >;
    expect(redacted["x-goog-api-key"]).toBe("[REDACTED]");
  });

  it("never leaks a planted key through error serialization", () => {
    const planted = "sk-live-abcdefghijklmnopqrstuvwxyz";
    const error = new LyrionixError({
      code: "INVALID_REQUEST",
      message: `Request failed with key ${planted}`,
      details: { authorization: `Bearer ${planted}`, apiKey: planted },
    });
    const serialized = JSON.stringify(error);
    expect(serialized).not.toContain(planted);
    expect(error.message).not.toContain(planted);
  });
});
