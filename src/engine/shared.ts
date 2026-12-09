import { LyrionixError, ToolExecutionError, UnsupportedFeatureError } from "../errors/index.js";
import { cancelledError, withTimeout } from "../kit/abort.js";
import { isUnparsedToolInput } from "../kit/provider.js";
import type { LyrionixError as LyrionixErrorType } from "../errors/index.js";
import type { Logger } from "../logging.js";
import { emitLog } from "../logging.js";
import type { LanguageModel, ModelRequest, ModelResponse } from "../provider/contract.js";
import type { ToolDefinition, ToolExecutionRecord } from "../tools/types.js";
import { executeTool, validateToolInput } from "../tools/runtime.js";
import { timeoutError } from "../kit/abort.js";
import type { ContentPart, ToolCallPart, ToolResultPart } from "../model/types.js";
import { newId, nowIso } from "../model/parts.js";
import type { RetryPolicy } from "./retry.js";
import { runWithRetry } from "./retry.js";
import type { ToolApprovalRequest, ToolApprover } from "./types.js";

export interface CallSettings {
  signal?: AbortSignal;
  fetch?: typeof fetch;
  headers?: Record<string, string>;
  requestTimeoutMs: number;
  retry: RetryPolicy;
  logger: Logger;
  requestId: string;
}

export interface CallContext extends CallSettings {
  adapter: LanguageModel;
  provider: string;
  model: string;
  deadline: number;
}

/** One provider call: bounded retries, per-attempt timeout, precise cancellation. */
export async function callModel(
  context: CallContext,
  request: ModelRequest,
): Promise<ModelResponse> {
  const remaining = context.deadline - Date.now();
  if (remaining <= 0) throw timeoutError(context.requestTimeoutMs, context.provider, context.model);

  const { value, attempts } = await runWithRetry(
    async () => {
      const timeout = withTimeout(context.signal, context.requestTimeoutMs);
      try {
        return await context.adapter.generate(request, {
          signal: timeout.signal,
          ...(context.fetch === undefined ? {} : { fetch: context.fetch }),
          ...(context.headers === undefined ? {} : { headers: context.headers }),
          requestId: context.requestId,
          logger: context.logger,
        });
      } catch (error) {
        if (timeout.timedOut()) {
          throw timeoutError(context.requestTimeoutMs, context.provider, context.model);
        }
        if (context.signal?.aborted) {
          throw cancelledError(context.provider, context.model);
        }
        throw error;
      } finally {
        timeout.dispose();
      }
    },
    {
      policy: context.retry,
      ...(context.signal === undefined ? {} : { signal: context.signal }),
      totalTimeoutMs: remaining,
      onRetry: ({ attempt, error, delayMs }) => {
        emitLog(context.logger, {
          level: "warn",
          message: `Retrying ${context.provider} request after ${error.code}`,
          code: error.code,
          provider: context.provider,
          model: context.model,
          requestId: context.requestId,
          attempt,
          durationMs: delayMs,
        });
      },
    },
  );

  emitLog(context.logger, {
    level: "debug",
    message: `${context.provider} call completed`,
    provider: context.provider,
    model: context.model,
    requestId: context.requestId,
    attemptCount: attempts,
  });

  return value;
}

export interface ToolRunContext {
  tools: Map<string, ToolDefinition>;
  provider: string;
  conversationId?: string;
  messageId: string;
  stepIndex: number;
  signal: AbortSignal;
  logger: Logger;
  metadata?: Record<string, unknown>;
  maxConcurrent: number;
  maxCallsPerStep: number;
  toolTimeoutMs: number;
  onToolApproval?: ToolApprover;
  /** Streaming hook: emits an approval request and suspends until decided. */
  onApprovalRequest?: (request: ToolApprovalRequest) => Promise<boolean>;
  ledger: Map<string, ToolExecutionRecord>;
}

export interface ToolRunOutcome {
  results: ToolResultPart[];
  records: ToolExecutionRecord[];
  warnings: string[];
}

