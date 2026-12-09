import { UnsupportedFeatureError } from "./errors/index.js";
import {
  unknownCapabilities,
  type CapabilityRecord,
  type ModelCapabilities,
  type ModelRef,
} from "./model/types.js";
import { formatModelRef } from "./provider/contract.js";
import type { ConversionWarning } from "./model/types.js";

export type FeatureName =
  | "streaming"
  | "tools"
  | "structuredOutput"
  | "imageInput"
  | "audioInput"
  | "audioOutput"
  | "fileInput"
  | "reasoning";

export const CAPABILITY_UPDATED_AT = "2026-12-08";

export function defineCapabilities(
  base: ModelCapabilities,
  overrides: Partial<ModelCapabilities> = {},
): ModelCapabilities {
  return { ...base, ...overrides };
}

const textualCapabilities = (): ModelCapabilities => ({
  ...unknownCapabilities(),
  streaming: true,
  tools: true,
  structuredOutput: "native",
  imageInput: true,
  reasoning: true,
  reasoningReplay: false,
  embeddings: false,
});

/** Capability data for OpenAI chat-completions models. */
export const OPENAI_CAPABILITIES: Record<string, ModelCapabilities> = {
  "gpt-4.1": {
    ...textualCapabilities(),
    parallelToolCalls: true,
    contextWindow: 1_047_576,
    maxOutputTokens: 32_768,
  },
  "gpt-4.1-mini": {
    ...textualCapabilities(),
    parallelToolCalls: true,
    contextWindow: 1_047_576,
    maxOutputTokens: 32_768,
  },
  "gpt-4.1-nano": {
    ...textualCapabilities(),
    parallelToolCalls: true,
    contextWindow: 1_047_576,
    maxOutputTokens: 32_768,
  },
  "gpt-4o": {
    ...textualCapabilities(),
    parallelToolCalls: true,
    contextWindow: 128_000,
    maxOutputTokens: 16_384,
  },
  "gpt-4o-mini": {
    ...textualCapabilities(),
    parallelToolCalls: true,
    contextWindow: 128_000,
    maxOutputTokens: 16_384,
  },
  "o4-mini": {
    ...textualCapabilities(),
    parallelToolCalls: false,
    contextWindow: 200_000,
    maxOutputTokens: 100_000,
  },
};

/**
 * Anthropic has no provider-enforced JSON Schema response format: structured
 * output is prompt-shaped and validated by the library.
 */
const anthropicCapabilities = (): ModelCapabilities => ({
  ...textualCapabilities(),
  structuredOutput: "prompt",
});

/** Capability data for Anthropic Messages API models. */
export const ANTHROPIC_CAPABILITIES: Record<string, ModelCapabilities> = {
  "claude-sonnet-4-5": {
    ...anthropicCapabilities(),
    parallelToolCalls: true,
    contextWindow: 200_000,
    maxOutputTokens: 64_000,
  },
  "claude-opus-4-1": {
    ...anthropicCapabilities(),
    parallelToolCalls: true,
    contextWindow: 200_000,
    maxOutputTokens: 32_000,
  },
  "claude-haiku-4-5": {
    ...anthropicCapabilities(),
    parallelToolCalls: true,
    contextWindow: 200_000,
    maxOutputTokens: 32_000,
  },
  "claude-3-7-sonnet-latest": {
    ...anthropicCapabilities(),
    parallelToolCalls: true,
    contextWindow: 200_000,
    maxOutputTokens: 64_000,
  },
};

/** Capability data for the Gemini API (`generativelanguage.googleapis.com`). */
export const GOOGLE_CAPABILITIES: Record<string, ModelCapabilities> = {
  "gemini-2.5-pro": {
    ...textualCapabilities(),
    parallelToolCalls: true,
    audioInput: true,
    fileInput: true,
    contextWindow: 1_048_576,
    maxOutputTokens: 65_536,
  },
  "gemini-2.5-flash": {
    ...textualCapabilities(),
    parallelToolCalls: true,
    audioInput: true,
    fileInput: true,
    contextWindow: 1_048_576,
    maxOutputTokens: 65_536,
  },
  "gemini-2.5-flash-lite": {
    ...textualCapabilities(),
    parallelToolCalls: true,
    audioInput: true,
    fileInput: true,
    contextWindow: 1_048_576,
    maxOutputTokens: 65_536,
  },
  "gemini-2.0-flash": {
    ...textualCapabilities(),
    parallelToolCalls: true,
    audioInput: true,
    fileInput: true,
    contextWindow: 1_048_576,
    maxOutputTokens: 8_192,
  },
};

