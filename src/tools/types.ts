import type { LyrionixError } from "../errors/index.js";
import type { Logger } from "../logging.js";
import type { JsonSchema, StandardSchemaV1 } from "../standard-schema.js";

export interface ToolContext {
  toolCallId: string;
  conversationId?: string;
  messageId: string;
  stepIndex: number;
  signal: AbortSignal;
  logger: Logger;
  /** Application-supplied per-request metadata. */
  metadata?: Record<string, unknown>;
}

export type ToolApproval =
  "never" | "always" | ((input: unknown, ctx: ToolContext) => boolean | Promise<boolean>);

export interface ToolDefinition<Input = unknown, Output = unknown> {
  /** `^[a-zA-Z0-9_-]{1,64}$` */
  name: string;
  description: string;
  /** Any Standard Schema v1 validator. */
  inputSchema: StandardSchemaV1<Input, Output>;
  /** JSON Schema for the provider wire format. Required for providers that take one. */
  inputJsonSchema?: JsonSchema;
  execute(input: Output, ctx: ToolContext): Promise<unknown> | unknown;
  /** Default `'never'`: the application has already authorized the tool by defining it. */
  approval?: ToolApproval;
  timeoutMs?: number;
  /** Opt-in to engine retries for this tool. Default `false`. */
  idempotent?: boolean;
  /** Reject unknown input keys. Default `true`. */
  strictInput?: boolean;
  maxOutputChars?: number;
}

export function tool<Input, Output = Input>(
  definition: ToolDefinition<Input, Output>,
): ToolDefinition<Input, Output> {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(definition.name)) {
    throw new TypeError(
      `Invalid tool name "${definition.name}": expected 1-64 characters of [a-zA-Z0-9_-].`,
    );
  }
  if (definition.description.trim().length === 0) {
    throw new TypeError(`Tool "${definition.name}" requires a description.`);
  }
  return definition;
}

export interface ToolExecutionRecord {
  toolCallId: string;
  toolName: string;
  input: unknown;
  output?: unknown;
  isError: boolean;
  reason?:
    "validation" | "execution" | "timeout" | "denied" | "cancelled" | "duplicate" | "step-limit";
  durationMs: number;
  error?: LyrionixError;
}

export const DEFAULT_TOOL_TIMEOUT_MS = 30_000;
export const DEFAULT_MAX_OUTPUT_CHARS = 32_000;
export const DEFAULT_MAX_STEPS = 5;
export const DEFAULT_MAX_CONCURRENT_TOOL_CALLS = 4;
export const DEFAULT_MAX_TOOL_CALLS_PER_STEP = 8;