export async function runToolCalls(
  calls: ToolCallPart[],
  context: ToolRunContext,
): Promise<ToolRunOutcome> {
  const records: ToolExecutionRecord[] = [];
  const warnings: string[] = [];

  if (calls.length > context.maxCallsPerStep) {
    warnings.push(
      `The model requested ${calls.length} tool calls in one step; only ${context.maxCallsPerStep} were executed.`,
    );
  }
  const accepted = calls.slice(0, context.maxCallsPerStep);

  const executeOne = async (call: ToolCallPart): Promise<ToolResultPart> => {
    const duplicate = context.ledger.get(call.toolCallId);
    if (duplicate) {
      records.push({ ...duplicate, reason: "duplicate" });
      return toResultPart(call, duplicate.output, duplicate.isError);
    }

    const tool = context.tools.get(call.toolName);
    if (!tool) {
      const error = new ToolExecutionError({
        message: `The model called tool "${call.toolName}", which is not registered on this request.`,
        provider: context.provider,
        details: { toolName: call.toolName, reason: "validation" },
      });
      const output = { error: true, message: error.message };
      records.push({
        toolCallId: call.toolCallId,
        toolName: call.toolName,
        input: call.input,
        output,
        isError: true,
        reason: "validation",
        durationMs: 0,
        error,
      });
      return toResultPart(call, output, true);
    }

    const started = Date.now();
    if (isUnparsedToolInput(call.input, call.inputRaw)) {
      const error = new ToolExecutionError({
        message: `Invalid JSON arguments for tool "${call.toolName}".`,
        provider: context.provider,
        details: { toolName: call.toolName, reason: "validation" },
      });
      const output = { error: true, message: error.message };
      const record: ToolExecutionRecord = {
        toolCallId: call.toolCallId,
        toolName: call.toolName,
        input: call.input,
        output,
        isError: true,
        reason: "validation",
        durationMs: 0,
        error,
      };
      records.push(record);
      context.ledger.set(call.toolCallId, record);
      return toResultPart(call, output, true);
    }

    let input: unknown;
    try {
      input = await validateToolInput(tool, call.input, context.provider);
    } catch (error) {
      const normalized = error as LyrionixErrorType;
      const output = { error: true, message: normalized.message };
      records.push({
        toolCallId: call.toolCallId,
        toolName: call.toolName,
        input: call.input,
        output,
        isError: true,
        reason: "validation",
        durationMs: Date.now() - started,
        error: normalized,
      });
      context.ledger.set(call.toolCallId, records[records.length - 1] as ToolExecutionRecord);
      return toResultPart(call, output, true);
    }

    const approvalRequest: ToolApprovalRequest = {
      toolCallId: call.toolCallId,
      toolName: call.toolName,
      input,
      ...(context.conversationId === undefined ? {} : { conversationId: context.conversationId }),
      signal: context.signal,
    };

    let approved = true;
    const approval = tool.approval ?? "never";
    if (approval === "always") {
      approved = context.onApprovalRequest
        ? await context.onApprovalRequest(approvalRequest)
        : ((await context.onToolApproval?.(approvalRequest)) ?? false);
    } else if (typeof approval === "function") {
      approved = await approval(input, {
        toolCallId: call.toolCallId,
        ...(context.conversationId === undefined ? {} : { conversationId: context.conversationId }),
        messageId: context.messageId,
        stepIndex: context.stepIndex,
        signal: context.signal,
        logger: context.logger,
        ...(context.metadata === undefined ? {} : { metadata: context.metadata }),
      });
    }

    if (!approved) {
      const output = { denied: true, message: `Tool "${call.toolName}" was not approved.` };
      const error = new ToolExecutionError({
        message: output.message,
        provider: context.provider,
        details: { toolName: call.toolName, reason: "denied" },
      });
      const record: ToolExecutionRecord = {
        toolCallId: call.toolCallId,
        toolName: call.toolName,
        input,
        output,
        isError: true,
        reason: "denied",
        durationMs: Date.now() - started,
        error,
      };
      records.push(record);
      context.ledger.set(call.toolCallId, record);
      return toResultPart(call, output, true);
    }

    if (context.signal.aborted) {
      const output = { cancelled: true };
      const error = new ToolExecutionError({
        message: `Tool "${call.toolName}" was cancelled before execution.`,
        provider: context.provider,
        details: { toolName: call.toolName, reason: "cancelled" },
      });
      const record: ToolExecutionRecord = {
        toolCallId: call.toolCallId,
        toolName: call.toolName,
        input,
        output,
        isError: true,
        reason: "cancelled",
        durationMs: Date.now() - started,
        error,
      };
      records.push(record);
      context.ledger.set(call.toolCallId, record);
      return toResultPart(call, output, true);
    }

    const outcome = await executeTool({
      tool,
      input,
      provider: context.provider,
      maxTimeoutMs: context.toolTimeoutMs,
      context: {
        toolCallId: call.toolCallId,
        ...(context.conversationId === undefined ? {} : { conversationId: context.conversationId }),
        messageId: context.messageId,
        stepIndex: context.stepIndex,
        signal: context.signal,
        logger: context.logger,
        ...(context.metadata === undefined ? {} : { metadata: context.metadata }),
      },
    });

    const reason = outcome.error?.details?.["reason"] as ToolExecutionRecord["reason"] | undefined;
    const record: ToolExecutionRecord = {
      toolCallId: call.toolCallId,
      toolName: call.toolName,
      input,
      output: outcome.output,
      isError: outcome.isError,
      durationMs: outcome.durationMs,
      ...(outcome.error === undefined ? {} : { error: outcome.error }),
      ...(reason === undefined ? {} : { reason }),
    };
    records.push(record);
    context.ledger.set(call.toolCallId, record);
    return toResultPart(call, outcome.output, outcome.isError);
  };

  const requiresApproval = accepted.some((call) => {
    const tool = context.tools.get(call.toolName);
    return tool?.approval === "always" || typeof tool?.approval === "function";
  });

  const results = requiresApproval
    ? await sequentialMap(accepted, executeOne)
    : await mapLimit(accepted, context.maxConcurrent, executeOne);

  return { results, records, warnings };
}

