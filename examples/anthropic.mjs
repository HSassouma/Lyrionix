/**
 * Anthropic example. Requires ANTHROPIC_API_KEY.
 * Run after `npm run build`: node examples/anthropic.mjs
 */
import { Lyrionix } from "lyrionix";
import { anthropic } from "lyrionix/anthropic";

const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) {
  console.log("Skipping: set ANTHROPIC_API_KEY to run this example against Anthropic.");
  process.exit(0);
}

const ai = new Lyrionix({ providers: { anthropic: anthropic({ apiKey }) } });

const result = await ai.generate({
  model: "anthropic/claude-sonnet-4-5",
  messages: [{ role: "user", content: "Name one reason a unified provider layer is useful." }],
  params: { maxOutputTokens: 120 },
});

console.log(result.text);
console.log(`finish: ${result.finishReason}`);
