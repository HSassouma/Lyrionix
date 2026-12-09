import { describe, expect, it } from "vitest";
import { Lyrionix, tool, LyrionixError } from "../src/index.js";
import { openai } from "../src/openai.js";
import { mockProvider } from "../src/testing.js";
import { fakeFetch, jsonResponse, objectSchema, testSchema } from "./helpers.js";

const weatherTool = (execute: (input: { city: string }) => unknown) =>
  tool({
    name: "get_weather",
    description: "Get the weather for a city",
    inputSchema: testSchema<{ city: string }>((value) => {
      const record = value as { city?: unknown };
      return typeof record?.city === "string" ? undefined : "city must be a string";
    }),
    inputJsonSchema: {
      type: "object",
      properties: { city: { type: "string" } },
      required: ["city"],
    },
    execute: (input) => execute(input as { city: string }),
  });

describe("tool calling", () => {
  it("executes a tool and feeds the result back to the model", async () => {
    const provider = mockProvider({
      scripts: [
        { toolCalls: [{ id: "call_1", name: "get_weather", input: { city: "Paris" } }] },
        { text: "It is sunny in Paris." },
      ],
    });
    const ai = new Lyrionix({ providers: { mock: provider } });

    const result = await ai.generate({
      model: "mock/mock-model",
      prompt: "weather?",
      tools: [weatherTool(() => ({ tempC: 21 }))],
    });

    expect(result.text).toBe("It is sunny in Paris.");
    expect(result.toolExecutions).toHaveLength(1);
    expect(result.toolExecutions[0]).toMatchObject({
      toolName: "get_weather",
      input: { city: "Paris" },
      output: { tempC: 21 },
      isError: false,
    });
    expect(result.steps).toHaveLength(2);

    const secondRequest = provider.calls[1];
    const toolMessage = secondRequest?.messages.find((message) => message.role === "tool");
    expect(toolMessage?.parts[0]).toMatchObject({
      type: "tool-result",
      toolCallId: "call_1",
      output: { tempC: 21 },
    });
  });

  it("rejects invalid tool input before execution", async () => {
    let executed = false;
    const provider = mockProvider({
      scripts: [
        { toolCalls: [{ id: "call_1", name: "get_weather", input: { city: 42 } }] },
        { text: "recovered" },
      ],
    });
    const ai = new Lyrionix({ providers: { mock: provider } });

    const result = await ai.generate({
      model: "mock/mock-model",
      prompt: "weather?",
      tools: [
        weatherTool(() => {
          executed = true;
          return {};
        }),
      ],
    });

    expect(executed).toBe(false);
    expect(result.toolExecutions[0]).toMatchObject({ isError: true, reason: "validation" });
    expect(result.text).toBe("recovered");
  });

  it("requires an approval handler for approval:'always' before any request", async () => {
    const provider = mockProvider({ scripts: [{ text: "never" }] });
    const ai = new Lyrionix({ providers: { mock: provider } });

    await expect(
      ai.generate({
        model: "mock/mock-model",
        prompt: "do it",
        tools: [
          tool({
            name: "danger",
            description: "sensitive",
            inputSchema: objectSchema([]),
            inputJsonSchema: { type: "object" },
            approval: "always",
            execute: () => "ok",
          }),
        ],
      }),
    ).rejects.toMatchObject({ code: "TOOL_APPROVAL_REQUIRED" });
    expect(provider.calls).toHaveLength(0);
  });

  it("honours an approval callback", async () => {
    const provider = mockProvider({
      scripts: [{ toolCalls: [{ id: "call_1", name: "danger", input: {} }] }, { text: "done" }],
    });
    const ai = new Lyrionix({ providers: { mock: provider } });
    const seen: string[] = [];

    const result = await ai.generate({
      model: "mock/mock-model",
      prompt: "do it",
      tools: [
        tool({
          name: "danger",
          description: "sensitive",
          inputSchema: objectSchema([]),
          inputJsonSchema: { type: "object" },
          approval: "always",
          execute: () => "executed",
        }),
      ],
      onToolApproval: (request) => {
        seen.push(request.toolName);
        return true;
      },
    });

    expect(seen).toEqual(["danger"]);
    expect(result.toolExecutions[0]?.isError).toBe(false);
  });

  it("records a denial without executing", async () => {
    let executed = false;
    const provider = mockProvider({
      scripts: [{ toolCalls: [{ id: "call_1", name: "danger", input: {} }] }, { text: "ok" }],
    });
    const ai = new Lyrionix({ providers: { mock: provider } });

    const result = await ai.generate({
      model: "mock/mock-model",
      prompt: "do it",
      tools: [
        tool({
          name: "danger",
          description: "sensitive",
          inputSchema: objectSchema([]),
          inputJsonSchema: { type: "object" },
          approval: "always",
          execute: () => {
            executed = true;
            return "executed";
          },
        }),
      ],
      onToolApproval: () => false,
    });

    expect(executed).toBe(false);
    expect(result.toolExecutions[0]).toMatchObject({ isError: true, reason: "denied" });
  });

  it("enforces a per-tool timeout", async () => {
    const provider = mockProvider({
      scripts: [
        { toolCalls: [{ id: "call_1", name: "slow", input: {} }] },
        { text: "after timeout" },
      ],
    });
    const ai = new Lyrionix({ providers: { mock: provider } });

    const result = await ai.generate({
      model: "mock/mock-model",
      prompt: "go",
      tools: [
        tool({
          name: "slow",
          description: "never finishes",
          inputSchema: objectSchema([]),
          inputJsonSchema: { type: "object" },
          timeoutMs: 20,
          execute: () => new Promise((resolve) => setTimeout(() => resolve("late"), 200)),
        }),
      ],
    });

    expect(result.toolExecutions[0]).toMatchObject({ isError: true, reason: "timeout" });
  });

  it("turns a thrown tool error into an error result", async () => {
    const provider = mockProvider({
      scripts: [{ toolCalls: [{ id: "call_1", name: "boom", input: {} }] }, { text: "handled" }],
    });
    const ai = new Lyrionix({ providers: { mock: provider } });

    const result = await ai.generate({
      model: "mock/mock-model",
      prompt: "go",
      tools: [
        tool({
          name: "boom",
          description: "throws",
          inputSchema: objectSchema([]),
          inputJsonSchema: { type: "object" },
          execute: () => {
            throw new Error("kaboom");
          },
        }),
      ],
    });

    expect(result.toolExecutions[0]).toMatchObject({ isError: true, reason: "execution" });
    expect(result.text).toBe("handled");
  });

  it("executes multiple tool calls from one response", async () => {
    const provider = mockProvider({
      scripts: [
        {
          toolCalls: [
            { id: "call_1", name: "get_weather", input: { city: "Paris" } },
            { id: "call_2", name: "get_weather", input: { city: "Rome" } },
          ],
        },
        { text: "both done" },
      ],
    });
    const ai = new Lyrionix({ providers: { mock: provider } });
    const cities: string[] = [];

    const result = await ai.generate({
      model: "mock/mock-model",
      prompt: "weather in two cities",
      tools: [
        weatherTool((input) => {
          cities.push(input.city);
          return { city: input.city };
        }),
      ],
    });

    expect(cities.sort()).toEqual(["Paris", "Rome"]);
    expect(result.toolExecutions).toHaveLength(2);
  });

  it("stops at maxSteps with a step-limit finish reason", async () => {
    const provider = mockProvider({
      scripts: [{ toolCalls: [{ id: "call_1", name: "loop", input: {} }] }],
    });
    const ai = new Lyrionix({ providers: { mock: provider } });

    const result = await ai.generate({
      model: "mock/mock-model",
      prompt: "loop forever",
      maxSteps: 2,
      tools: [
        tool({
          name: "loop",
          description: "always called",
          inputSchema: objectSchema([]),
          inputJsonSchema: { type: "object" },
          execute: () => "again",
        }),
      ],
    });

    expect(result.finishReason).toBe("step-limit");
    expect(result.warnings.some((warning) => /maximum of 2 steps/.test(warning.message))).toBe(
      true,
    );
  });

  it("reuses a recorded result for a duplicate toolCallId", async () => {
    let executions = 0;
    const provider = mockProvider({
      scripts: [
        { toolCalls: [{ id: "call_dup", name: "count", input: {} }] },
        { toolCalls: [{ id: "call_dup", name: "count", input: {} }] },
        { text: "done" },
      ],
    });
    const ai = new Lyrionix({ providers: { mock: provider } });

    const result = await ai.generate({
      model: "mock/mock-model",
      prompt: "go",
      tools: [
        tool({
          name: "count",
          description: "counts executions",
          inputSchema: objectSchema([]),
          inputJsonSchema: { type: "object" },
          execute: () => {
            executions += 1;
            return executions;
          },
        }),
      ],
    });

    expect(executions).toBe(1);
    expect(result.toolExecutions.some((record) => record.reason === "duplicate")).toBe(true);
  });

  it("truncates oversized tool output", async () => {
    const provider = mockProvider({
      scripts: [{ toolCalls: [{ id: "call_1", name: "big", input: {} }] }, { text: "ok" }],
    });
    const ai = new Lyrionix({ providers: { mock: provider } });

    const result = await ai.generate({
      model: "mock/mock-model",
      prompt: "go",
      tools: [
        tool({
          name: "big",
          description: "returns a lot",
          inputSchema: objectSchema([]),
          inputJsonSchema: { type: "object" },
          maxOutputChars: 10,
          execute: () => "x".repeat(100),
        }),
      ],
    });

    expect(result.toolExecutions[0]?.output).toMatchObject({ truncated: true });
  });

  it("fails fast when a tool has no JSON Schema for the wire", async () => {
    const provider = mockProvider({ scripts: [{ text: "never" }] });
    const ai = new Lyrionix({ providers: { mock: provider } });

    await expect(
      ai.generate({
        model: "mock/mock-model",
        prompt: "go",
        tools: [
          tool({
            name: "no_schema",
            description: "no wire schema",
            inputSchema: objectSchema([]),
            execute: () => "ok",
          }),
        ],
      }),
    ).rejects.toMatchObject({ code: "INVALID_REQUEST_SCHEMA" });
    expect(provider.calls).toHaveLength(0);
  });

  it("rejects an invalid tool name at definition time", () => {
    expect(() =>
      tool({
        name: "bad name!",
        description: "x",
        inputSchema: objectSchema([]),
        execute: () => "ok",
      }),
    ).toThrow(/Invalid tool name/);
  });

  it("reports an unknown tool called by the model", async () => {
    const provider = mockProvider({
      scripts: [{ toolCalls: [{ id: "call_1", name: "ghost", input: {} }] }, { text: "ok" }],
    });
    const ai = new Lyrionix({ providers: { mock: provider } });

    const result = await ai.generate({
      model: "mock/mock-model",
      prompt: "go",
      tools: [weatherTool(() => ({}))],
    });

    expect(result.toolExecutions[0]).toMatchObject({ toolName: "ghost", isError: true });
    expect(result.toolExecutions[0]?.error).toBeInstanceOf(LyrionixError);
  });

  it("rejects malformed JSON tool arguments even when the tool schema accepts any object", async () => {
    let executed = false;
    const transport = fakeFetch([
      jsonResponse({
        id: "chatcmpl_bad_args",
        model: "gpt-4.1",
        choices: [
          {
            index: 0,
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: "call_bad",
                  type: "function",
                  function: { name: "permissive", arguments: '{"broken":' },
                },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
      }),
      jsonResponse({
        id: "chatcmpl_done",
        model: "gpt-4.1",
        choices: [
          { index: 0, message: { role: "assistant", content: "recovered" }, finish_reason: "stop" },
        ],
      }),
    ]);
    const ai = new Lyrionix({
      providers: { openai: openai({ apiKey: "sk-test", fetch: transport.fetch }) },
      retry: false,
    });

    const result = await ai.generate({
      model: "openai/gpt-4.1",
      prompt: "run",
      tools: [
        tool({
          name: "permissive",
          description: "accepts any object",
          inputSchema: objectSchema([]),
          inputJsonSchema: { type: "object" },
          execute: () => {
            executed = true;
            return "ran";
          },
        }),
      ],
    });

    expect(executed).toBe(false);
    expect(result.toolExecutions[0]).toMatchObject({
      toolCallId: "call_bad",
      isError: true,
      reason: "validation",
    });
    expect(result.text).toBe("recovered");
  });
});