export function toResultPart(
  call: ToolCallPart,
  output: unknown,
  isError: boolean,
): ToolResultPart {
  return {
    type: "tool-result",
    toolCallId: call.toolCallId,
    toolName: call.toolName,
    output,
    isError,
  };
}

export function assistantMessageFrom(
  parts: ContentPart[],
  options: {
    messageId?: string;
    conversationId?: string;
    providerMetadata?: Record<string, unknown>;
  },
) {
  return {
    id: options.messageId ?? newId("msg"),
    conversationId: options.conversationId ?? "",
    seq: 0,
    role: "assistant" as const,
    parts,
    status: "complete" as const,
    createdAt: nowIso(),
    ...(options.providerMetadata === undefined
      ? {}
      : { providerMetadata: options.providerMetadata }),
  };
}

/** Throw before any network call when approval is required but no handler exists. */
export function assertApprovalHandlers(
  tools: ToolDefinition[],
  handler: ToolApprover | undefined,
): void {
  if (handler) return;
  const blocking = tools.filter((tool) => tool.approval === "always");
  if (blocking.length > 0) {
    throw new LyrionixError({
      message: `Tool(s) ${blocking
        .map((tool) => `"${tool.name}"`)
        .join(", ")} require approval, but no \`onToolApproval\` handler was provided.`,
      code: "TOOL_APPROVAL_REQUIRED",
      details: { tools: blocking.map((tool) => tool.name) },
    });
  }
}

export function assertToolSupport(tools: ToolDefinition[], provider: string): void {
  if (tools.length === 0) return;
  for (const tool of tools) {
    if (!tool.description) {
      throw new UnsupportedFeatureError({
        message: `Tool "${tool.name}" needs a description for provider ${provider}.`,
        provider,
      });
    }
  }
}

async function sequentialMap<T, R>(items: T[], fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (const item of items) out.push(await fn(item));
  return out;
}

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const bounded = Math.max(1, limit);
  const out: R[] = new Array(items.length);
  let cursor = 0;

  const worker = async (): Promise<void> => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      const item = items[index];
      if (item === undefined || index >= items.length) return;
      out[index] = await fn(item);
    }
  };

  await Promise.all(Array.from({ length: Math.min(bounded, items.length) }, worker));
  return out;
}
