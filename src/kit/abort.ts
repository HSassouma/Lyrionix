import { CancelledError, TimeoutError } from "../errors/index.js";

export interface TimeoutController {
  signal: AbortSignal;
  /** True when the library's own timeout fired (as opposed to caller cancellation). */
  timedOut(): boolean;
  aborted(): boolean;
  dispose(): void;
}

/**
 * Compose the caller's signal with a bounded timeout, remembering which one
 * fired so a timeout is never reported as a generic cancellation.
 */
export function withTimeout(
  callerSignal: AbortSignal | undefined,
  timeoutMs: number | undefined,
): TimeoutController {
  const controller = new AbortController();
  let didTimeout = false;
  let disposed = false;

  const onCallerAbort = (): void => {
    if (!controller.signal.aborted) controller.abort(callerSignal?.reason);
  };

  if (callerSignal?.aborted) {
    controller.abort(callerSignal.reason);
  } else if (timeoutMs !== undefined && timeoutMs <= 0) {
    didTimeout = true;
    controller.abort(new Error("Lyrionix request timeout"));
  } else {
    callerSignal?.addEventListener("abort", onCallerAbort, { once: true });
  }

  const timer =
    !callerSignal?.aborted && timeoutMs !== undefined && timeoutMs > 0
      ? setTimeout(() => {
          didTimeout = true;
          if (!controller.signal.aborted) controller.abort(new Error("Lyrionix request timeout"));
        }, timeoutMs)
      : undefined;

  return {
    signal: controller.signal,
    timedOut: () => didTimeout,
    aborted: () => controller.signal.aborted,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      if (timer !== undefined) clearTimeout(timer);
      callerSignal?.removeEventListener("abort", onCallerAbort);
    },
  };
}

export function timeoutError(timeoutMs: number, provider?: string, model?: string): TimeoutError {
  return new TimeoutError({
    message: `Request timed out after ${timeoutMs}ms.`,
    ...(provider === undefined ? {} : { provider }),
    ...(model === undefined ? {} : { model }),
    details: { timeoutMs },
  });
}

export function cancelledError(provider?: string, model?: string): CancelledError {
  return new CancelledError({
    message: "Request was cancelled.",
    ...(provider === undefined ? {} : { provider }),
    ...(model === undefined ? {} : { model }),
  });
}

/**
 * Race a promise against an abort signal. Custom `fetch` implementations are not
 * required to honour the signal, so the library enforces cancellation itself.
 */
export function raceSignal<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason ?? cancelledError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(signal.reason ?? cancelledError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

/** Sleep that rejects immediately when the signal aborts. */
export function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(cancelledError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(cancelledError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
