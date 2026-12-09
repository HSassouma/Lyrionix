/**
 * OpenAI example. Requires OPENAI_API_KEY.
 * Run after `npm run build`: node examples/openai.mjs
 */
import { Lyrionix } from "lyrionix";
import { openai } from "lyrionix/openai";

const apiKey = process.env.OPENAI_API_KEY;
if (!apiKey) {
  console.log("Skipping: set OPENAI_API_KEY to run this example against OpenAI.");
  process.exit(0);
}

const ai = new Lyrionix({ providers: { openai: openai({ apiKey }) } });

const result = await ai.generate({
  model: "openai/gpt-4.1-mini",
  system: "You are concise.",
  prompt: "Explain what a provider adapter is in one sentence.",
  params: { maxOutputTokens: 120 },
});

console.log(result.text);
console.log(`finish: ${result.finishReason} | tokens: ${result.usage.totalTokens ?? "unknown"}`);
