import { describe, expect, it } from "vitest";
import { Lyrionix } from "../../src/index.js";
import { anthropic } from "../../src/anthropic.js";
import { fakeFetch, jsonResponse, sseEvent, sseResponse } from "../helpers.js";

const textBody = {
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: "claude-sonnet-4-5",
  content: [{ type: "text", text: "Hello!" }],
  stop_reason: "end_turn",
  usage: { input_tokens: 10, output_tokens: 3, cache_read_input_tokens: 2 },
};

function client(responses: Parameters<typeof fakeFetch>[0]) {
  const transport = fakeFetch(responses);
  const ai = new Lyrionix({
    providers: { anthropic: anthropic({ apiKey: "sk-ant-test", fetch: transport.fetch }) },
    retry: false,
  });
  return { ai, transport };
}

describe("Anthropic adapter", () => {
  it("posts to /v1/messages with the required headers and a top-level system field", async () => {
    const { ai, transport } = client([jsonResponse(textBody)]);
    await ai.generate({
      model: "anthropic/claude-sonnet-4-5",
      system: "Be terse.",
      prompt: "hi",
      params: { temperature: 0.3, maxOutputTokens: 100 },
    });

    const call = transport.calls[0]!;
    expect(call.url).toBe("https://api.anthropic.com/v1/messages");
    const headers = call.init.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe("sk-ant-test");
    expect(headers["anthropic-version"]).toBe("2023-06-01");
    expect(call.body).toMatchObject({
      model: "claude-sonnet-4-5",
      system: "Be terse.",
      max_tokens: 100,
      temperature: 0.3,
      messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
    });
  });

  it("defaults max_tokens because the API requires it", async () => {
    const { ai, transport } = client([jsonResponse(textBody)]);
    await ai.generate({ model: "anthropic/claude-sonnet-4-5", prompt: "hi" });
    expect((transport.calls[0]?.body as { max_tokens: number }).max_tokens).toBe(4096);
  });

  it("applies per-request headers, overriding provider-level headers", async () => {
    const transport = fakeFetch([jsonResponse(textBody)]);
    const ai = new Lyrionix({
      providers: {
        anthropic: anthropic({
          apiKey: "sk-ant-test",
          headers: { "x-trace-id": "provider" },
          fetch: transport.fetch,
        }),
      },
      retry: false,
    });

    await ai.generate({
      model: "anthropic/claude-sonnet-4-5",
      prompt: "hi",
      headers: { "x-trace-id": "request" },
    });

    expect((transport.calls[0]?.init.headers as Record<string, string>)["x-trace-id"]).toBe(
      "request",
    );
  });

  it("parses text, usage and stop reason", async () => {
    const { ai } = client([jsonResponse(textBody)]);
    const result = await ai.generate({ model: "anthropic/claude-sonnet-4-5", prompt: "hi" });

    expect(result.text).toBe("Hello!");
    expect(result.finishReason).toBe("stop");
    expect(result.usage).toEqual({
      source: "provider",
      inputTokens: 10,
      outputTokens: 3,
      totalTokens: 13,
      cachedInputTokens: 2,
    });
    expect(result.providerMetadata).toMatchObject({ anthropic: { id: "msg_1" } });
  });

  it("maps tool definitions and tool_use blocks", async () => {
    const toolBody = {
      id: "msg_2",
      type: "message",
      role: "assistant",
      model: "claude-sonnet-4-5",
      content: [{ type: "tool_use", id: "toolu_1", name: "get_weather", input: { city: "Paris" } }],
      stop_reason: "tool_use",
      usage: { input_tokens: 5, output_tokens: 5 },
    };
    const { ai, transport } = client([jsonResponse(toolBody), jsonResponse(textBody)]);

    const result = await ai.generate({
      model: "anthropic/claude-sonnet-4-5",
      prompt: "weather?",
      tools: [
        {
          name: "get_weather",
          description: "Get weather",
          inputSchema: {
            "~standard": { version: 1, vendor: "t", validate: (v) => ({ value: v }) },
          },
          inputJsonSchema: { type: "object", properties: { city: { type: "string" } } },
          execute: () => ({ tempC: 20 }),
        },
      ],
      toolChoice: "required",
    });

    expect(transport.calls[0]?.body).toMatchObject({
      tools: [
        {
          name: "get_weather",
          description: "Get weather",
          input_schema: { type: "object", properties: { city: { type: "string" } } },
        },
      ],
      tool_choice: { type: "any" },
    });
    expect(result.steps[0]?.content[0]).toMatchObject({
      type: "tool-call",
      toolCallId: "toolu_1",
      input: { city: "Paris" },
    });

    // The tool result is sent back as a user message with a tool_result block.
    const secondBody = transport.calls[1]?.body as {
      messages: Array<{ role: string; content: Array<{ type: string }> }>;
    };
    const toolResultMessage = secondBody.messages.find((message) =>
      message.content.some((block) => block.type === "tool_result"),
    );
    expect(toolResultMessage?.role).toBe("user");
  });

  it("labels structured output as prompt-shaped", async () => {
    const { ai, transport } = client([
      jsonResponse({ ...textBody, content: [{ type: "text", text: '{"a":"b"}' }] }),
    ]);
    const result = await ai.generate({
      model: "anthropic/claude-sonnet-4-5",
      prompt: "hi",
      output: {
        schema: { "~standard": { version: 1, vendor: "t", validate: (v) => ({ value: v }) } },
        jsonSchema: { type: "object" },
      },
    });

    expect(result.providerEnforcedOutput).toBe(false);
    expect((transport.calls[0]?.body as { system?: string }).system).toContain("JSON Schema");
  });

  it("maps a rate limit with Retry-After", async () => {
    const { ai } = client([
      jsonResponse(
        { type: "error", error: { type: "rate_limit_error", message: "slow down" } },
        { status: 429, headers: { "retry-after": "1" } },
      ),
    ]);
    await expect(
      ai.generate({ model: "anthropic/claude-sonnet-4-5", prompt: "hi" }),
    ).rejects.toMatchObject({
      code: "RATE_LIMITED",
      retryAfterMs: 1000,
    });
  });

  it("streams text deltas", async () => {
    const { ai } = client([
      sseResponse([
        sseEvent({
          type: "message_start",
          message: {
            id: "msg_3",
            model: "claude-sonnet-4-5",
            usage: { input_tokens: 4, output_tokens: 0 },
          },
        }),
        sseEvent({ type: "content_block_start", index: 0, content_block: { type: "text" } }),
        sseEvent({
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: "Hel" },
        }),
        sseEvent({
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: "lo" },
        }),
        sseEvent({ type: "content_block_stop", index: 0 }),
        sseEvent({
          type: "message_delta",
          delta: { stop_reason: "end_turn" },
          usage: { output_tokens: 2 },
        }),
        sseEvent({ type: "message_stop" }),
      ]),
    ]);

    const events = [];
    for await (const event of ai.stream({ model: "anthropic/claude-sonnet-4-5", prompt: "hi" }))
      events.push(event);

    const text = events
      .filter((event) => event.type === "text-delta")
      .map((event) => (event as { delta: string }).delta)
      .join("");
    expect(text).toBe("Hello");
    const finish = events.find((event) => event.type === "message-finish");
    expect(finish).toMatchObject({
      finishReason: "stop",
      usage: { inputTokens: 4, outputTokens: 2, totalTokens: 6 },
    });
  });

  it("assembles streamed tool_use blocks", async () => {
    const { ai } = client([
      sseResponse([
        sseEvent({ type: "message_start", message: { id: "msg_4", usage: { input_tokens: 1 } } }),
        sseEvent({
          type: "content_block_start",
          index: 0,
          content_block: { type: "tool_use", id: "toolu_9", name: "get_weather" },
        }),
        sseEvent({
          type: "content_block_delta",
          index: 0,
          delta: { type: "input_json_delta", partial_json: '{"city":' },
        }),
        sseEvent({
          type: "content_block_delta",
          index: 0,
          delta: { type: "input_json_delta", partial_json: '"Paris"}' },
        }),
        sseEvent({ type: "content_block_stop", index: 0 }),
        sseEvent({ type: "message_delta", delta: { stop_reason: "tool_use" } }),
      ]),
    ]);

    const events = [];
    for await (const event of ai.stream({ model: "anthropic/claude-sonnet-4-5", prompt: "hi" }))
      events.push(event);

    const end = events.find((event) => event.type === "tool-call-end");
    expect(end).toMatchObject({ toolCallId: "toolu_9", input: { city: "Paris" } });
  });

  it("normalizes in-stream error events and captures thinking signatures", async () => {
    const { ai: errAi } = client([
      sseResponse([
        sseEvent({ type: "message_start", message: { id: "msg_err" } }),
        sseEvent({
          type: "error",
          error: { type: "overloaded_error", message: "Overloaded" },
        }),
      ]),
    ]);

    const errResult = await errAi
      .stream({ model: "anthropic/claude-sonnet-4-5", prompt: "hi" })
      .result();
    expect(errResult.error?.code).toBe("PROVIDER_OVERLOADED");

    const { ai: thinkAi } = client([
      sseResponse([
        sseEvent({ type: "message_start", message: { id: "msg_think" } }),
        sseEvent({
          type: "content_block_delta",
          index: 0,
          delta: { type: "thinking_delta", thinking: "Step 1." },
        }),
        sseEvent({
          type: "content_block_delta",
          index: 0,
          delta: { type: "signature_delta", signature: "sig_abc" },
        }),
        sseEvent({
          type: "content_block_delta",
          index: 1,
          delta: { type: "text_delta", text: "Answer" },
        }),
        sseEvent({ type: "message_delta", delta: { stop_reason: "end_turn" } }),
      ]),
    ]);

    const thinkResult = await thinkAi
      .stream({ model: "anthropic/claude-sonnet-4-5", prompt: "hi" })
      .result();
    expect(thinkResult.text).toBe("Answer");
    expect(thinkResult.message.parts).toEqual([
      { type: "reasoning", text: "Step 1.", signature: "sig_abc" },
      { type: "text", text: "Answer" },
    ]);
  });
});
