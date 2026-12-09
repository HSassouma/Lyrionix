import { describe, expect, it } from "vitest";
import { Lyrionix, UnsupportedFeatureError } from "../src/index.js";
import { unknownCapabilities } from "../src/model/types.js";
import { mockProvider } from "../src/testing.js";
import { testSchema } from "./helpers.js";

const personSchema = testSchema<{ name: string; age: number }>(
  (value) => {
    const record = value as { name?: unknown; age?: unknown };
    if (typeof record?.name !== "string") return "name must be a string";
    if (typeof record?.age !== "number") return "age must be a number";
    return undefined;
  },
  {
    type: "object",
    properties: { name: { type: "string" }, age: { type: "number" } },
    required: ["name", "age"],
    additionalProperties: false,
  },
);

describe("structured output", () => {
  it("returns validated, typed output", async () => {
    const provider = mockProvider({ scripts: [{ text: '{"name":"Ada","age":36}' }] });
    const ai = new Lyrionix({ providers: { mock: provider } });

    const result = await ai.generate({
      model: "mock/mock-model",
      prompt: "who?",
      output: { schema: personSchema, jsonSchema: personSchema.jsonSchema, name: "person" },
    });

    expect(result.output).toEqual({ name: "Ada", age: 36 });
    expect(result.providerEnforcedOutput).toBe(true);
  });

  it("sends the JSON Schema to the provider", async () => {
    const provider = mockProvider({ scripts: [{ text: '{"name":"Ada","age":36}' }] });
    const ai = new Lyrionix({ providers: { mock: provider } });
    await ai.generate({
      model: "mock/mock-model",
      prompt: "who?",
      output: { schema: personSchema, jsonSchema: personSchema.jsonSchema },
    });
    expect(provider.calls[0]?.output).toMatchObject({
      mode: "native",
      jsonSchema: personSchema.jsonSchema,
    });
  });

  it("rejects invalid JSON without pretending it was validated", async () => {
    const provider = mockProvider({ scripts: [{ text: "not json at all" }] });
    const ai = new Lyrionix({ providers: { mock: provider } });

    await expect(
      ai.generate({
        model: "mock/mock-model",
        prompt: "who?",
        output: { schema: personSchema, jsonSchema: personSchema.jsonSchema },
      }),
    ).rejects.toMatchObject({ code: "STRUCTURED_OUTPUT_INVALID" });
  });

  it("reports failing fields on a schema mismatch", async () => {
    const provider = mockProvider({ scripts: [{ text: '{"name":"Ada"}' }] });
    const ai = new Lyrionix({ providers: { mock: provider } });

    try {
      await ai.generate({
        model: "mock/mock-model",
        prompt: "who?",
        output: { schema: personSchema, jsonSchema: personSchema.jsonSchema },
      });
      throw new Error("expected a validation failure");
    } catch (error) {
      const details = (error as { details?: { issues?: Array<{ path: string; message: string }> } })
        .details;
      expect(details?.issues?.[0]).toMatchObject({ message: "age must be a number" });
    }
  });

  it("fails fast when no wire JSON Schema is available", async () => {
    const provider = mockProvider({ scripts: [{ text: "{}" }] });
    const ai = new Lyrionix({ providers: { mock: provider } });

    await expect(
      ai.generate({ model: "mock/mock-model", prompt: "who?", output: { schema: personSchema } }),
    ).rejects.toMatchObject({ code: "INVALID_REQUEST_SCHEMA" });
    expect(provider.calls).toHaveLength(0);
  });

  it("labels prompt-shaped output as not provider-enforced", async () => {
    const provider = mockProvider({
      scripts: [{ text: '{"name":"Ada","age":36}' }],
      capabilities: { structuredOutput: "prompt" },
    });
    const ai = new Lyrionix({ providers: { mock: provider } });

    const result = await ai.generate({
      model: "mock/mock-model",
      prompt: "who?",
      output: { schema: personSchema, jsonSchema: personSchema.jsonSchema },
    });

    expect(result.providerEnforcedOutput).toBe(false);
    expect(result.warnings.some((warning) => warning.code === "STRUCTURED_OUTPUT_EMULATED")).toBe(
      true,
    );
  });

  it("tolerates a fenced JSON block", async () => {
    const provider = mockProvider({ scripts: [{ text: '```json\n{"name":"Ada","age":36}\n```' }] });
    const ai = new Lyrionix({ providers: { mock: provider } });
    const result = await ai.generate({
      model: "mock/mock-model",
      prompt: "who?",
      output: { schema: personSchema, jsonSchema: personSchema.jsonSchema },
    });
    expect(result.output).toEqual({ name: "Ada", age: 36 });
  });

  it("reports providerEnforcedOutput: false when mode:'prompt' is forced on a native model", async () => {
    const provider = mockProvider({
      scripts: [{ text: '{"name":"Ada","age":36}' }],
      capabilities: { structuredOutput: "native" },
    });
    const ai = new Lyrionix({ providers: { mock: provider } });
    const result = await ai.generate({
      model: "mock/mock-model",
      prompt: "who?",
      output: { schema: personSchema, jsonSchema: personSchema.jsonSchema, mode: "prompt" },
    });
    expect(result.providerEnforcedOutput).toBe(false);
    expect(result.warnings.some((w) => w.code === "STRUCTURED_OUTPUT_EMULATED")).toBe(true);
  });

  it("rejects mode:'provider' on a model that only supports prompt-shaped output", async () => {
    const provider = mockProvider({
      scripts: [{ text: '{"name":"Ada","age":36}' }],
      capabilities: { structuredOutput: "prompt" },
    });
    const ai = new Lyrionix({ providers: { mock: provider } });
    await expect(
      ai.generate({
        model: "mock/mock-model",
        prompt: "who?",
        output: { schema: personSchema, jsonSchema: personSchema.jsonSchema, mode: "provider" },
      }),
    ).rejects.toThrow(UnsupportedFeatureError);
    expect(provider.calls).toHaveLength(0);
  });

  it("reports providerEnforcedOutput: false and one warning when structuredOutput is unknown", async () => {
    const provider = mockProvider({
      scripts: [{ text: '{"name":"Ada","age":36}' }],
      capabilities: { ...unknownCapabilities(), structuredOutput: "unknown" },
    });
    const ai = new Lyrionix({ providers: { mock: provider } });
    const result = await ai.generate({
      model: "mock/mock-model",
      prompt: "who?",
      output: { schema: personSchema, jsonSchema: personSchema.jsonSchema },
    });
    expect(result.providerEnforcedOutput).toBe(false);
    expect(result.warnings.filter((w) => w.code === "STRUCTURED_OUTPUT_EMULATED")).toHaveLength(1);
  });

  it("resolves wire schema from Standard JSON Schema extension (~standard.jsonSchema)", async () => {
    const provider = mockProvider({ scripts: [{ text: '{"name":"Ada","age":36}' }] });
    const ai = new Lyrionix({ providers: { mock: provider } });
    const standardJsonSchema = {
      "~standard": {
        ...personSchema["~standard"],
        jsonSchema: personSchema.jsonSchema,
      },
    };
    const result = await ai.generate({
      model: "mock/mock-model",
      prompt: "who?",
      output: { schema: standardJsonSchema },
    });
    expect(result.output).toEqual({ name: "Ada", age: 36 });
    expect(provider.calls[0]?.output?.jsonSchema).toEqual(personSchema.jsonSchema);
  });
});
