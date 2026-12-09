import { StructuredOutputError, UnsupportedFeatureError } from "./errors/index.js";
import type { ConversionWarning, ModelCapabilities, StructuredOutputMode } from "./model/types.js";
import type { OutputSpecForModel } from "./provider/contract.js";
import {
  extractStandardJsonSchema,
  formatSchemaPath,
  type JsonSchema,
  type StandardSchemaV1,
} from "./standard-schema.js";

export interface OutputRequest<T = unknown> {
  /** Any Standard Schema v1 validator; its output type is preserved. */
  schema: StandardSchemaV1<unknown, T>;
  /** JSON Schema sent on the wire. Required unless the validator exposes one. */
  jsonSchema?: JsonSchema;
  name?: string;
  description?: string;
  /** Default `'auto'`. */
  mode?: "auto" | "provider" | "prompt";
  /** `maxAttempts: 1` allows one bounded repair round-trip. Default `0`. */
  repair?: { maxAttempts: 0 | 1 };
  /** Reject keys not present in the schema (provider-enforced where supported). Default `true`. */
  strict?: boolean;
}

export interface ResolvedOutputMode {
  mode: OutputSpecForModel["mode"];
  /** True when the provider enforces the schema, false when it is prompt-shaped. */
  providerEnforced: boolean;
  warnings: ConversionWarning[];
}

export function resolveOutputMode(
  capabilities: ModelCapabilities,
  requested: OutputRequest["mode"] | undefined,
  provider: string,
): ResolvedOutputMode {
  const cap: StructuredOutputMode = capabilities.structuredOutput;

  if (requested === "prompt") {
    return {
      mode: "prompt",
      providerEnforced: false,
      warnings: [
        {
          code: "STRUCTURED_OUTPUT_EMULATED",
          message: "Structured output is prompt-shaped, not provider-enforced.",
          provider,
        },
      ],
    };
  }

  if (
    requested === "provider" &&
    (cap === "prompt" || cap === "unsupported" || cap === "json-mode")
  ) {
    throw new UnsupportedFeatureError({
      message: `Provider ${provider} does not support provider-enforced structured output for this model (capability: ${cap}).`,
      provider,
    });
  }

  if (cap === "native") return { mode: "native", providerEnforced: true, warnings: [] };
  if (cap === "json-mode") {
    return { mode: "json-mode", providerEnforced: false, warnings: [] };
  }
  if (cap === "prompt" || cap === "unsupported") {
    return {
      mode: "prompt",
      providerEnforced: false,
      warnings: [
        {
          code: "STRUCTURED_OUTPUT_EMULATED",
          message: `Provider ${provider} does not enforce structured output for this model; the schema is prompt-injected and validated by the SDK.`,
          provider,
        },
      ],
    };
  }

  // 'unknown': try native, but never claim provider enforcement when unverified.
  return {
    mode: "native",
    providerEnforced: false,
    warnings: [
      {
        code: "STRUCTURED_OUTPUT_EMULATED",
        message: `Structured-output support for this ${provider} model is unverified; the provider may reject the request.`,
        provider,
      },
    ],
  };
}

/** Resolve the JSON Schema used on the wire, failing fast when none exists. */
export function resolveWireSchema(
  spec: { jsonSchema?: JsonSchema; schema?: unknown; name?: string },
  what: string,
  provider: string,
): JsonSchema {
  const schema = spec.jsonSchema ?? extractStandardJsonSchema(spec.schema);
  if (schema !== undefined) return schema;
  throw new StructuredOutputError({
    message: `No JSON Schema available for ${what}. Providers need a JSON Schema on the wire: pass \`jsonSchema\` alongside your validator (Standard Schema standardizes validation, not JSON Schema introspection).`,
    provider,
    code: "INVALID_REQUEST_SCHEMA",
  });
}

export function isProviderEnforcedOutput(
  requestOutput: OutputSpecForModel | undefined,
  capabilities: ModelCapabilities,
  warnings: readonly ConversionWarning[],
): boolean {
  return (
    requestOutput?.mode === "native" &&
    capabilities.structuredOutput === "native" &&
    !warnings.some((warning) => warning.code === "STRUCTURED_OUTPUT_EMULATED")
  );
}

export interface OutputValidation<T> {
  value: T;
  providerEnforced: boolean;
}

export async function validateStructuredOutput<T>(
  spec: OutputRequest<T>,
  rawText: string,
  options: { provider: string; model: string; providerEnforced: boolean },
): Promise<OutputValidation<T>> {
  const parsed = parseJsonLoose(rawText);
  if (!parsed.ok) {
    throw new StructuredOutputError({
      message: `Model output was not valid JSON: ${parsed.message}`,
      provider: options.provider,
      model: options.model,
      details: { rawText: rawText.slice(0, 4_000), providerEnforced: options.providerEnforced },
    });
  }

  const result = await spec.schema["~standard"].validate(parsed.value);
  if (result.issues) {
    const issues = result.issues.map((issue) => ({
      path: formatSchemaPath(issue) || "(root)",
      message: issue.message,
    }));
    throw new StructuredOutputError({
      message: `Model output did not match the schema: ${issues
        .map((issue) => `${issue.path} ${issue.message}`)
        .join("; ")}`,
      provider: options.provider,
      model: options.model,
      details: {
        issues,
        rawText: rawText.slice(0, 4_000),
        providerEnforced: options.providerEnforced,
      },
    });
  }

  return { value: result.value, providerEnforced: options.providerEnforced };
}

function parseJsonLoose(
  text: string,
): { ok: true; value: unknown } | { ok: false; message: string } {
  const trimmed = text.trim();
  try {
    return { ok: true, value: JSON.parse(trimmed) as unknown };
  } catch (error) {
    // Tolerate a fenced block, which models add despite instructions.
    const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(trimmed);
    if (fenced?.[1]) {
      try {
        return { ok: true, value: JSON.parse(fenced[1]) as unknown };
      } catch {
        /* fall through */
      }
    }
    return { ok: false, message: error instanceof Error ? error.message : "invalid JSON" };
  }
}
