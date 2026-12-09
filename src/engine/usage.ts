import type { Usage } from "../model/types.js";

type TokenKey =
  "inputTokens" | "outputTokens" | "totalTokens" | "cachedInputTokens" | "reasoningTokens";

const TOKEN_KEYS: TokenKey[] = [
  "inputTokens",
  "outputTokens",
  "totalTokens",
  "cachedInputTokens",
  "reasoningTokens",
];

/**
 * Aggregate usage across steps. Absent numbers stay `undefined` — never `0` — so
 * "unknown" can never be mistaken for "free".
 */
export function sumUsage(usages: readonly Usage[]): Usage {
  const reported = usages.filter((usage) => usage.source !== "unavailable");
  if (reported.length === 0) return { source: "unavailable" };
  if (reported.length === 1) {
    const single = reported[0] as Usage;
    return { ...single };
  }

  const out: { -readonly [K in TokenKey]?: number } = {};
  for (const key of TOKEN_KEYS) {
    let total = 0;
    let seen = false;
    for (const usage of reported) {
      const value = usage[key];
      if (typeof value === "number") {
        total += value;
        seen = true;
      }
    }
    if (seen) out[key] = total;
  }

  if (
    out.totalTokens === undefined &&
    out.inputTokens !== undefined &&
    out.outputTokens !== undefined
  ) {
    out.totalTokens = out.inputTokens + out.outputTokens;
  }

  return { ...out, source: "derived" };
}
