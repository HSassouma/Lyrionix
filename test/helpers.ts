import type { MockScript } from "../src/testing.js";
import type { JsonSchema, StandardSchemaV1 } from "../src/standard-schema.js";

/** A tiny Standard Schema validator for tests (no validator dependency). */
export function testSchema<T = unknown>(
  check: (value: unknown) => string | undefined,
  jsonSchema: JsonSchema = { type: "object" },
): StandardSchemaV1<unknown, T> & { jsonSchema: JsonSchema } {
  return {
    jsonSchema,
    "~standard": {
      version: 1,
      vendor: "lyrionix-test",
      validate: (value: unknown) => {
        const problem = check(value);
        return problem === undefined
          ? { value: value as T }
          : { issues: [{ message: problem, path: [] }] };
      },
    },
  };
}

export function objectSchema(
  required: string[],
): StandardSchemaV1<unknown, Record<string, unknown>> {
  return testSchema<Record<string, unknown>>((value) => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return "expected an object";
    }
    for (const key of required) {
      if (!(key in (value as Record<string, unknown>))) return `missing ${key}`;
    }
    return undefined;
  });
}

export interface RecordedCall {
  url: string;
  init: RequestInit;
  body: unknown;
}

export interface FakeFetch {
  fetch: typeof fetch;
  calls: RecordedCall[];
}

export function jsonResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { "content-type": "application/json", ...init.headers },
  });
}

export function textResponse(
  body: string,
  init: { status?: number; headers?: Record<string, string> } = {},
): Response {
  return new Response(body, {
    status: init.status ?? 200,
    headers: { "content-type": "text/plain", ...init.headers },
  });
}

export function sseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

/** A fetch that records requests and replies from a queue of responses. */
export function fakeFetch(
  responses: Array<Response | (() => Response | Promise<Response>)>,
): FakeFetch {
  const calls: RecordedCall[] = [];
  let index = 0;
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    let body: unknown;
    if (typeof init?.body === "string") {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    calls.push({ url, init: init ?? {}, body });
    const next = responses[Math.min(index, responses.length - 1)];
    index += 1;
    if (next === undefined) throw new Error("fakeFetch ran out of responses");
    // Clone so a repeated response can be read again (bodies are single-use).
    return typeof next === "function" ? next() : next.clone();
  }) as typeof fetch;
  return { fetch: impl, calls };
}

export function sseEvent(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

export const openaiTextScript: MockScript = { text: "Hello!" };

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
