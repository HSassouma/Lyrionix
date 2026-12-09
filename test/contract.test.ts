import { describe, expect, it } from "vitest";
import { openai } from "../src/openai.js";
import { anthropic } from "../src/anthropic.js";
import { google } from "../src/google.js";
import { mockProvider, providerContractChecks } from "../src/testing.js";
import { fakeFetch, jsonResponse, sseEvent, sseResponse } from "./helpers.js";

const openaiText = {
  id: "chatcmpl_1",
  model: "gpt-4.1",
  choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
};

const anthropicText = {
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: "claude-sonnet-4-5",
  content: [{ type: "text", text: "ok" }],
  stop_reason: "end_turn",
  usage: { input_tokens: 1, output_tokens: 1 },
};

const googleText = {
  candidates: [{ content: { role: "model", parts: [{ text: "ok" }] }, finishReason: "STOP" }],
  usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
};

async function runChecks(checks: ReturnType<typeof providerContractChecks>): Promise<void> {
  for (const check of checks) {
    try {
      await check.run();
    } catch (error) {
      throw new Error(`${check.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

describe("provider contract suite", () => {
  it("passes for the mock provider", async () => {
    const provider = mockProvider({ scripts: [{ text: "ok" }] });
    const transport = fakeFetch([jsonResponse({})]);
    await runChecks(providerContractChecks(provider, "mock-model", { fetch: transport.fetch }));
  });

  it("passes for the OpenAI adapter", async () => {
    const transport = fakeFetch([
      jsonResponse(openaiText),
      sseResponse([
        sseEvent({ choices: [{ delta: { content: "ok" } }] }),
        sseEvent({ choices: [{ delta: {}, finish_reason: "stop" }] }),
        "data: [DONE]\n\n",
      ]),
    ]);
    const provider = openai({ apiKey: "test", fetch: transport.fetch });
    await runChecks(providerContractChecks(provider, "gpt-4.1", { fetch: transport.fetch }));
  });

  it("passes for the Anthropic adapter", async () => {
    const transport = fakeFetch([
      jsonResponse(anthropicText),
      sseResponse([
        sseEvent({ type: "message_start", message: { id: "msg_1", usage: { input_tokens: 1 } } }),
        sseEvent({
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: "ok" },
        }),
        sseEvent({
          type: "message_delta",
          delta: { stop_reason: "end_turn" },
          usage: { output_tokens: 1 },
        }),
      ]),
    ]);
    const provider = anthropic({ apiKey: "test", fetch: transport.fetch });
    await runChecks(
      providerContractChecks(provider, "claude-sonnet-4-5", { fetch: transport.fetch }),
    );
  });

  it("passes for the Google adapter", async () => {
    const transport = fakeFetch([
      jsonResponse(googleText),
      sseResponse([
        sseEvent({ candidates: [{ content: { role: "model", parts: [{ text: "ok" }] } }] }),
        sseEvent({ candidates: [{ content: { role: "model", parts: [] }, finishReason: "STOP" }] }),
      ]),
    ]);
    const provider = google({ apiKey: "test", fetch: transport.fetch });
    await runChecks(
      providerContractChecks(provider, "gemini-2.5-flash", { fetch: transport.fetch }),
    );
  });

  it("fails a check when an adapter violates the contract", async () => {
    const broken = {
      providerId: "broken",
      browserAccess: "direct" as const,
      listModels: () => ["x"],
      model: () => ({
        providerId: "broken",
        modelId: "x",
        capabilities: mockProvider().model("x").capabilities,
        browserAccess: "direct" as const,
        generate: async () => ({
          content: [],
          finishReason: "stop" as const,
          usage: { source: "unavailable" as const },
        }),
        stream: async () => ({
          parts: (async function* () {
            yield { type: "text-delta" as const, delta: "x", partIndex: 0 };
          })(),
        }),
      }),
    };
    const transport = fakeFetch([jsonResponse({})]);
    await expect(
      runChecks(providerContractChecks(broken, "x", { fetch: transport.fetch })),
    ).rejects.toThrow(/did not emit a finish part/);
  });
});
