/**
 * Structured output validated against a Standard Schema.
 * Run after `npm run build`: node examples/structured-output.mjs
 */
import { Lyrionix } from "lyrionix";
import { mockProvider } from "lyrionix/testing";

const ticketSchema = {
  "~standard": {
    version: 1,
    vendor: "example",
    validate: (value) => {
      const ticket = value;
      if (typeof ticket?.title !== "string") return { issues: [{ message: "title is required" }] };
      if (!["bug", "feature", "question"].includes(ticket?.kind)) {
        return { issues: [{ message: "kind must be bug, feature or question" }] };
      }
      return { value: ticket };
    },
  },
};

const ai = new Lyrionix({
  providers: {
    mock: mockProvider({
      scripts: [{ text: '{"title":"Export conversations","kind":"feature"}' }],
    }),
  },
});

const result = await ai.generate({
  model: "mock/mock-model",
  prompt: "Turn this request into a ticket: 'let me export my chat history'",
  output: {
    schema: ticketSchema,
    jsonSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        kind: { type: "string", enum: ["bug", "feature", "question"] },
      },
      required: ["title", "kind"],
      additionalProperties: false,
    },
    name: "ticket",
  },
});

console.log(result.output);
console.log(`provider-enforced: ${result.providerEnforcedOutput}`);
