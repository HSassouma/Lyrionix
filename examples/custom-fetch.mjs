/**
 * Injecting a custom fetch: the same seam used for gateways, tracing and tests.
 * Run after `npm run build`: node examples/custom-fetch.mjs
 */
import { Lyrionix } from "lyrionix";
import { openai } from "lyrionix/openai";

// A recording fetch that forwards to the network. In tests you would return a
// fixture Response instead, so no request leaves the process.
const observed = [];
const recordingFetch = async (input, init) => {
  observed.push({ url: String(input), method: init?.method ?? "GET" });
  return fetch(input, init);
};

const apiKey = process.env.OPENAI_API_KEY;
const ai = new Lyrionix({
  providers: { openai: openai({ apiKey: apiKey ?? "unused", fetch: recordingFetch }) },
  retry: false,
});

if (!apiKey) {
  console.log("Skipping live call: set OPENAI_API_KEY to run this example against OpenAI.");
  console.log("The custom fetch seam is wired and would observe:", typeof recordingFetch);
  process.exit(0);
}

const result = await ai.generate({ model: "openai/gpt-4.1-mini", prompt: "Say hello." });
console.log(result.text);
console.log("observed requests:", observed);
