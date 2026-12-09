/**
 * Structural types for Standard Schema v1 (https://standardschema.dev).
 *
 * Declared locally so consumers are never forced to install a validator, and so
 * any validator (Zod, Valibot, ArkType, …) works without a runtime dependency.
 */

export interface StandardSchemaIssue {
  message: string;
  path?: ReadonlyArray<PropertyKey | { key: PropertyKey }> | undefined;
}

export interface StandardSchemaSuccess<Output> {
  value: Output;
  issues?: undefined;
}

export interface StandardSchemaFailure {
  issues: ReadonlyArray<StandardSchemaIssue>;
}

export type StandardSchemaResult<Output> = StandardSchemaSuccess<Output> | StandardSchemaFailure;

export interface StandardSchemaV1<Input = unknown, Output = Input> {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (
      value: unknown,
    ) => StandardSchemaResult<Output> | Promise<StandardSchemaResult<Output>>;
    readonly types?:
      | {
          readonly input: Input;
          readonly output: Output;
        }
      | undefined;
  };
}

export type InferSchemaOutput<S> =
  S extends StandardSchemaV1<unknown, infer Output> ? Output : never;

export type InferSchemaInput<S> = S extends StandardSchemaV1<infer Input, unknown> ? Input : never;

export function isStandardSchema(value: unknown): value is StandardSchemaV1 {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { "~standard"?: { validate?: unknown } })["~standard"]?.validate === "function"
  );
}

/** Extract a wire JSON Schema from the Standard JSON Schema extension when present. */
export function extractStandardJsonSchema(schema: unknown): JsonSchema | undefined {
  if (!isStandardSchema(schema)) return undefined;
  const extension = (schema["~standard"] as { jsonSchema?: unknown }).jsonSchema;
  if (typeof extension === "function") {
    const produced = (extension as () => unknown)();
    return typeof produced === "object" && produced !== null ? (produced as JsonSchema) : undefined;
  }
  return typeof extension === "object" && extension !== null
    ? (extension as JsonSchema)
    : undefined;
}

/** A JSON Schema document, as required on the wire by every provider we target. */
export type JsonSchema = Record<string, unknown>;

/** Render a Standard Schema path as a dotted/bracketed string: `a.b[0].c`. */
export function formatSchemaPath(issue: StandardSchemaIssue): string {
  const path = issue.path;
  if (!path || path.length === 0) return "";
  let out = "";
  for (const segment of path) {
    const key =
      typeof segment === "object" && segment !== null && "key" in segment ? segment.key : segment;
    if (typeof key === "number") out += `[${key}]`;
    else out += out.length === 0 ? String(key) : `.${String(key)}`;
  }
  return out;
}
