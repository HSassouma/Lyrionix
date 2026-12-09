/**
 * A typed example with a conversation, a tool call and validated structured output.
 * Run after `npm run build`: node --experimental-strip-types examples/typescript.ts
 */
import { Lyrionix, tool } from "lyrionix";
import { mockProvider } from "lyrionix/testing";
import type { StandardSchemaV1 } from "lyrionix";

interface Forecast {
  city: string;
  summary: string;
  temperatureC: number;
}

const forecastSchema: StandardSchemaV1<unknown, Forecast> = {
  "~standard": {
    version: 1,
    vendor: "example",
    validate: (value) => {
      const record = value as Partial<Forecast>;
      if (typeof record?.city !== "string") return { issues: [{ message: "city is required" }] };
      if (typeof record?.summary !== "string")
        return { issues: [{ message: "summary is required" }] };
      if (typeof record?.temperatureC !== "number")
        return { issues: [{ message: "temperatureC must be a number" }] };
      return { value: record as Forecast };
    },
  },
};

const ai = new Lyrionix({
  providers: {
    mock: mockProvider({
      scripts: [
        { toolCalls: [{ id: "call_1", name: "get_forecast", input: { city: "Lisbon" } }] },
        { text: '{"city":"Lisbon","summary":"Sunny","temperatureC":24}' },
      ],
    }),
  },
});

const conversation = await ai.conversations.create({ title: "Typed example" });

const getUserForecast = tool({
  name: "get_forecast",
  description: "Look up the current forecast for a city",
  inputSchema: {
    "~standard": {
      version: 1,
      vendor: "example",
      validate: (value) => ({ value: value as { city: string } }),
    },
  },
  inputJsonSchema: {
    type: "object",
    properties: { city: { type: "string" } },
    required: ["city"],
  },
  execute: (input) => ({ city: input.city, forecast: "sunny", temperatureC: 24 }),
});

const result = await ai.chat<Forecast>({
  conversationId: conversation.id,
  model: "mock/mock-model",
  message: { role: "user", content: "What is the forecast in Lisbon?" },
  tools: [getUserForecast],
  output: { schema: forecastSchema, jsonSchema: { type: "object" }, name: "forecast" },
});

console.log(result.output);
console.log(`tool calls executed: ${result.toolExecutions.length}`);
console.log(`message status: ${result.message.status}, persisted: ${result.persisted}`);
