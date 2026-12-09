import { describe, expect, it } from "vitest";
import { Lyrionix, tool } from "../src/index.js";
import { openai } from "../src/openai.js";
import { assertStreamInvariants, mockProvider } from "../src/testing.js";
import { unknownCapabilities } from "../src/model/types.js";
import type { StreamEvent } from "../src/stream/events.js";
import type { ModelStreamPart } from "../src/provider/contract.js";
import { fakeFetch, sseEvent } from "./helpers.js";

async function collect(stream: AsyncIterable<StreamEvent>): Promise<StreamEvent[]> {
  const events: StreamEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

const textOf = (events: StreamEvent[]): string =>
  events
    .filter(
      (event): event is Extract<StreamEvent, { type: "text-delta" }> => event.type === "text-delta",
    )
    .map((event) => event.delta)
    .join("");

describe("streaming", () => {
  it("emits a well-formed event sequence", async () => {
    const provider = mockProvider({ scripts: [{ text: "Hello streaming world" }] });
    const ai = new Lyrionix({ providers: { mock: provider } });

    const events = await collect(ai.stream({ model: "mock/mock-model", prompt: "hi" }));

    assertStreamInvariants(events);
    expect(events[0]).toMatchObject({ type: "stream-start", seq: 0, provider: "mock" });
    expect(textOf(events)).toBe("Hello streaming world");
    expect(events.at(-1)).toMatchObject({ type: "stream-end", status: "complete" });
  });

  it("returns the aggregated result", async () => {
    const provider = mockProvider({ scripts: [{ text: "aggregate me" }] });
    const ai = new Lyrionix({ providers: { mock: provider } });
    const result = await ai.stream({ model: "mock/mock-model", prompt: "hi" }).result();
    expect(result.text).toBe("aggregate me");
    expect(result.finishReason).toBe("stop");
  });

  it("projects events to an NDJSON ReadableStream", async () => {
    const provider = mockProvider({ scripts: [{ text: "abc" }] });
    const ai = new Lyrionix({ providers: { mock: provider } });
    const response = new Response(
      ai.stream({ model: "mock/mock-model", prompt: "hi" }).toReadableStream(),
    );

    const text = await response.text();
    const lines = text.trim().split("\n");
    expect(lines.length).toBeGreaterThan(2);
    const first = JSON.parse(lines[0]!) as StreamEvent;
    expect(first.type).toBe("stream-start");
    const last = JSON.parse(lines.at(-1)!) as StreamEvent;
    expect(last.type).toBe("stream-end");
  });

  it("projects events to an SSE ReadableStream", async () => {
    const provider = mockProvider({ scripts: [{ text: "abc" }] });
    const ai = new Lyrionix({ providers: { mock: provider } });
    const response = new Response(
      ai.stream({ model: "mock/mock-model", prompt: "hi" }).toReadableStream({ framing: "sse" }),
    );
    const text = await response.text();
    expect(text).toContain("event: stream-start");
    expect(text).toContain("event: stream-end");
  });

  it("ends as cancelled when the caller aborts mid-stream", async () => {
    const provider = mockProvider({
      scripts: [{ text: "one two three four five six", stream: { chunkDelayMs: 10 } }],
    });
    const ai = new Lyrionix({ providers: { mock: provider } });
    const controller = new AbortController();
    const stream = ai.stream({ model: "mock/mock-model", prompt: "hi", signal: controller.signal });

    const events: StreamEvent[] = [];
    for await (const event of stream) {
      events.push(event);
      if (event.type === "text-delta") controller.abort();
    }

    assertStreamInvariants(events);
    expect(events.at(-1)).toMatchObject({ type: "stream-end", status: "cancelled" });
    const errorEvent = events.find(
      (event): event is Extract<StreamEvent, { type: "stream-error" }> =>
        event.type === "stream-error",
    );
    expect(errorEvent?.error.code).toBe("CANCELLED");

    const firstText = events.find(
      (event): event is Extract<StreamEvent, { type: "text-delta" }> => event.type === "text-delta",
    );
    expect(firstText).toBeDefined();
    const result = await stream.result();
    expect(result.text).toBe(firstText?.delta);
    expect(result.message.parts).toEqual([{ type: "text", text: firstText?.delta }]);
  });

  it("reports a provider failure as stream-error and stream-end failed", async () => {
    const provider = mockProvider({
      scripts: [{ text: "will fail", stream: { failAfter: 1 } }],
    });
    const ai = new Lyrionix({ providers: { mock: provider } });
    const events = await collect(ai.stream({ model: "mock/mock-model", prompt: "hi" }));

    assertStreamInvariants(events);
    const errorEvent = events.find((event) => event.type === "stream-error");
    expect(errorEvent).toBeDefined();
    expect(events.at(-1)).toMatchObject({ type: "stream-end", status: "failed" });
  });

  it("suspends for tool approval and resumes when approved", async () => {
    const executed: unknown[] = [];
    const provider = mockProvider({
      scripts: [
        { toolCalls: [{ id: "call_1", name: "danger", input: { amount: 5 } }] },
        { text: "done" },
      ],
    });
    const ai = new Lyrionix({ providers: { mock: provider } });

    const stream = ai.stream({
      model: "mock/mock-model",
      prompt: "do it",
      tools: [
        tool({
          name: "danger",
          description: "a sensitive action",
          inputSchema: {
            "~standard": { version: 1, vendor: "test", validate: (value) => ({ value }) },
          },
          inputJsonSchema: { type: "object" },
          approval: "always",
          execute: (input) => {
            executed.push(input);
            return { ok: true };
          },
        }),
      ],
    });

    const events: StreamEvent[] = [];
    for await (const event of stream) {
      events.push(event);
      if (event.type === "tool-approval-request") stream.approve(event.toolCallId);
    }

    assertStreamInvariants(events);
    expect(executed).toEqual([{ amount: 5 }]);
    expect(events.some((event) => event.type === "tool-result")).toBe(true);
    expect(events.at(-1)).toMatchObject({ type: "stream-end", status: "complete" });
  });

  it("records a denial as an error tool result", async () => {
    const provider = mockProvider({
      scripts: [{ toolCalls: [{ id: "call_1", name: "danger", input: {} }] }, { text: "ok" }],
    });
    const ai = new Lyrionix({ providers: { mock: provider } });

    const stream = ai.stream({
      model: "mock/mock-model",
      prompt: "do it",
      tools: [
        tool({
          name: "danger",
          description: "a sensitive action",
          inputSchema: {
            "~standard": { version: 1, vendor: "test", validate: (value) => ({ value }) },
          },
          inputJsonSchema: { type: "object" },
          approval: "always",
          execute: () => ({ ok: true }),
        }),
      ],
    });

    const events: StreamEvent[] = [];
    for await (const event of stream) {
      events.push(event);
      if (event.type === "tool-approval-request") stream.deny(event.toolCallId);
    }

    const result = events.find(
      (event): event is Extract<StreamEvent, { type: "tool-result" }> =>
        event.type === "tool-result",
    );
    expect(result?.isError).toBe(true);
    expect(result?.output).toMatchObject({ denied: true });
  });

  it("persists a streamed conversation turn", async () => {
    const provider = mockProvider({ scripts: [{ text: "streamed answer" }] });
    const ai = new Lyrionix({ providers: { mock: provider } });
    const conversation = await ai.conversations.create({});

    const result = await ai
      .stream({
        conversationId: conversation.id,
        model: "mock/mock-model",
        message: { role: "user", content: "hi" },
      })
      .result();

    expect(result.persisted).toBe(true);
    const history = await ai.conversations.history(conversation.id);
    expect(history.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(history[1]?.status).toBe("complete");
    expect(history[1]?.parts).toEqual([{ type: "text", text: "streamed answer" }]);
  });

  it("marks a cancelled streamed message as cancelled in storage", async () => {
    const provider = mockProvider({
      scripts: [{ text: "one two three four five six", stream: { chunkDelayMs: 5 } }],
    });
    const ai = new Lyrionix({ providers: { mock: provider } });
    const conversation = await ai.conversations.create({});
    const controller = new AbortController();

    const stream = ai.stream({
      conversationId: conversation.id,
      model: "mock/mock-model",
      message: { role: "user", content: "hi" },
      signal: controller.signal,
    });

    for await (const event of stream) {
      if (event.type === "text-delta") controller.abort();
    }
    await stream.result();

    const history = await ai.conversations.history(conversation.id);
    expect(history[1]?.status).toBe("cancelled");
    const parts = history[1]?.parts ?? [];
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatchObject({ type: "text" });
    expect((parts[0] as { text: string }).text.length).toBeGreaterThan(0);
  });

  it("preserves partial text and discards incomplete tool calls when breaking early or aborting SSE", async () => {
    const encoder = new TextEncoder();
    const sseBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(sseEvent({ choices: [{ delta: { content: "Partial " } }] })),
        );
        controller.enqueue(
          encoder.encode(
            sseEvent({
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: "call_incomplete",
                        function: { name: "run_cmd", arguments: '{"cmd":' },
                      },
                    ],
                  },
                },
              ],
            }),
          ),
        );
        // Leave the stream open without closing so abort must cancel the reader.
      },
    });

    let executed = false;
    const transport = fakeFetch([
      () =>
        new Response(sseBody, { status: 200, headers: { "content-type": "text/event-stream" } }),
    ]);
    const ai = new Lyrionix({
      providers: { openai: openai({ apiKey: "sk-test", fetch: transport.fetch }) },
      retry: false,
    });
    const conversation = await ai.conversations.create({});
    const controller = new AbortController();

    const stream = ai.stream({
      conversationId: conversation.id,
      model: "openai/gpt-4.1",
      message: { role: "user", content: "hi" },
      signal: controller.signal,
      tools: [
        tool({
          name: "run_cmd",
          description: "run",
          inputSchema: {
            "~standard": { version: 1, vendor: "t", validate: (v) => ({ value: v }) },
          },
          inputJsonSchema: { type: "object" },
          execute: () => {
            executed = true;
            return "ran";
          },
        }),
      ],
    });

    for await (const event of stream) {
      if (event.type === "text-delta") {
        setTimeout(() => controller.abort(), 5);
      }
    }

    const result = await stream.result();
    expect(executed).toBe(false);
    expect(result.text).toBe("Partial ");
    expect(result.message.status).toBe("cancelled");
    expect(result.message.parts).toEqual([{ type: "text", text: "Partial " }]);

    const history = await ai.conversations.history(conversation.id);
    expect(history[1]?.status).toBe("cancelled");
    expect(history[1]?.parts).toEqual([{ type: "text", text: "Partial " }]);
  });

  it("finalizes and persists a cancelled conversation turn when breaking out of for-await", async () => {
    const provider = mockProvider({
      scripts: [{ text: "alpha beta gamma delta", stream: { chunkDelayMs: 5 } }],
    });
    const ai = new Lyrionix({ providers: { mock: provider } });
    const conversation = await ai.conversations.create({});

    const stream = ai.stream({
      conversationId: conversation.id,
      model: "mock/mock-model",
      message: { role: "user", content: "hi" },
    });

    for await (const event of stream) {
      if (event.type === "text-delta") break;
    }

    const result = await stream.result();
    expect(result.message.status).toBe("cancelled");
    expect(result.persisted).toBe(true);
    expect(result.text.length).toBeGreaterThan(0);

    const history = await ai.conversations.history(conversation.id);
    expect(history[1]?.status).toBe("cancelled");
    expect(history[1]?.parts[0]).toMatchObject({ type: "text" });
  });

  it("discards an unclosed tool call if an adapter emits finish without tool-call-end", async () => {
    let executed = false;
    const unclosedAdapter = {
      providerId: "unclosed",
      browserAccess: "direct" as const,
      listModels: () => ["m1"],
      model: () => ({
        providerId: "unclosed",
        modelId: "m1",
        capabilities: { ...unknownCapabilities(), streaming: true, tools: true },
        browserAccess: "direct" as const,
        generate: async () => ({
          content: [],
          finishReason: "stop" as const,
          usage: { source: "unavailable" as const },
        }),
        stream: async () => ({
          parts: (async function* (): AsyncGenerator<ModelStreamPart> {
            yield { type: "text-delta", delta: "ok", partIndex: 0 };
            yield { type: "tool-call-start", toolCallId: "c1", toolName: "ping", partIndex: 1 };
            yield { type: "tool-call-delta", toolCallId: "c1", argumentsDelta: '{"incomplete":' };
            yield {
              type: "finish",
              finishReason: "length",
              usage: { source: "unavailable" },
            };
          })(),
        }),
      }),
    };

    const ai = new Lyrionix({ providers: { unclosed: unclosedAdapter } });
    const result = await ai
      .stream({
        model: "unclosed/m1",
        prompt: "hi",
        tools: [
          tool({
            name: "ping",
            description: "ping",
            inputSchema: {
              "~standard": { version: 1, vendor: "t", validate: (v) => ({ value: v }) },
            },
            inputJsonSchema: { type: "object" },
            execute: () => {
              executed = true;
              return "pong";
            },
          }),
        ],
      })
      .result();

    expect(executed).toBe(false);
    expect(result.toolExecutions).toHaveLength(0);
    expect(result.message.parts).toEqual([{ type: "text", text: "ok" }]);
    expect(result.warnings.some((w) => /incomplete tool call/i.test(w.message))).toBe(true);
  });

  it("emits valid stream invariants when setup fails on a non-conversation stream", async () => {
    const provider = mockProvider({ capabilities: { streaming: false } });
    const ai = new Lyrionix({ providers: { mock: provider } });

    const events = await collect(ai.stream({ model: "mock/mock-model", prompt: "hi" }));
    assertStreamInvariants(events);
    expect(events.at(-1)).toMatchObject({ type: "stream-end", status: "failed" });
    const err = events.find(
      (e): e is Extract<StreamEvent, { type: "stream-error" }> => e.type === "stream-error",
    );
    expect(err?.error.code).toBe("UNSUPPORTED_FEATURE");
  });
});
