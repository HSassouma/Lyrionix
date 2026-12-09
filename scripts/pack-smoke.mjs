#!/usr/bin/env node
/**
 * Release smoke test: what a consumer actually installs.
 *
 * Packs the package, installs the tarball into a throwaway project and imports
 * every public entry from both ESM and CommonJS. This catches packaging
 * mistakes (missing files, wrong `exports`, declarations) that unit tests and
 * local `dist` imports cannot.
 */
import { execSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const work = mkdtempSync(join(tmpdir(), "lyrionix-pack-"));

function quote(argument) {
  return /[\s"]/.test(argument) ? `"${argument.replace(/(["\\])/g, "\\$1")}"` : argument;
}

function run(command, args, options = {}) {
  return execSync([command, ...args].map(quote).join(" "), {
    cwd: work,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    ...options,
  });
}

try {
  const packed = JSON.parse(
    run("npm", ["pack", "--pack-destination", work, "--json", "--ignore-scripts"], { cwd: root }),
  );
  const tarball = join(work, packed[0].filename);

  writeFileSync(
    join(work, "package.json"),
    JSON.stringify({ name: "lyrionix-pack-smoke", private: true, type: "module" }, null, 2),
  );
  run("npm", ["install", tarball, "--no-audit", "--no-fund", "--ignore-scripts"]);

  writeFileSync(
    join(work, "esm.mjs"),
    `import { Lyrionix } from "lyrionix";
import { openai } from "lyrionix/openai";
import { anthropic } from "lyrionix/anthropic";
import { google } from "lyrionix/google";
import { mockProvider } from "lyrionix/testing";
import { resolveBaseURL, CapabilityRegistry } from "lyrionix/provider";

const ai = new Lyrionix({ providers: { mock: mockProvider({ scripts: [{ text: "esm ok" }] }) } });
const result = await ai.generate({ model: "mock/model", prompt: "hi" });
if (result.text !== "esm ok") throw new Error("unexpected ESM response: " + result.text);

for (const [name, factory] of Object.entries({ openai, anthropic, google, resolveBaseURL })) {
  if (typeof factory !== "function") throw new Error(name + " is not exported");
}
if (typeof CapabilityRegistry !== "function") throw new Error("CapabilityRegistry is not exported");

console.log("ESM import ok:", result.text);
`,
  );

  writeFileSync(
    join(work, "cjs.cjs"),
    `const { Lyrionix } = require("lyrionix");
const { openai } = require("lyrionix/openai");
const { anthropic } = require("lyrionix/anthropic");
const { google } = require("lyrionix/google");
const { mockProvider } = require("lyrionix/testing");
const { resolveBaseURL, CapabilityRegistry } = require("lyrionix/provider");

(async () => {
  const ai = new Lyrionix({ providers: { mock: mockProvider({ scripts: [{ text: "cjs ok" }] }) } });
  const result = await ai.generate({ model: "mock/model", prompt: "hi" });
  if (result.text !== "cjs ok") throw new Error("unexpected CJS response: " + result.text);

  for (const [name, factory] of Object.entries({ openai, anthropic, google, resolveBaseURL })) {
    if (typeof factory !== "function") throw new Error(name + " is not exported");
  }
  if (typeof CapabilityRegistry !== "function") throw new Error("CapabilityRegistry is not exported");

  console.log("CJS import ok:", result.text);
})();
`,
  );

  console.log(run("node", ["esm.mjs"]).trim());
  console.log(run("node", ["cjs.cjs"]).trim());
  console.log("Pack smoke passed.");
} finally {
  rmSync(work, { recursive: true, force: true });
}
