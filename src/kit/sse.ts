import { LyrionixError, isAbortError } from "../errors/index.js";
import { normalizeStreamError } from "../errors/normalize.js";
import { cancelledError, raceSignal } from "./abort.js";
import { readBody, resolveFetch, throwHttpResponseError } from "./http.js";

export interface SseEvent {
  event?: string;
  data: string;
  id?: string;
}

export interface SseOptions {
  provider: string;
  model?: string;
  signal?: AbortSignal;
  fetch?: typeof fetch;
}

export interface OpenStreamOptions extends SseOptions {
  url: string;
  headers: Record<string, string>;
  body: string;
}

/**
 * POST a request and return a validated streaming response. Non-2xx responses are
 * normalized before any event is produced, so consumers never see protocol noise
 * as a stream error.
 */
export async function openSseResponse(
  options: OpenStreamOptions,
): Promise<ReadableStream<Uint8Array>> {
  const fetchImpl = resolveFetch(options.fetch);

  let response: Response;
  try {
    response = await raceSignal(
      fetchImpl(options.url, {
        method: "POST",
        headers: { ...options.headers, accept: "text/event-stream" },
        body: options.body,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      }),
      options.signal,
    );
  } catch (error) {
    if (options.signal?.aborted) throw cancelledError(options.provider, options.model);
    throw normalizeStreamError(error, options.provider, options.model);
  }

  if (!response.ok) {
    const text = await readBody(response, options).catch(() => "");
    throwHttpResponseError(response, text, options);
  }

  if (!response.body) {
    throw new LyrionixError({
      message: `${options.provider} returned an empty stream body.`,
      provider: options.provider,
      code: "PROVIDER_UNAVAILABLE",
    });
  }

  return response.body;
}

/**
 * Parse a WHATWG byte stream into Server-Sent Events. Handles CRLF, comments,
 * multi-line `data:`, and a final event without a trailing blank line.
 */
export async function* parseSse(
  body: ReadableStream<Uint8Array>,
  options: { provider: string; model?: string; signal?: AbortSignal },
): AsyncGenerator<SseEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    for (;;) {
      if (options.signal?.aborted) break;
      const { done, value } = await raceSignal(reader.read(), options.signal);
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let boundary = findBoundary(buffer);
      while (boundary !== -1) {
        const chunk = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + (buffer.startsWith("\r\n", boundary) ? 4 : 2));
        const event = parseEventChunk(chunk);
        if (event) yield event;
        boundary = findBoundary(buffer);
      }
    }

    buffer += decoder.decode();
    const tail = parseEventChunk(buffer);
    if (tail) yield tail;
  } catch (error) {
    if (isAbortError(error) || options.signal?.aborted) return;
    throw normalizeStreamError(error, options.provider, options.model);
  } finally {
    // Always release the network resource, including on early consumer exit.
    await reader.cancel().catch(() => undefined);
    try {
      reader.releaseLock();
    } catch {
      /* already released */
    }
  }
}

function findBoundary(buffer: string): number {
  const lf = buffer.indexOf("\n\n");
  const crlf = buffer.indexOf("\r\n\r\n");
  if (lf === -1) return crlf;
  if (crlf === -1) return lf;
  return Math.min(lf, crlf);
}

function parseEventChunk(chunk: string): SseEvent | undefined {
  if (chunk.trim().length === 0) return undefined;
  let event: string | undefined;
  let id: string | undefined;
  const data: string[] = [];

  for (const rawLine of chunk.split(/\r?\n/)) {
    if (rawLine.startsWith(":")) continue;
    const colon = rawLine.indexOf(":");
    const field = colon === -1 ? rawLine : rawLine.slice(0, colon);
    let value = colon === -1 ? "" : rawLine.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    switch (field) {
      case "event":
        event = value;
        break;
      case "data":
        data.push(value);
        break;
      case "id":
        id = value;
        break;
      default:
        break;
    }
  }

  if (data.length === 0 && event === undefined) return undefined;
  const parsed: SseEvent = { data: data.join("\n") };
  if (event !== undefined) parsed.event = event;
  if (id !== undefined) parsed.id = id;
  return parsed;
}

export type { LyrionixError };
