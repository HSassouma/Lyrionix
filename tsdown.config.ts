import { defineConfig } from "tsdown";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    openai: "src/openai.ts",
    anthropic: "src/anthropic.ts",
    google: "src/google.ts",
    testing: "src/testing.ts",
    provider: "src/provider.ts",
  },
  format: ["esm", "cjs"],
  platform: "neutral",
  target: "es2022",
  dts: true,
  clean: true,
  sourcemap: true,
  // The root entry must never pull adapter code in; each entry is bundled separately.
  unbundle: true,
  outExtensions: ({ format }) =>
    format === "cjs" ? { js: ".cjs", dts: ".d.cts" } : { js: ".js", dts: ".d.ts" },
});
