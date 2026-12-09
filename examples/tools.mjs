/**
 * Tool calling with validation, approval and a bounded loop.
 * Run after `npm run build`: node examples/tools.mjs
 */
import { Lyrionix, tool } from "lyrionix";
import { mockProvider } from "lyrionix/testing";

const ai = new Lyrionix({
  providers: {
    mock: mockProvider({
      scripts: [
        {
          toolCalls: [
            { id: "call_1", name: "convert_currency", input: { amount: 100, to: "EUR" } },
          ],
        },
        { text: "100 USD is about 92 EUR." },
      ],
    }),
  },
});

const convertCurrency = tool({
  name: "convert_currency",
  description: "Convert an amount between currencies",
  inputSchema: {
    "~standard": {
      version: 1,
      vendor: "example",
      validate: (value) => {
        const input = value;
        if (typeof input?.amount !== "number" || typeof input?.to !== "string") {
          return { issues: [{ message: "amount (number) and to (string) are required" }] };
        }
        return { value: input };
      },
    },
  },
  inputJsonSchema: {
    type: "object",
    properties: { amount: { type: "number" }, to: { type: "string" } },
    required: ["amount", "to"],
  },
  approval: "always",
  execute: (input) => {
    const rate = input.to === "EUR" ? 0.92 : 1;
    return { converted: Math.round(input.amount * rate), currency: input.to };
  },
});

const result = await ai.generate({
  model: "mock/mock-model",
  prompt: "Convert 100 USD to EUR.",
  tools: [convertCurrency],
  onToolApproval: (request) => {
    console.log(`approval requested for ${request.toolName}:`, request.input);
    return true;
  },
});

console.log(result.text);
console.log(
  "tool executions:",
  result.toolExecutions.map((r) => ({ name: r.toolName, isError: r.isError })),
);
