/**
 * Streaming to the console and to an HTTP-style byte stream.
 * Run after `npm run build`: node examples/streaming.mjs
 */
import { Lyrionix } from "lyrionix";
import { mockProvider } from "lyrionix/testing";

const ai = new Lyrionix({
  providers: {
    mock: mockProvider({
      scripts: [{ text: "Streaming delivers tokens as they are produced, not all at once." }],
    }),
  },
});

// 1. Consume normalized events.
const stream = ai.stream({ model: "mock/mock-model", prompt: "Explain streaming." });
for await (const event of stream) {
  if (event.type === "text-delta") process.stdout.write(event.delta);
}
const result = await stream.result();
process.stdout.write(`\n[done: ${result.finishReason}, ${result.usage.source} usage]\n`);

// 2. Project the same stream shape to bytes for an HTTP response.
const ai2 = new Lyrionix({
  providers: { mock: mockProvider({ scripts: [{ text: "Server-sent events work too." }] }) },
});
const readable = ai2.stream({ model: "mock/mock-model", prompt: "hi" }).toReadableStream({
  framing: "sse",
});
for await (const chunk of readable) {
  // In a server: return new Response(readable, { headers: { "content-type": "text/event-stream" } })
  void chunk;
}
console.log("SSE stream produced bytes successfully.");
