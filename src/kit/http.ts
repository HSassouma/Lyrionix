import { normalizeHttpError, parseRetryAfter, extractProviderError } from "../errors/normalize.js";
import { normalizeNetworkError } from "../errors/normalize.js";
import { cancelledError, raceSignal } from "./abort.js";

export interface HttpResult {
  status: number;
  ok: boolean;
  headers: Headers;
  text: string;
  json(): unknown;
  requestId?: string;
}

export interface HttpOptions {
  provider: string;
  model?: string;
  signal?: AbortSignal;
  fetch?: typeof fetch;
}

export function resolveFetch(provided: typeof fetch | undefined): typeof fetch {
  const impl = provided ?? globalThis.fetch;
  if (typeof impl !== "function") {
    throw new TypeError(
      "No fetch implementation available. Pass `fetch` in the provider configuration or the request options.",
    );
  }
  return impl;
}

/**
 * Perform an HTTP request and normalize transport and status failures.
 * Success is returned raw (text + lazy JSON) so adapters own wire parsing.
 */
export async function httpRequest(
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
  options: HttpOptions,
): Promise<HttpResult> {
  const fetchImpl = resolveFetch(options.fetch);

  let response: Response;
  try {
    response = await raceSignal(
      fetchImpl(url, {
        method: init.method,
        headers: init.headers,
        ...(init.body === undefined ? {} : { body: init.body }),
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      }),
      options.signal,
    );
  } catch (error) {
    if (options.signal?.aborted) throw cancelledError(options.provider, options.model);
    throw normalizeNetworkError(error, options.provider, options.model);
  }

  const requestId = extractRequestId(response.headers);

  const text = await readBody(response, options);

  if (!response.ok) {
    throwHttpResponseError(response, text, options, requestId);
  }

  return {
    status: response.status,
    ok: true,
    headers: response.headers,
    text,
    json: () => {
      const parsed = safeJsonParse(text);
      if (parsed === undefined) {
        throw normalizeHttpError({
          status: response.status,
          provider: options.provider,
          ...(options.model === undefined ? {} : { model: options.model }),
          message: "Provider returned a malformed JSON body.",
        });
      }
      return parsed;
    },
    ...(requestId === undefined ? {} : { requestId }),
  };
}

export function extractRequestId(headers: Headers): string | undefined {
  return (
    headers.get("x-request-id") ??
    headers.get("request-id") ??
    headers.get("x-goog-request-id") ??
    undefined
  );
}

export function throwHttpResponseError(
  response: Response,
  text: string,
  options: HttpOptions,
  requestId = extractRequestId(response.headers),
): never {
  const body = safeJsonParse(text);
  const extracted = extractProviderError(body ?? text);
  const retryAfterMs = parseRetryAfter(response.headers.get("retry-after"));
  throw normalizeHttpError({
    status: response.status,
    provider: options.provider,
    ...(options.model === undefined ? {} : { model: options.model }),
    message:
      extracted.message.length > 0 && extracted.message !== "Unknown provider error"
        ? extracted.message
        : `Request failed with status ${response.status}.`,
    ...(extracted.providerType === undefined ? {} : { providerType: extracted.providerType }),
    ...(extracted.providerCode === undefined ? {} : { providerCode: extracted.providerCode }),
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
    ...(requestId === undefined ? {} : { requestId }),
  });
}

export async function readBody(response: Response, options: HttpOptions): Promise<string> {
  try {
    return await raceSignal(response.text(), options.signal);
  } catch (error) {
    if (options.signal?.aborted) throw cancelledError(options.provider, options.model);
    throw normalizeNetworkError(error, options.provider, options.model);
  }
}

export function safeJsonParse(text: string): unknown {
  if (text.trim().length === 0) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
}
