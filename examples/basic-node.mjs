/**
 * The smallest useful Lyrionix program — no API key needed.
 * Run after `npm run build`: node examples/basic-node.mjs
 */
import { Lyrionix } from "lyrionix";
import { mockProvider } from "lyrionix/testing";

const ai = new Lyrionix({
  providers: {
    mock: mockProvider({ scripts: [{ text: "Lyrionix is wired up correctly." }] }),
  },
});

const response = await ai.generate({
  model: "mock/mock-model",
  prompt: "Explain JavaScript in one sentence.",
});

console.log(response.text);
console.log({
  provider: response.provider,
  model: response.model,
  finishReason: response.finishReason,
  usage: response.usage,
});