const BUILTIN: ReadonlyArray<{ provider: string; models: Record<string, ModelCapabilities> }> = [
  { provider: "openai", models: OPENAI_CAPABILITIES },
  { provider: "anthropic", models: ANTHROPIC_CAPABILITIES },
  { provider: "google", models: GOOGLE_CAPABILITIES },
];

const key = (provider: string, model: string): string => `${provider}\u0000${model}`;

/**
 * Static, versioned capability data plus developer overrides. It answers *what a
 * model can do*; it never probes a provider at runtime.
 */
export class CapabilityRegistry {
  readonly #records = new Map<string, CapabilityRecord>();

  constructor(records?: Iterable<CapabilityRecord>) {
    for (const { provider, models } of BUILTIN) {
      for (const [model, capabilities] of Object.entries(models)) {
        this.#records.set(key(provider, model), {
          provider,
          model,
          capabilities: { ...capabilities },
          provenance: { source: "builtin", updatedAt: CAPABILITY_UPDATED_AT },
        });
      }
    }
    if (records)
      for (const record of records)
        this.set(record.provider, record.model, record.capabilities, record.provenance);
  }

  set(
    provider: string,
    model: string,
    capabilities: ModelCapabilities,
    provenance?: CapabilityRecord["provenance"],
  ): CapabilityRecord {
    const record: CapabilityRecord = {
      provider,
      model,
      capabilities: { ...capabilities },
      provenance: provenance ?? {
        source: "override",
        updatedAt: new Date().toISOString().slice(0, 10),
      },
    };
    this.#records.set(key(provider, model), record);
    return record;
  }

  get(ref: ModelRef): CapabilityRecord {
    const found = this.#records.get(key(ref.provider, ref.model));
    if (found) return { ...found, capabilities: { ...found.capabilities } };
    return {
      provider: ref.provider,
      model: ref.model,
      capabilities: unknownCapabilities(),
      provenance: {
        source: "default",
        note: "No built-in capability data for this model; capabilities are reported as unknown.",
      },
    };
  }

  list(provider?: string): CapabilityRecord[] {
    return [...this.#records.values()]
      .filter((record) => provider === undefined || record.provider === provider)
      .map((record) => ({ ...record, capabilities: { ...record.capabilities } }));
  }

  /**
   * Feature gate. `false` throws before any network call; `'unknown'` proceeds but
   * returns a warning so the caller can report the uncertainty.
   */
  assertFeature(
    ref: ModelRef,
    feature: FeatureName,
    resolved?: ModelCapabilities,
  ): ConversionWarning | undefined {
    const capabilities = resolved ?? this.get(ref).capabilities;
    const value = capabilities[feature];
    const label = formatModelRef(ref);

    if (feature === "structuredOutput") {
      const mode = capabilities.structuredOutput;
      if (mode === "unsupported") {
        throw new UnsupportedFeatureError({
          message: `Model ${label} does not support structured output. Remove \`output\` or choose a model that supports it.`,
          provider: ref.provider,
          model: ref.model,
        });
      }
      if (mode === "unknown") {
        return {
          code: "STRUCTURED_OUTPUT_EMULATED",
          message: `Structured-output support for ${label} is unknown; the request will be attempted and the result reports whether the provider enforced the schema.`,
          provider: ref.provider,
        };
      }
      return undefined;
    }

    if (value === false) {
      throw new UnsupportedFeatureError({
        message: `Model ${label} does not support ${feature}.`,
        provider: ref.provider,
        model: ref.model,
        details: { feature, capabilities },
      });
    }
    if (value === "unknown") {
      return {
        code: "PART_UNKNOWN",
        message: `Support for ${feature} on ${label} is unverified; the request will be attempted.`,
        provider: ref.provider,
      };
    }
    return undefined;
  }
}
