import { describe, expect, it } from "vitest";
import { Lyrionix } from "../../src/index.js";
import { google } from "../../src/google.js";
import { fakeFetch, jsonResponse, sseEvent, sseResponse } from "../helpers.js";

const textBody = {
  candidates: [{ content: { role: "model", parts: [{ text: "Hello!" }] }, finishReason: "STOP" }],
  usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 3, totalTokenCount: 13 },
  modelVersion: "gemini-2.5-flash",
  responseId: "resp_1",
};

function client(responses: Parameters<typeof fakeFetch>[0]) {
  const transport = fakeFetch(responses);
  const ai = new Lyrionix({
    providers: { google: google({ apiKey: "AIza-test", fetch: transport.fetch }) },
    retry: false,
  });
  return { ai, transport };
}

describe("Google Gemini adapter", () => {
  it("posts to generateContent with the API key header and mapped contents", async () => {
    const { ai, transport } = client([jsonResponse(textBody)]);
    await ai.generate({
      model: "google/gemini-2.5-flash",
      system: "Be terse.",
      messages: [
        { role: "user", content: "hi" },
        { role: "assistant", content: "hello" },
        { role: "user", content: "again" },
      ],
      params: { temperature: 0.4, maxOutputTokens: 64, topP: 0.8, topK: 20, stop: ["END"] },
    });

    const call = transport.calls[0]!;
    expect(call.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
    );
    expect((call.init.headers as Record<string, string>)["x-goog-api-key"]).toBe("AIza-test");
    expect(call.body).toMatchObject({
      systemInstruction: { parts: [{ text: "Be terse." }] },
      contents: [
        { role: "user", parts: [{ text: "hi" }] },
        { role: "model", parts: [{ text: "hello" }] },
        { role: "user", parts: [{ text: "again" }] },
      ],
      generationConfig: {
        temperature: 0.4,
        maxOutputTokens: 64,
        topP: 0.8,
        topK: 20,
        stopSequences: ["END"],
      },
    });
  });

  it("applies per-request headers, overriding provider-level headers", async () => {
    const transport = fakeFetch([jsonResponse(textBody)]);
    const ai = new Lyrionix({
      providers: {
        google: google({
          apiKey: "AIza-test",
          headers: { "x-trace-id": "provider" },
          fetch: transport.fetch,
        }),
      },
      retry: false,
    });

    await ai.generate({
      model: "google/gemini-2.5-flash",
      prompt: "hi",
      headers: { "x-trace-id": "request" },
    });

    expect((transport.calls[0]?.init.headers as Record<string, string>)["x-trace-id"]).toBe(
      "request",
    );
  });

  it("parses text, usage and finish reason", async () => {
    const { ai } = client([jsonResponse(textBody)]);
    const result = await ai.generate({ model: "google/gemini-2.5-flash", prompt: "hi" });

    expect(result.text).toBe("Hello!");
    expect(result.finishReason).toBe("stop");
    expect(result.usage).toEqual({
      source: "provider",
      inputTokens: 10,
      outputTokens: 3,
      totalTokens: 13,
    });
    expect(result.providerMetadata).toMatchObject({ google: { id: "resp_1" } });
  });

  it("maps function declarations and functionCall parts", async () => {
    const toolBody = {
      candidates: [
        {
          content: {
            role: "model",
            parts: [{ functionCall: { name: "get_weather", args: { city: "Paris" } } }],
          },
          finishReason: "STOP",
        },
      ],
      usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 5, totalTokenCount: 10 },
    };
    const { ai, transport } = client([jsonResponse(toolBody), jsonResponse(textBody)]);

    const result = await ai.generate({
      model: "google/gemini-2.5-flash",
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
      toolChoice: "auto",
    });

    expect(transport.calls[0]?.body).toMatchObject({
      tools: [
        {
          functionDeclarations: [
            {
              name: "get_weather",
              description: "Get weather",
              parameters: { type: "object", properties: { city: { type: "string" } } },
            },
          ],
        },
      ],
    });
    expect(result.steps[0]?.content[0]).toMatchObject({
      type: "tool-call",
      toolName: "get_weather",
      input: { city: "Paris" },
    });

    const secondBody = transport.calls[1]?.body as {
      contents: Array<{ role: string; parts: Array<Record<string, unknown>> }>;
    };
    const toolResponse = secondBody.contents
      .flatMap((content) => content.parts)
      .find((part) => "functionResponse" in part);
    expect(toolResponse).toMatchObject({ functionResponse: { name: "get_weather" } });
  });

  it("sends responseSchema for native structured output", async () => {
    const { ai, transport } = client([
      jsonResponse({
        ...textBody,
        candidates: [
          { content: { role: "model", parts: [{ text: '{"a":"b"}' }] }, finishReason: "STOP" },
        ],
      }),
    ]);
    const result = await ai.generate({
      model: "google/gemini-2.5-flash",
      prompt: "hi",
      output: {
        schema: { "~standard": { version: 1, vendor: "t", validate: (v) => ({ value: v }) } },
        jsonSchema: { type: "object", properties: { a: { type: "string" } } },
      },
    });

    expect(transport.calls[0]?.body).toMatchObject({
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: { type: "object", properties: { a: { type: "string" } } },
      },
    });
    expect(result.providerEnforcedOutput).toBe(true);
  });

  it("maps a safety block to CONTENT_FILTERED", async () => {
    const { ai } = client([
      jsonResponse({ promptFeedback: { blockReason: "SAFETY" } }, { status: 400 }),
    ]);
    await expect(
      ai.generate({ model: "google/gemini-2.5-flash", prompt: "hi" }),
    ).rejects.toMatchObject({
      code: "CONTENT_FILTERED",
    });
  });

  it("streams text deltas from SSE chunks", async () => {
    const { ai } = client([
      sseResponse([
        sseEvent({ candidates: [{ content: { role: "model", parts: [{ text: "Hel" }] } }] }),
        sseEvent({ candidates: [{ content: { role: "model", parts: [{ text: "lo" }] } }] }),
        sseEvent({
          candidates: [{ content: { role: "model", parts: [] }, finishReason: "STOP" }],
          usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 2, totalTokenCount: 4 },
        }),
      ]),
    ]);

    const events = [];
    for await (const event of ai.stream({ model: "google/gemini-2.5-flash", prompt: "hi" }))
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

  it("streams function calls as complete tool-call events", async () => {
    const { ai } = client([
      sseResponse([
        sseEvent({
          candidates: [
            {
              content: {
                role: "model",
                parts: [{ functionCall: { name: "get_weather", args: { city: "Rome" } } }],
              },
              finishReason: "STOP",
            },
          ],
        }),
      ]),
    ]);

    const events = [];
    for await (const event of ai.stream({ model: "google/gemini-2.5-flash", prompt: "hi" }))
      events.push(event);

    const end = events.find((event) => event.type === "tool-call-end");
    expect(end).toMatchObject({ input: { city: "Rome" } });
  });
});
