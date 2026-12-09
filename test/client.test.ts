import { describe, expect, it } from "vitest";
import { Lyrionix, InvalidRequestError, UnsupportedFeatureError } from "../src/index.js";
import { mockProvider } from "../src/testing.js";
import { unknownCapabilities } from "../src/model/types.js";

describe("Lyrionix client", () => {
  it("requires at least one provider", () => {
    expect(() => new Lyrionix({ providers: {} })).toThrow(InvalidRequestError);
  });

  it("rejects a provider that is not an adapter", () => {
    expect(() => new Lyrionix({ providers: { openai: {} as never } })).toThrow(
      /not a Lyrionix provider adapter/,
    );
  });

  it("generates text through a provider adapter", async () => {
    const provider = mockProvider({ scripts: [{ text: "Hello!" }] });
    const ai = new Lyrionix({ providers: { mock: provider } });

    const result = await ai.generate({ model: "mock/mock-model", prompt: "hi" });

    expect(result.text).toBe("Hello!");
    expect(result.provider).toBe("mock");
    expect(result.model).toBe("mock-model");
    expect(result.finishReason).toBe("stop");
    expect(result.message.role).toBe("assistant");
    expect(result.message.parts).toEqual([{ type: "text", text: "Hello!" }]);
    expect(provider.calls).toHaveLength(1);
  });

  it("accepts the object form of a model reference", async () => {
    const provider = mockProvider({ scripts: [{ text: "ok" }] });
    const ai = new Lyrionix({ providers: { mock: provider } });
    const result = await ai.generate({
      model: { provider: "mock", model: "mock-model" },
      messages: [{ role: "user", content: "hi" }],
    });
    expect(result.text).toBe("ok");
  });

  it("uses defaultModel when the request omits one", async () => {
    const provider = mockProvider({ scripts: [{ text: "default" }] });
    const ai = new Lyrionix({ providers: { mock: provider }, defaultModel: "mock/mock-model" });
    const result = await ai.generate({ prompt: "hi" });
    expect(result.text).toBe("default");
  });

  it("reports an unknown provider with the configured list", async () => {
    const ai = new Lyrionix({ providers: { mock: mockProvider() } });
    await expect(ai.generate({ model: "openai/gpt-4.1", prompt: "hi" })).rejects.toThrow(
      /Provider "openai" is not configured. Configured providers: mock/,
    );
  });

  it("rejects a model reference without a provider prefix", async () => {
    const ai = new Lyrionix({ providers: { mock: mockProvider() } });
    await expect(ai.generate({ model: "gpt-4.1", prompt: "hi" })).rejects.toThrow(
      /Invalid model reference/,
    );
  });

  it("rejects both messages and prompt", async () => {
    const ai = new Lyrionix({ providers: { mock: mockProvider() } });
    await expect(
      ai.generate({
        model: "mock/mock-model",
        prompt: "hi",
        messages: [{ role: "user", content: "hi" }],
      }),
    ).rejects.toThrow(/either `messages` or `prompt`/);
  });

  it("hoists system instructions", async () => {
    const provider = mockProvider({ scripts: [{ text: "ok" }] });
    const ai = new Lyrionix({ providers: { mock: provider } });
    await ai.generate({ model: "mock/mock-model", prompt: "hi", system: "Be terse." });
    expect(provider.calls[0]?.instructions).toEqual(["Be terse."]);
  });

  it("blocks a capability declared unsupported before any request", async () => {
    const provider = mockProvider({
      scripts: [{ text: "never" }],
      capabilities: { tools: false },
    });
    const ai = new Lyrionix({ providers: { mock: provider } });
    await expect(
      ai.generate({
        model: "mock/mock-model",
        prompt: "hi",
        tools: [
          {
            name: "noop",
            description: "does nothing",
            inputSchema: {
              "~standard": { version: 1, vendor: "test", validate: (v) => ({ value: v }) },
            },
            inputJsonSchema: { type: "object" },
            execute: () => "ok",
          },
        ],
      }),
    ).rejects.toThrow(UnsupportedFeatureError);
    expect(provider.calls).toHaveLength(0);
  });

  it("proceeds with a warning when a capability is unknown", async () => {
    const provider = mockProvider({
      scripts: [{ text: "ok" }],
      capabilities: { tools: "unknown" },
    });
    const warnings: string[] = [];
    const ai = new Lyrionix({
      providers: { mock: provider },
      logger: { warn: (entry) => warnings.push(entry.message) },
    });
    const result = await ai.generate({
      model: "mock/mock-model",
      prompt: "hi",
      tools: [
        {
          name: "noop",
          description: "does nothing",
          inputSchema: {
            "~standard": { version: 1, vendor: "test", validate: (v) => ({ value: v }) },
          },
          inputJsonSchema: { type: "object" },
          execute: () => "ok",
        },
      ],
    });
    expect(result.text).toBe("ok");
    expect(warnings.join(" ")).toMatch(/unverified/);
  });

  it("exposes and overrides capability data", () => {
    const ai = new Lyrionix({ providers: { mock: mockProvider() } });
    const builtin = ai.capabilities("mock/mock-model");
    expect(builtin.provenance.source).toBe("builtin");

    ai.registerCapabilities("mock/other-model", { ...unknownCapabilities(), tools: false });
    const custom = ai.capabilities("mock/other-model");
    expect(custom.provenance.source).toBe("custom");
    expect(custom.capabilities.tools).toBe(false);
  });

  it("lists curated models per provider", () => {
    const ai = new Lyrionix({ providers: { mock: mockProvider({ models: ["a", "b"] }) } });
    expect(ai.models()).toEqual([{ provider: "mock", models: ["a", "b"] }]);
  });
});
