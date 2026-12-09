/**
 * Google Gemini example. Requires GOOGLE_API_KEY (or GEMINI_API_KEY).
 * Run after `npm run build`: node examples/gemini.mjs
 */
import { Lyrionix } from "lyrionix";
import { google } from "lyrionix/google";

const apiKey = process.env.GOOGLE_API_KEY ?? process.env.GEMINI_API_KEY;
if (!apiKey) {
  console.log("Skipping: set GOOGLE_API_KEY to run this example against Gemini.");
  process.exit(0);
}

const ai = new Lyrionix({ providers: { google: google({ apiKey }) } });

const result = await ai.generate({
  model: "google/gemini-2.5-flash",
  prompt: "Summarise what an SDK does, in one sentence.",
  params: { maxOutputTokens: 120 },
});

console.log(result.text);
console.log(`finish: ${result.finishReason}`);
