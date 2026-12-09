import { describe, expect, it } from "vitest";
import { Lyrionix } from "../src/index.js";
import { openai } from "../src/openai.js";
import { fakeFetch, jsonResponse, sseEvent, sseResponse, textResponse } from "./helpers.js";

const okBody = {
  id: "chatcmpl_1",
  model: "gpt-4.1",
  choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
};

describe("retry and timeout policy", () => {
  it("retries a transient 500 and then succeeds", async () => {
    const transport = fakeFetch([
      jsonResponse({ error: { message: "boom" } }, { status: 500 }),
      jsonResponse(okBody),
    ]);
    const ai = new Lyrionix({
      providers: { openai: openai({ apiKey: "test", fetch: transport.fetch }) },
      retry: { maxAttempts: 3, initialDelayMs: 1 },
    });

    const result = await ai.generate({ model: "openai/gpt-4.1", prompt: "hi" });
    expect(result.text).toBe("ok");
    expect(transport.calls).toHaveLength(2);
    expect(result.diagnostics.attempts).toBe(1);
  });

  it("stops after maxAttempts", async () => {
    const transport = fakeFetch([jsonResponse({ error: { message: "boom" } }, { status: 503 })]);
    const ai = new Lyrionix({
      providers: { openai: openai({ apiKey: "test", fetch: transport.fetch }) },
      retry: { maxAttempts: 3, initialDelayMs: 1 },
    });

    await expect(ai.generate({ model: "openai/gpt-4.1", prompt: "hi" })).rejects.toMatchObject({
      code: "PROVIDER_UNAVAILABLE",
    });
    expect(transport.calls).toHaveLength(3);
  });

  it("does not retry a non-retryable 400", async () => {
    const transport = fakeFetch([
      jsonResponse(
        { error: { message: "bad request", type: "invalid_request_error" } },
        { status: 400 },
      ),
    ]);
    const ai = new Lyrionix({
      providers: { openai: openai({ apiKey: "test", fetch: transport.fetch }) },
      retry: { maxAttempts: 3, initialDelayMs: 1 },
    });

    await expect(ai.generate({ model: "openai/gpt-4.1", prompt: "hi" })).rejects.toMatchObject({
      code: "INVALID_REQUEST",
    });
    expect(transport.calls).toHaveLength(1);
  });

  it("honours Retry-After", async () => {
    const transport = fakeFetch([
      jsonResponse(
        { error: { message: "slow down" } },
        { status: 429, headers: { "retry-after": "0" } },
      ),
      jsonResponse(okBody),
    ]);
    const ai = new Lyrionix({
      providers: { openai: openai({ apiKey: "test", fetch: transport.fetch }) },
      retry: { maxAttempts: 2, initialDelayMs: 1 },
    });

    const result = await ai.generate({ model: "openai/gpt-4.1", prompt: "hi" });
    expect(result.text).toBe("ok");
  });

  it("disables retries with retry: false", async () => {
    const transport = fakeFetch([jsonResponse({ error: { message: "boom" } }, { status: 500 })]);
    const ai = new Lyrionix({
      providers: { openai: openai({ apiKey: "test", fetch: transport.fetch }) },
      retry: false,
    });
    await expect(ai.generate({ model: "openai/gpt-4.1", prompt: "hi" })).rejects.toBeDefined();
    expect(transport.calls).toHaveLength(1);
  });

  it("reports a timeout as TIMEOUT, not a generic abort", async () => {
    const transport = fakeFetch([
      () =>
        new Promise<Response>((resolve) => {
          setTimeout(() => resolve(jsonResponse(okBody)), 200);
        }),
    ]);
    const ai = new Lyrionix({
      providers: { openai: openai({ apiKey: "test", fetch: transport.fetch }) },
      retry: false,
    });

    await expect(
      ai.generate({ model: "openai/gpt-4.1", prompt: "hi", timeoutMs: 20 }),
    ).rejects.toMatchObject({ code: "TIMEOUT" });
  });

  it("stops retrying when the caller aborts", async () => {
    const transport = fakeFetch([jsonResponse({ error: { message: "boom" } }, { status: 500 })]);
    const ai = new Lyrionix({
      providers: { openai: openai({ apiKey: "test", fetch: transport.fetch }) },
      retry: { maxAttempts: 5, initialDelayMs: 50 },
    });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 10);

    await expect(
      ai.generate({ model: "openai/gpt-4.1", prompt: "hi", signal: controller.signal }),
    ).rejects.toMatchObject({ code: "CANCELLED" });
    expect(transport.calls.length).toBeLessThan(5);
  });

  it("normalizes a network failure", async () => {
    const transport = fakeFetch([
      () => {
        throw new TypeError("fetch failed");
      },
    ]);
    const ai = new Lyrionix({
      providers: { openai: openai({ apiKey: "test", fetch: transport.fetch }) },
      retry: false,
    });
    await expect(ai.generate({ model: "openai/gpt-4.1", prompt: "hi" })).rejects.toMatchObject({
      code: "NETWORK_ERROR",
    });
  });

  it("normalizes a malformed JSON body", async () => {
    const transport = fakeFetch([textResponse("not json")]);
    const ai = new Lyrionix({
      providers: { openai: openai({ apiKey: "test", fetch: transport.fetch }) },
      retry: false,
    });
    await expect(ai.generate({ model: "openai/gpt-4.1", prompt: "hi" })).rejects.toBeDefined();
  });

  it("retries opening a stream on 503 and then succeeds", async () => {
    const transport = fakeFetch([
      jsonResponse({ error: { message: "unavailable" } }, { status: 503 }),
      sseResponse([
        sseEvent({ choices: [{ delta: { content: "ok" } }] }),
        sseEvent({ choices: [{ delta: {}, finish_reason: "stop" }] }),
        "data: [DONE]\n\n",
      ]),
    ]);
    const ai = new Lyrionix({
      providers: { openai: openai({ apiKey: "test", fetch: transport.fetch }) },
      retry: { maxAttempts: 2, initialDelayMs: 1 },
    });

    const result = await ai.stream({ model: "openai/gpt-4.1", prompt: "hi" }).result();
    expect(result.text).toBe("ok");
    expect(transport.calls).toHaveLength(2);
  });

  it("times out opening a stalled stream using requestTimeoutMs", async () => {
    const transport = fakeFetch([
      () =>
        new Promise<Response>((resolve) => {
          setTimeout(() => resolve(jsonResponse(okBody)), 200);
        }),
    ]);
    const ai = new Lyrionix({
      providers: { openai: openai({ apiKey: "test", fetch: transport.fetch }) },
      retry: false,
    });

    const result = await ai
      .stream({ model: "openai/gpt-4.1", prompt: "hi", timeoutMs: 20 })
      .result();
    expect(result.error?.code).toBe("TIMEOUT");
  });
});
