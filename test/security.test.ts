import { afterEach, describe, expect, it } from "vitest";
import { Lyrionix, InsecureCredentialError } from "../src/index.js";
import { openai } from "../src/openai.js";
import { anthropic } from "../src/anthropic.js";
import { google } from "../src/google.js";
import { fakeFetch, jsonResponse } from "./helpers.js";

const SECRET = "sk-super-secret-value-1234567890";

function enterBrowser(): void {
  const scope = globalThis as Record<string, unknown>;
  scope["window"] = {};
  scope["document"] = {};
}

function leaveBrowser(): void {
  const scope = globalThis as Record<string, unknown>;
  delete scope["window"];
  delete scope["document"];
}

afterEach(() => leaveBrowser());

describe("credential safety", () => {
  it("does not expose the API key on the provider object", () => {
    const provider = openai({ apiKey: SECRET });
    expect(JSON.stringify(provider)).not.toContain(SECRET);
    expect(String(provider)).not.toContain(SECRET);
    expect(Object.values(provider)).not.toContain(SECRET);
  });

  it("does not expose the API key on a model object", () => {
    const model = openai({ apiKey: SECRET }).model("gpt-4.1");
    expect(JSON.stringify(model)).not.toContain(SECRET);
  });

  it("keeps the key out of errors and logs", async () => {
    const logs: string[] = [];
    const transport = fakeFetch([
      jsonResponse({ error: { message: `bad key ${SECRET}` } }, { status: 401 }),
    ]);
    const ai = new Lyrionix({
      providers: { openai: openai({ apiKey: SECRET, fetch: transport.fetch }) },
      retry: false,
      logger: {
        debug: (entry) => logs.push(JSON.stringify(entry)),
        warn: (entry) => logs.push(JSON.stringify(entry)),
        error: (entry) => logs.push(JSON.stringify(entry)),
      },
    });

    try {
      await ai.generate({ model: "openai/gpt-4.1", prompt: "hi" });
      throw new Error("expected failure");
    } catch (error) {
      expect(JSON.stringify(error)).not.toContain(SECRET);
      expect((error as Error).message).not.toContain(SECRET);
    }
    expect(logs.join(" ")).not.toContain(SECRET);
  });

  it("refuses a static key for a CORS-blocked provider in the browser", () => {
    enterBrowser();
    expect(() => openai({ apiKey: SECRET })).toThrow(InsecureCredentialError);
  });

  it("refuses a static key for header-gated and direct providers unless opted in", () => {
    enterBrowser();
    expect(() => anthropic({ apiKey: SECRET })).toThrow(InsecureCredentialError);
    expect(() => google({ apiKey: SECRET })).toThrow(InsecureCredentialError);
    expect(() => anthropic({ apiKey: SECRET, allowBrowserCredentials: true })).not.toThrow();
    expect(() => google({ apiKey: SECRET, allowBrowserCredentials: true })).not.toThrow();
  });

  it("allows the browser-safe token function path", () => {
    enterBrowser();
    expect(() =>
      openai({ baseURL: "/api/ai", authorization: async () => "session-token" }),
    ).not.toThrow();
  });

  it("does not treat the browser guard as a security boundary for server code", () => {
    expect(() => openai({ apiKey: SECRET })).not.toThrow();
  });
});
