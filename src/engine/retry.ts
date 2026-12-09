import { delay } from "../kit/abort.js";
import { RETRYABLE_CODES, type ErrorCode } from "../errors/codes.js";
import { isLyrionixError, toLyrionixError, type LyrionixError } from "../errors/index.js";

export interface RetryPolicy {
  /** Total attempts including the first. `1` disables retries. */
  maxAttempts: number;
  initialDelayMs: number;
  maxDelayMs: number;
  retryOn: ErrorCode[];
  respectRetryAfter: boolean;
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxAttempts: 3,
  initialDelayMs: 500,
  maxDelayMs: 8_000,
  retryOn: [...RETRYABLE_CODES],
  respectRetryAfter: true,
};

export type RetryPolicyInput = Partial<RetryPolicy> | number | false;

export function resolveRetryPolicy(input: RetryPolicyInput | undefined): RetryPolicy {
  if (input === false) return { ...DEFAULT_RETRY_POLICY, maxAttempts: 1 };
  if (typeof input === "number") {
    if (!Number.isInteger(input) || input < 1) {
      throw new TypeError(`maxRetries must be a positive integer, received ${input}.`);
    }
    return { ...DEFAULT_RETRY_POLICY, maxAttempts: input };
  }
  return { ...DEFAULT_RETRY_POLICY, ...input };
}

export interface RetryContext {
  attempt: number;
  maxAttempts: number;
  error: LyrionixError;
  delayMs: number;
}

export interface RunOptions {
  policy: RetryPolicy;
  signal?: AbortSignal;
  onRetry?: (context: RetryContext) => void;
  /** Total wall-clock budget across all attempts. */
  totalTimeoutMs?: number;
}

/**
 * Bounded retries for transport-level failures only. Cancellation short-circuits
 * immediately, and every attempt's delay is clamped.
 */
export async function runWithRetry<T>(
  operation: (attempt: number) => Promise<T>,
  options: RunOptions,
): Promise<{ value: T; attempts: number }> {
  const { policy } = options;
  const started = Date.now();
  let attempt = 0;
  let error: LyrionixError | undefined;

  while (attempt < policy.maxAttempts) {
    attempt += 1;
    try {
      return { value: await operation(attempt), attempts: attempt };
    } catch (caught) {
      error = toLyrionixError(caught);
      if (options.signal?.aborted) throw error;
      if (!policy.retryOn.includes(error.code) || attempt >= policy.maxAttempts) throw error;

      const backoff = Math.min(
        policy.initialDelayMs * 2 ** (attempt - 1) + Math.random() * policy.initialDelayMs * 0.25,
        policy.maxDelayMs,
      );
      const hinted =
        policy.respectRetryAfter && error.retryAfterMs !== undefined
          ? Math.min(error.retryAfterMs, policy.maxDelayMs)
          : undefined;
      const delayMs = Math.round(Math.min(hinted ?? backoff, policy.maxDelayMs));

      if (
        options.totalTimeoutMs !== undefined &&
        Date.now() - started + delayMs > options.totalTimeoutMs
      ) {
        throw error;
      }

      options.onRetry?.({ attempt, maxAttempts: policy.maxAttempts, error, delayMs });
      await delay(delayMs, options.signal);
    }
  }

  throw error ?? toLyrionixError(new Error("Retry loop exited without a result."));
}

export { isLyrionixError };
