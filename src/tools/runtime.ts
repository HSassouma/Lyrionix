import { LyrionixError, ToolExecutionError } from "../errors/index.js";
import { cancelledError } from "../kit/abort.js";
import { extractStandardJsonSchema, formatSchemaPath } from "../standard-schema.js";
import type { ToolDefinitionForModel } from "../provider/contract.js";
import {
  DEFAULT_MAX_OUTPUT_CHARS,
  DEFAULT_TOOL_TIMEOUT_MS,
  type ToolContext,
  type ToolDefinition,
} from "./types.js";

/**
 * Resolve the JSON Schema for a tool. An explicit `inputJsonSchema` always wins;
 * otherwise a validator may expose one via its Standard Schema extension.
 */
export function toWireTool(tool: ToolDefinition, provider: string): ToolDefinitionForModel {
  const schema = tool.inputJsonSchema ?? extractStandardJsonSchema(tool.inputSchema);
  if (schema === undefined) {
    throw new LyrionixError({
      message: `Tool "${tool.name}" has no JSON Schema for the ${provider} wire format. Pass \`inputJsonSchema\` on the tool definition: Standard Schema standardizes validation, not JSON Schema introspection.`,
      code: "INVALID_REQUEST_SCHEMA",
      provider,
      details: { toolName: tool.name },
    });
  }
  return { name: tool.name, description: tool.description, inputSchema: schema };
}

export async function validateToolInput(
  tool: ToolDefinition,
  input: unknown,
  provider: string,
): Promise<unknown> {
  let result;
  try {
    result = await tool.inputSchema["~standard"].validate(input);
  } catch (error) {
    throw new ToolExecutionError({
      message: `Tool "${tool.name}" input validation threw: ${error instanceof Error ? error.message : String(error)}`,
      provider,
      details: { toolName: tool.name, reason: "validation" },
      cause: error,
    });
  }

  if (result.issues) {
    const issues = result.issues.map((issue) => ({
      path: formatSchemaPath(issue) || "(root)",
      message: issue.message,
    }));
    throw new ToolExecutionError({
      message: `Invalid input for tool "${tool.name}": ${issues
        .map((issue) => `${issue.path} ${issue.message}`)
        .join("; ")}`,
      provider,
      details: { toolName: tool.name, reason: "validation", issues },
    });
  }

  return result.value;
}

export interface ExecuteToolOptions {
  tool: ToolDefinition;
  input: unknown;
  context: ToolContext;
  provider: string;
  maxTimeoutMs: number;
}

export interface ExecuteToolResult {
  output: unknown;
  isError: boolean;
  error?: LyrionixError;
  durationMs: number;
}

const MAX_ISSUE_JSON = 4_000;

/** Execute one tool with a hard timeout and a bounded output size. */
export async function executeTool(options: ExecuteToolOptions): Promise<ExecuteToolResult> {
  const { tool, input, context, provider } = options;
  const timeoutMs = Math.min(tool.timeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS, options.maxTimeoutMs);
  const started = Date.now();

  if (context.signal.aborted) {
    return {
      output: { cancelled: true },
      isError: true,
      error: new ToolExecutionError({
        message: `Tool "${tool.name}" was cancelled before execution.`,
        provider,
        details: { toolName: tool.name, reason: "cancelled" },
      }),
      durationMs: 0,
    };
  }

  const timeoutController = new AbortController();
  const toolSignal = AbortSignal.any([context.signal, timeoutController.signal]);
  let timedOut = false;
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;

  // A tool that ignores the abort signal must still be bounded, so both the
  // timeout and caller cancellation race the execution rather than only signalling.
  const abortOrTimeout = new Promise<never>((_, reject) => {
    onAbort = () => {
      cancelled = true;
      reject(cancelledError(provider));
    };
    context.signal.addEventListener("abort", onAbort, { once: true });
    timer = setTimeout(() => {
      timedOut = true;
      timeoutController.abort(new Error("tool timeout"));
      reject(new Error(`Tool timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  try {
    const output = await Promise.race([
      Promise.resolve(tool.execute(input, { ...context, signal: toolSignal })),
      abortOrTimeout,
    ]);
    return { output: boundOutput(tool, output), isError: false, durationMs: Date.now() - started };
  } catch (error) {
    const isTimeout = timedOut;
    const isCancelled = cancelled || context.signal.aborted;
    const reason = isTimeout ? "timeout" : isCancelled ? "cancelled" : "execution";
    return {
      output: {
        error: true,
        ...(isTimeout ? { timeout: true } : {}),
        ...(isCancelled && !isTimeout ? { cancelled: true } : {}),
        message: error instanceof Error ? error.message : String(error),
      },
      isError: true,
      error: new ToolExecutionError({
        message: isTimeout
          ? `Tool "${tool.name}" timed out after ${timeoutMs}ms.`
          : isCancelled
            ? `Tool "${tool.name}" was cancelled.`
            : `Tool "${tool.name}" failed: ${error instanceof Error ? error.message : String(error)}`,
        provider,
        details: { toolName: tool.name, reason },
        cause: error,
      }),
      durationMs: Date.now() - started,
    };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (onAbort) context.signal.removeEventListener("abort", onAbort);
  }
}

function boundOutput(tool: ToolDefinition, output: unknown): unknown {
  const limit = tool.maxOutputChars ?? DEFAULT_MAX_OUTPUT_CHARS;
  const text = safeStringify(output);
  if (text === undefined || text.length <= limit) return output;
  return {
    truncated: true,
    note: `Tool output exceeded ${limit} characters and was truncated.`,
    value: text.slice(0, limit),
  };
}

function safeStringify(value: unknown): string | undefined {
  try {
    const text = JSON.stringify(value);
    return text === undefined ? undefined : text.slice(0, MAX_ISSUE_JSON * 100);
  } catch {
    return undefined;
  }
}
