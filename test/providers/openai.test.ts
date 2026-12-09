import { describe, expect, it } from "vitest";
import { Lyrionix } from "../../src/index.js";
import { openai } from "../../src/openai.js";
import { fakeFetch, jsonResponse, sseEvent, sseResponse } from "../helpers.js";

const textBody = {
  id: "chatcmpl_1",
  object: "chat.completion",
  created: 1_700_000_000,
  model: "gpt-4.1",
  system_fingerprint: "fp_1",
  choices: [{ index: 0, message: { role: "assistant", content: "Hello!" }, finish_reason: "stop" }],
  usage: {
    prompt_tokens: 10,
    completion_tokens: 3,
    total_tokens: 13,
    prompt_tokens_details: { cached_tokens: 4 },
    completion_tokens_details: { reasoning_tokens: 1 },
  },
};

function client(responses: Parameters<typeof fakeFetch>[0]) {
  const transport = fakeFetch(responses);
  const ai = new Lyrionix({
    providers: { openai: openai({ apiKey: "sk-test", fetch: transport.fetch }) },
    retry: false,
  });
  return { ai, transport };
}

describe("OpenAI adapter", () => {
  it("posts to the chat completions endpoint with auth and mapped messages", async () => {
    const { ai, transport } = client([jsonResponse(textBody)]);
    await ai.generate({
      model: "openai/gpt-4.1",
      system: "Be terse.",
      messages: [
        { role: "user", content: "hi" },
        { role: "assistant", content: "hello" },
        { role: "user", content: "again" },
      ],
      params: { temperature: 0.2, maxOutputTokens: 50, topP: 0.9, stop: ["END"], seed: 7 },
    });

    const call = transport.calls[0]!;
    expect(call.url).toBe("https://api.openai.com/v1/chat/completions");
    expect((call.init.headers as Record<string, string>)["authorization"]).toBe("Bearer sk-test");
    expect(call.body).toMatchObject({
      model: "gpt-4.1",
      temperature: 0.2,
      max_completion_tokens: 50,
      top_p: 0.9,
      stop: ["END"],
      seed: 7,
      messages: [
        { role: "system", content: "Be terse." },
        { role: "user", content: "hi" },
        { role: "assistant", content: "hello" },
        { role: "user", content: "again" },
      ],
    });
  });

  it("parses text, usage, finish reason and provider metadata", async () => {
    const { ai } = client([jsonResponse(textBody)]);
    const result = await ai.generate({ model: "openai/gpt-4.1", prompt: "hi" });

    expect(result.text).toBe("Hello!");
    expect(result.finishReason).toBe("stop");
    expect(result.usage).toEqual({
      source: "provider",
      inputTokens: 10,
      outputTokens: 3,
      totalTokens: 13,
      cachedInputTokens: 4,
      reasoningTokens: 1,
    });
    expect(result.providerMetadata).toMatchObject({
      openai: { id: "chatcmpl_1", systemFingerprint: "fp_1" },
    });
    expect(result.raw).toBeDefined();
  });

  it("maps tools and tool calls", async () => {
    const toolBody = {
      id: "chatcmpl_2",
      model: "gpt-4.1",
      choices: [
        {
          index: 0,
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "call_1",
                type: "function",
                function: { name: "get_weather", arguments: '{"city":"Paris"}' },
              },
            ],
          },
          finish_reason: "tool_calls",
        },
      ],
      usage: { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 },
    };
    const { ai, transport } = client([jsonResponse(toolBody), jsonResponse(textBody)]);

    const result = await ai.generate({
      model: "openai/gpt-4.1",
      prompt: "weather?",
      tools: [
        {
          name: "get_weather",
          description: "Get weather",
          inputSchema: {
            "~standard": { version: 1, vendor: "t", validate: (v) => ({ value: v }) },
          },
          inputJsonSchema: { type: "object", properties: { city: { type: "string" } } },
          execute: () => ({}),
        },
      ],
      toolChoice: "auto",
    });

    expect(transport.calls[0]?.body).toMatchObject({
      tools: [
        {
          type: "function",
          function: {
            name: "get_weather",
            description: "Get weather",
            parameters: { type: "object", properties: { city: { type: "string" } } },
          },
        },
      ],
      tool_choice: "auto",
    });
    expect(result.message.parts[0]).toMatchObject({
      type: "tool-call",
      toolCallId: "call_1",
      toolName: "get_weather",
      input: { city: "Paris" },
    });
    expect(result.steps[0]?.finishReason).toBe("tool-calls");
    expect(result.finishReason).toBe("stop");
  });

  it("sends a json_schema response format for structured output", async () => {
    const { ai, transport } = client([
      jsonResponse({
        ...textBody,
        choices: [
          { index: 0, message: { role: "assistant", content: '{"a":"b"}' }, finish_reason: "stop" },
        ],
      }),
    ]);
    await ai.generate({
      model: "openai/gpt-4.1",
      prompt: "hi",
      output: {
        schema: { "~standard": { version: 1, vendor: "t", validate: (v) => ({ value: v }) } },
        jsonSchema: { type: "object", properties: { a: { type: "string" } } },
        name: "thing",
      },
    });
    expect(transport.calls[0]?.body).toMatchObject({
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "thing",
          schema: { type: "object", properties: { a: { type: "string" } } },
          strict: true,
        },
      },
    });
  });

  it("maps an authentication failure", async () => {
    const { ai } = client([
      jsonResponse(
        {
          error: {
            message: "Incorrect API key provided",
            type: "invalid_request_error",
            code: "invalid_api_key",
          },
        },
        { status: 401 },
      ),
    ]);
    await expect(ai.generate({ model: "openai/gpt-4.1", prompt: "hi" })).rejects.toMatchObject({
      code: "AUTHENTICATION_FAILED",
      statusCode: 401,
      provider: "openai",
    });
  });

  it("streams text deltas and usage", async () => {
    const { ai } = client([
      sseResponse([
        sseEvent({ id: "chatcmpl_3", model: "gpt-4.1", choices: [{ delta: { content: "Hel" } }] }),
        sseEvent({ choices: [{ delta: { content: "lo" } }] }),
        sseEvent({ choices: [{ delta: {}, finish_reason: "stop" }] }),
        sseEvent({
          choices: [],
          usage: { prompt_tokens: 2, completion_tokens: 2, total_tokens: 4 },
        }),
        "data: [DONE]\n\n",
      ]),
    ]);

    const events = [];
    for await (const event of ai.stream({ model: "openai/gpt-4.1", prompt: "hi" }))
      events.push(event);

    const text = events
      .filter((event) => event.type === "text-delta")
      .map((event) => (event as { delta: string }).delta)
      .join("");
    expect(text).toBe("Hello");
    const finish = events.find((event) => event.type === "message-finish");
    expect(finish).toMatchObject({
      finishReason: "stop",
      usage: { inputTokens: 2, outputTokens: 2 },
    });
  });

  it("assembles streamed tool calls", async () => {
    const { ai } = client([
      sseResponse([
        sseEvent({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: "call_9",
                    function: { name: "get_weather", arguments: '{"city"' },
                  },
                ],
              },
            },
          ],
        }),
        sseEvent({
          choices: [
            { delta: { tool_calls: [{ index: 0, function: { arguments: ':"Paris"}' } }] } },
          ],
        }),
        sseEvent({ choices: [{ delta: {}, finish_reason: "tool_calls" }] }),
        "data: [DONE]\n\n",
      ]),
    ]);

    const events = [];
    for await (const event of ai.stream({ model: "openai/gpt-4.1", prompt: "hi" }))
      events.push(event);

    const end = events.find((event) => event.type === "tool-call-end");
    expect(end).toMatchObject({ toolCallId: "call_9", input: { city: "Paris" } });
  });

  it("honours baseURL and an authorization function", async () => {
    const transport = fakeFetch([jsonResponse(textBody)]);
    const ai = new Lyrionix({
      providers: {
        openai: openai({
          baseURL: "https://gateway.example.com/v1",
          authorization: async () => "session-token",
          fetch: transport.fetch,
        }),
      },
      retry: false,
    });

    await ai.generate({ model: "openai/gpt-4.1", prompt: "hi" });
    expect(transport.calls[0]?.url).toBe("https://gateway.example.com/v1/chat/completions");
    expect((transport.calls[0]?.init.headers as Record<string, string>)["authorization"]).toBe(
      "Bearer session-token",
    );
  });

  it("applies per-request headers, overriding provider-level headers", async () => {
    const transport = fakeFetch([jsonResponse(textBody)]);
    const ai = new Lyrionix({
      providers: {
        openai: openai({
          apiKey: "sk-test",
          headers: { "x-trace-id": "provider" },
          fetch: transport.fetch,
        }),
      },
      retry: false,
    });

    await ai.generate({
      model: "openai/gpt-4.1",
      prompt: "hi",
      headers: { "x-trace-id": "request" },
    });

    expect((transport.calls[0]?.init.headers as Record<string, string>)["x-trace-id"]).toBe(
      "request",
    );
  });

  it("fails clearly without credentials", async () => {
    const transport = fakeFetch([jsonResponse(textBody)]);
    const ai = new Lyrionix({
      providers: { openai: openai({ fetch: transport.fetch }) },
      retry: false,
    });
    await expect(ai.generate({ model: "openai/gpt-4.1", prompt: "hi" })).rejects.toMatchObject({
      code: "INVALID_REQUEST",
    });
  });

  it("assembles fragmented tool names, late/fragmented ids, repeated ids, and parallel calls", async () => {
    const { ai } = client([
      sseResponse([
        sseEvent({
          choices: [
            {
              delta: {
                tool_calls: [{ index: 0, function: { name: "get_" } }],
              },
            },
          ],
        }),
        sseEvent({
          choices: [
            {
              delta: {
                tool_calls: [{ index: 0, id: "call_a", function: { name: "weather" } }],
              },
            },
          ],
        }),
        sseEvent({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: "call_a",
                    function: { name: "get_weather", arguments: '{"city":' },
                  },
                  { index: 1, id: "call_", function: { name: "get_time" } },
                ],
              },
            },
          ],
        }),
        sseEvent({
          choices: [
            {
              delta: {
                tool_calls: [
                  { index: 0, function: { arguments: '"Paris"}' } },
                  { index: 1, id: "b", function: { arguments: '{"tz":' } },
                ],
              },
            },
          ],
        }),
        sseEvent({
          choices: [
            {
              delta: {
                tool_calls: [{ index: 1, function: { arguments: '"UTC"}' } }],
              },
            },
          ],
        }),
        sseEvent({ choices: [{ delta: {}, finish_reason: "tool_calls" }] }),
        "data: [DONE]\n\n",
      ]),
    ]);

    const events = [];
    for await (const event of ai.stream({ model: "openai/gpt-4.1", prompt: "hi" })) {
      events.push(event);
    }

    const starts = events.filter((event) => event.type === "tool-call-start");
    expect(starts).toHaveLength(2);
    expect(starts[0]).toMatchObject({ toolCallId: "call_a", toolName: "get_weather" });
    expect(starts[1]).toMatchObject({ toolCallId: "call_b", toolName: "get_time" });

    const ends = events.filter((event) => event.type === "tool-call-end");
    expect(ends).toHaveLength(2);
    expect(ends[0]).toMatchObject({ toolCallId: "call_a", input: { city: "Paris" } });
    expect(ends[1]).toMatchObject({ toolCallId: "call_b", input: { tz: "UTC" } });
  });

  it("handles zero-argument streamed tool calls and in-stream SSE errors", async () => {
    const { ai: zeroArgAi } = client([
      sseResponse([
        sseEvent({
          choices: [
            { delta: { tool_calls: [{ index: 0, id: "call_0", function: { name: "ping" } }] } },
          ],
        }),
        sseEvent({ choices: [{ delta: {}, finish_reason: "tool_calls" }] }),
        "data: [DONE]\n\n",
      ]),
    ]);

    const zeroResult = await zeroArgAi.stream({ model: "openai/gpt-4.1", prompt: "ping" }).result();
    expect(zeroResult.message.parts).toEqual([
      { type: "tool-call", toolCallId: "call_0", toolName: "ping", input: {}, inputRaw: "" },
    ]);

    const { ai: errorAi } = client([
      sseResponse([
        sseEvent({ choices: [{ delta: { content: "partial" } }] }),
        sseEvent({ error: { message: "Rate limit exceeded", code: 429 } }),
      ]),
    ]);

    const errResult = await errorAi.stream({ model: "openai/gpt-4.1", prompt: "hi" }).result();
    expect(errResult.error?.code).toBe("RATE_LIMITED");
    expect(errResult.text).toBe("partial");
  });

  it("reports unknown capabilities and non-enforced output for OpenAI-compatible models", async () => {
    const transport = fakeFetch([
      jsonResponse({
        ...textBody,
        model: "meta-llama/llama-3.3-70b-instruct",
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: '{"ok":true}' },
            finish_reason: "stop",
          },
        ],
      }),
    ]);
    const ai = new Lyrionix({
      providers: {
        openai: openai({
          apiKey: "sk-compat",
          baseURL: "https://openrouter.ai/api/v1",
          headers: { "http-referer": "https://example.com" },
          fetch: transport.fetch,
        }),
      },
      headers: { "x-app": "lyrionix-test" },
      retry: false,
    });

    const caps = ai.capabilities("openai/meta-llama/llama-3.3-70b-instruct");
    expect(caps.provenance.source).toBe("default");
    expect(caps.capabilities.tools).toBe("unknown");
    expect(caps.capabilities.streaming).toBe("unknown");
    expect(caps.capabilities.structuredOutput).toBe("unknown");

    const result = await ai.generate({
      model: "openai/meta-llama/llama-3.3-70b-instruct",
      prompt: "hi",
      headers: { "x-title": "Demo" },
      output: {
        schema: { "~standard": { version: 1, vendor: "t", validate: (v) => ({ value: v }) } },
        jsonSchema: { type: "object", properties: { ok: { type: "boolean" } } },
      },
    });

    expect(transport.calls[0]?.url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(transport.calls[0]?.init.headers).toMatchObject({
      "http-referer": "https://example.com",
      "x-app": "lyrionix-test",
      "x-title": "Demo",
    });
    expect(result.providerEnforcedOutput).toBe(false);
    expect(result.warnings.filter((w) => w.code === "STRUCTURED_OUTPUT_EMULATED")).toHaveLength(1);
  });
});
