import type { StreamEvent } from "./events.js";
import type { GenerateResult } from "../engine/types.js";
import type { ApprovalGate } from "./gate.js";

export type StreamFraming = "ndjson" | "sse";

export interface ReadableStreamOptions {
  /** `ndjson` (default) or `sse`. */
  framing?: StreamFraming;
}

export interface LyrionixStreamOptions<T> {
  factory: (context: StreamContext) => AsyncGenerator<StreamEvent, GenerateResult<T>>;
  gate: ApprovalGate;
  signal?: AbortSignal;
}

export interface StreamContext {
  signal: AbortSignal;
  /** Abort the whole stream from the consumer side. */
  abort(reason?: unknown): void;
}

/**
 * The public streaming handle.
 *
 * - `for await (const event of stream)` yields normalized `StreamEvent`s.
 * - `stream.toReadableStream()` produces NDJSON (default) or SSE bytes for HTTP.
 * - `stream.approve(id)` / `stream.deny(id)` resolve tool-approval suspensions.
 * - `await stream.result()` gives the aggregated result. It consumes the stream,
 *   so use it *or* manual iteration, not both.
 */
export class LyrionixStream<T = unknown> implements AsyncIterableIterator<StreamEvent> {
  readonly #iterator: AsyncGenerator<StreamEvent, GenerateResult<T>>;
  readonly #gate: ApprovalGate;
  readonly #controller = new AbortController();
  readonly #external: AbortSignal | undefined;
  #chain: Promise<unknown> = Promise.resolve();
  #result?: GenerateResult<T>;
  #settled?: Promise<GenerateResult<T>>;

  constructor(options: LyrionixStreamOptions<T>) {
    this.#gate = options.gate;
    this.#external = options.signal;
    if (options.signal?.aborted) this.#controller.abort(options.signal.reason);
    const signal = options.signal
      ? AbortSignal.any([options.signal, this.#controller.signal])
      : this.#controller.signal;

    this.#iterator = options.factory({
      signal,
      abort: (reason?: unknown) => this.abort(reason),
    });
  }

  [Symbol.asyncIterator](): AsyncIterableIterator<StreamEvent> {
    return this;
  }

  next(): Promise<IteratorResult<StreamEvent, GenerateResult<T>>> {
    const run = this.#chain.then(() => this.#iterator.next());
    this.#chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run.then((outcome) => {
      if (outcome.done) this.#result = outcome.value;
      return outcome as IteratorResult<StreamEvent, GenerateResult<T>>;
    });
  }

  async return(): Promise<IteratorResult<StreamEvent, GenerateResult<T>>> {
    this.#gate.close();
    this.#controller.abort();
    if (this.#result) return { value: this.#result, done: true };
    // Drain the generator so `runStream` emits its terminal cancellation events
    // and any conversation persistence finalizer saves the partial cancelled turn.
    for (;;) {
      const outcome = await this.next();
      if (outcome.done) return outcome;
    }
  }

  throw(error?: unknown): Promise<IteratorResult<StreamEvent, GenerateResult<T>>> {
    this.#gate.close();
    this.#controller.abort(error);
    return this.#iterator.throw(error);
  }

  /** Approve a tool call that is waiting on `tool-approval-request`. */
  approve(toolCallId: string, _options?: { reason?: string }): void {
    this.#gate.decide(toolCallId, true);
  }

  deny(toolCallId: string, _options?: { reason?: string }): void {
    this.#gate.decide(toolCallId, false);
  }

  abort(reason?: unknown): void {
    this.#gate.close();
    if (!this.#controller.signal.aborted) this.#controller.abort(reason);
  }

  get aborted(): boolean {
    return this.#controller.signal.aborted || this.#external?.aborted === true;
  }

  /** Consume the stream to completion and return the aggregated result. */
  result(): Promise<GenerateResult<T>> {
    if (this.#result) return Promise.resolve(this.#result);
    if (this.#settled) return this.#settled;
    this.#settled = (async () => {
      for (;;) {
        const outcome = await this.next();
        if (outcome.done) return outcome.value;
      }
    })();
    return this.#settled;
  }

  /** Pipe normalized events as bytes. `frame: false` for raw JSON. */
  toReadableStream(options: ReadableStreamOptions = {}): ReadableStream<Uint8Array> {
    const framing = options.framing ?? "ndjson";
    const encoder = new TextEncoder();

    return new ReadableStream<Uint8Array>({
      pull: async (controller) => {
        try {
          const outcome = await this.next();
          if (outcome.done) {
            controller.close();
            return;
          }
          controller.enqueue(encoder.encode(frame(outcome.value, framing)));
        } catch (error) {
          controller.error(error);
        }
      },
      cancel: () => {
        void this.return();
      },
    });
  }
}

function frame(event: StreamEvent, framing: StreamFraming): string {
  const json = JSON.stringify(event);
  return framing === "sse" ? `event: ${event.type}\ndata: ${json}\n\n` : `${json}\n`;
}
