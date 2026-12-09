import { toLyrionixError, type LyrionixError } from "../errors/index.js";
import { cancelledError, raceSignal, timeoutError, withTimeout } from "../kit/abort.js";
import { parseToolArguments } from "../kit/provider.js";
import { emitLog, type Logger } from "../logging.js";
import { messageText, nowIso } from "../model/parts.js";
import type {
  ContentPart,
  ConversionWarning,
  FinishReason,
  Message,
  ModelCapabilities,
  ProviderMetadata,
  ToolCallPart,
  Usage,
} from "../model/types.js";
import {
  isProviderEnforcedOutput,
  validateStructuredOutput,
  type OutputRequest,
} from "../output.js";
import type {
  LanguageModel,
  ModelRequest,
  ModelStreamPart,
  ToolChoice,
} from "../provider/contract.js";
import type { ToolDefinition, ToolExecutionRecord } from "../tools/types.js";
import type { StreamEvent, StreamStatus } from "../stream/events.js";
import type { ApprovalGate } from "../stream/gate.js";
import { runToolCalls } from "./shared.js";
import { runWithRetry, type RetryPolicy } from "./retry.js";
import { sumUsage } from "./usage.js";
import type { GenerateResult, StepResult } from "./types.js";

export interface RunStreamOptions {
  adapter: LanguageModel;
  request: ModelRequest;
  tools: ToolDefinition[];
  toolChoice?: ToolChoice;
  output?: OutputRequest;
  maxSteps: number;
  maxConcurrentToolCalls: number;
  maxToolCallsPerStep: number;
  toolTimeoutMs: number;
  retry: RetryPolicy;
  requestTimeoutMs: number;
  totalTimeoutMs: number;
  signal: AbortSignal;
  fetch?: typeof fetch;
  headers?: Record<string, string>;
  logger: Logger;
  requestId: string;
  streamId: string;
  messageId: string;
  conversationId?: string;
  metadata?: Record<string, unknown>;
  gate: ApprovalGate;
  capabilities: ModelCapabilities;
  /** Warnings known before the request (e.g. emulated structured output). */
  warnings?: ConversionWarning[];
}

interface ToolCallAccumulator {
  toolName: string;
  partIndex: number;
  argumentsJson: string;
  completed: boolean;
  inputRaw?: string;
  input?: unknown;
}

/**
 * The streaming engine: the only writer of public stream events, so the lifecycle
 * invariants (contiguous `seq`, exactly one terminal event) hold for every provider.
 */
export async function* runStream(
  options: RunStreamOptions,
): AsyncGenerator<StreamEvent, GenerateResult> {
  const provider = options.adapter.providerId;
  const model = options.adapter.modelId;
  const started = Date.now();
  const deadline = started + options.totalTimeoutMs;

  let seq = 0;
  yield {
    type: "stream-start",
    seq: 0,
    streamId: options.streamId,
    messageId: options.messageId,
    provider,
    model,
    ...(options.conversationId === undefined ? {} : { conversationId: options.conversationId }),
  };
  seq = 1;

  const steps: StepResult[] = [];
  const warnings: ConversionWarning[] = [...(options.warnings ?? [])];
  const executions: ToolExecutionRecord[] = [];
  const allParts: ContentPart[] = [];
  let providerMetadata: ProviderMetadata | undefined;
  let usage: Usage = { source: "unavailable" };
  let finishReason: FinishReason = "unknown";
  let status: StreamStatus = "complete";
  let failure: LyrionixError | undefined;

  try {
    const toolMap = new Map(options.tools.map((tool) => [tool.name, tool]));
    const ledger = new Map<string, ToolExecutionRecord>();
    const messages: Message[] = [...options.request.messages];

    for (let stepIndex = 0; stepIndex < options.maxSteps; stepIndex += 1) {
      if (options.signal.aborted) throw cancelledError(provider, model);

      yield { type: "step-start", seq: seq++, stepIndex };

      const stepRequest: ModelRequest = { ...options.request, messages };
      const remaining = Math.max(deadline - Date.now(), 1);
      const timeout = withTimeout(options.signal, remaining);

      const textParts = new Map<number, string>();
      const reasoningParts = new Map<number, string>();
      const reasoningSignatures = new Map<number, string>();
      const calls = new Map<string, ToolCallAccumulator>();
      let stepFinish: FinishReason = "unknown";
      let stepUsage: Usage = { source: "unavailable" };
      let stepMeta: ProviderMetadata | undefined;
      let stepWarnings: ConversionWarning[] = [];
      let stepCompleted = false;

      try {
        const parts = await openStream(options, stepRequest, timeout.signal, remaining);

        for await (const part of parts) {
          if (options.signal.aborted) throw cancelledError(provider, model);
          if (timeout.timedOut()) throw timeoutError(remaining, provider, model);

          switch (part.type) {
            case "text-delta": {
              textParts.set(part.partIndex, (textParts.get(part.partIndex) ?? "") + part.delta);
              yield {
                type: "text-delta",
                seq: seq++,
                partIndex: part.partIndex,
                delta: part.delta,
              };
              break;
            }
            case "reasoning-delta": {
              reasoningParts.set(
                part.partIndex,
                (reasoningParts.get(part.partIndex) ?? "") + part.delta,
              );
              if (part.signature !== undefined)
                reasoningSignatures.set(part.partIndex, part.signature);
              yield {
                type: "reasoning-delta",
                seq: seq++,
                partIndex: part.partIndex,
                delta: part.delta,
              };
              break;
            }
            case "tool-call-start": {
              calls.set(part.toolCallId, {
                toolName: part.toolName,
                partIndex: part.partIndex,
                argumentsJson: "",
                completed: false,
              });
              yield {
                type: "tool-call-start",
                seq: seq++,
                partIndex: part.partIndex,
                toolCallId: part.toolCallId,
                toolName: part.toolName,
              };
              break;
            }
            case "tool-call-delta": {
              const call = calls.get(part.toolCallId);
              if (call) {
                call.argumentsJson += part.argumentsDelta;
                yield {
                  type: "tool-call-delta",
                  seq: seq++,
                  toolCallId: part.toolCallId,
                  argumentsDelta: part.argumentsDelta,
                };
              }
              break;
            }
            case "tool-call-end": {
              const call = calls.get(part.toolCallId);
              const inputRaw =
                part.inputRaw.length > 0 ? part.inputRaw : (call?.argumentsJson ?? "");
              const input = parseToolArguments(inputRaw);
              if (call) {
                call.completed = true;
                call.inputRaw = inputRaw;
                call.input = input;
              }
              yield {
                type: "tool-call-end",
                seq: seq++,
                toolCallId: part.toolCallId,
                input,
                inputRaw,
              };
              break;
            }
            case "finish": {
              stepFinish = part.finishReason;
              stepUsage = part.usage;
              if (part.providerMetadata !== undefined) stepMeta = part.providerMetadata;
              if (part.warnings) stepWarnings = part.warnings;
              break;
            }
            case "provider-error": {
              throw part.error;
            }
          }
        }
        if (options.signal.aborted) throw cancelledError(provider, model);
        if (timeout.timedOut()) throw timeoutError(remaining, provider, model);
        stepCompleted = true;
      } finally {
        timeout.dispose();
        if (!stepCompleted) {
          // Keep what the consumer already saw. Tool calls are excluded: a
          // partially-received call has incomplete arguments and would be
          // unsafe to replay in a later turn.
          allParts.push(
            ...buildStepContent(
              textParts,
              reasoningParts,
              reasoningSignatures,
              new Map<string, ToolCallAccumulator>(),
            ),
          );
        }
      }

      const incompleteCalls = [...calls.values()].filter((call) => !call.completed);
      if (incompleteCalls.length > 0) {
        stepWarnings = [
          ...stepWarnings,
          {
            code: "PART_UNKNOWN",
            message: `Discarded ${incompleteCalls.length} incomplete tool call(s) that did not finish streaming.`,
            provider,
          },
        ];
      }

      const content = buildStepContent(textParts, reasoningParts, reasoningSignatures, calls);
      allParts.push(...content);
      if (stepMeta !== undefined) {
        providerMetadata = { ...(providerMetadata ?? {}), ...stepMeta };
      }
      warnings.push(...stepWarnings);
      steps.push({
        index: stepIndex,
        finishReason: stepFinish,
        usage: stepUsage,
        content,
        warnings: stepWarnings,
        ...(stepMeta === undefined ? {} : { providerMetadata: stepMeta }),
      });
      usage = sumUsage(steps.map((step) => step.usage));

      yield {
        type: "step-finish",
        seq: seq++,
        stepIndex,
        finishReason: stepFinish,
        usage: stepUsage,
      };

      finishReason = stepFinish;
      const toolCallParts = content.filter(
        (part): part is ToolCallPart => part.type === "tool-call",
      );
      if (toolCallParts.length === 0 || options.tools.length === 0) break;

      if (stepIndex === options.maxSteps - 1) {
        finishReason = "step-limit";
        warnings.push({
          code: "PART_UNKNOWN",
          message: `Reached the maximum of ${options.maxSteps} steps with tool calls still pending; the final answer is incomplete.`,
          provider,
        });
        break;
      }

      const decisions = new Map<string, boolean>();
      const needingApproval = toolCallParts.filter(
        (call) => toolMap.get(call.toolName)?.approval === "always",
      );
      for (const call of needingApproval) {
        yield {
          type: "tool-approval-request",
          seq: seq++,
          toolCallId: call.toolCallId,
          toolName: call.toolName,
          input: call.input,
        };
      }
      for (const call of needingApproval) {
        decisions.set(call.toolCallId, await options.gate.wait(call.toolCallId, options.signal));
        if (options.signal.aborted) throw cancelledError(provider, model);
      }

      const outcome = await runToolCalls(toolCallParts, {
        tools: toolMap,
        provider,
        ...(options.conversationId === undefined ? {} : { conversationId: options.conversationId }),
        messageId: options.messageId,
        stepIndex,
        signal: options.signal,
        logger: options.logger,
        ...(options.metadata === undefined ? {} : { metadata: options.metadata }),
        maxConcurrent: options.maxConcurrentToolCalls,
        maxCallsPerStep: options.maxToolCallsPerStep,
        toolTimeoutMs: options.toolTimeoutMs,
        onApprovalRequest: async (request) => decisions.get(request.toolCallId) ?? false,
        ledger,
      });

      for (const record of outcome.records) {
        executions.push(record);
        yield {
          type: "tool-result",
          seq: seq++,
          toolCallId: record.toolCallId,
          toolName: record.toolName,
          output: record.output,
          isError: record.isError,
          durationMs: record.durationMs,
        };
      }
      for (const warning of outcome.warnings) {
        warnings.push({ code: "PART_UNKNOWN", message: warning, provider });
      }

      messages.push(assistantTurn(content, options, stepMeta));
      messages.push({
        id: `${options.messageId}_tool_${stepIndex}`,
        conversationId: options.conversationId ?? "",
        seq: messages.length,
        role: "tool",
        parts: outcome.results,
        status: "complete",
        createdAt: nowIso(),
      });
    }
  } catch (caught) {
    if (options.signal.aborted) {
      status = "cancelled";
      failure = cancelledError(provider, model);
    } else {
      status = "failed";
      failure = toLyrionixError(caught);
    }
  }

  let output: unknown;
  let providerEnforcedOutput: boolean | undefined;

  if (!failure && options.output) {
    try {
      const text = messageText(allParts);
      const validated = await validateStructuredOutput(options.output, text, {
        provider,
        model,
        providerEnforced: isProviderEnforcedOutput(
          options.request.output,
          options.capabilities,
          warnings,
        ),
      });
      output = validated.value;
      providerEnforcedOutput = validated.providerEnforced;
    } catch (caught) {
      status = "failed";
      failure = toLyrionixError(caught);
    }
  }

  if (failure) {
    yield { type: "stream-error", seq: seq++, error: failure.toJSON() };
  } else {
    yield {
      type: "message-finish",
      seq: seq++,
      finishReason,
      usage,
      ...(providerMetadata === undefined ? {} : { providerMetadata }),
      warnings,
    };
  }

  yield { type: "stream-end", seq: seq++, status };

  emitLog(options.logger, {
    level: status === "complete" ? "debug" : "warn",
    message: `Stream ${status}`,
    provider,
    model,
    requestId: options.requestId,
    durationMs: Date.now() - started,
  });

  const message: Message = {
    id: options.messageId,
    conversationId: options.conversationId ?? "",
    seq: 0,
    role: "assistant",
    parts: allParts,
    status: status === "complete" ? "complete" : status === "cancelled" ? "cancelled" : "failed",
    createdAt: nowIso(),
    ...(providerMetadata === undefined ? {} : { providerMetadata }),
  };

  return {
    text: messageText(allParts),
    message,
    ...(options.output === undefined ? {} : { output }),
    finishReason: failure ? "error" : finishReason,
    usage,
    steps,
    toolExecutions: executions,
    warnings,
    capabilities: options.capabilities,
    provider,
    model,
    requestId: options.requestId,
    diagnostics: {
      requestId: options.requestId,
      provider,
      model,
      attempts: steps.length,
      durationMs: Date.now() - started,
    },
    ...(providerEnforcedOutput === undefined ? {} : { providerEnforcedOutput }),
    ...(providerMetadata === undefined ? {} : { providerMetadata }),
    ...(failure === undefined ? {} : { error: failure }),
  };
}

async function openStream(
  options: RunStreamOptions,
  request: ModelRequest,
  signal: AbortSignal,
  totalTimeoutMs: number,
): Promise<AsyncIterable<ModelStreamPart>> {
  const provider = options.adapter.providerId;
  const model = options.adapter.modelId;
  const { value } = await runWithRetry(
    async () => {
      const openController = new AbortController();
      const timer =
        options.requestTimeoutMs > 0
          ? setTimeout(() => {
              openController.abort(new Error("Lyrionix request timeout"));
            }, options.requestTimeoutMs)
          : undefined;
      const attemptSignal = AbortSignal.any([signal, openController.signal]);
      try {
        return await raceSignal(
          options.adapter.stream(request, {
            signal: attemptSignal,
            ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
            ...(options.headers === undefined ? {} : { headers: options.headers }),
            requestId: options.requestId,
            logger: options.logger,
          }),
          openController.signal,
        );
      } catch (error) {
        if (openController.signal.aborted && !signal.aborted) {
          throw timeoutError(options.requestTimeoutMs, provider, model);
        }
        throw error;
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    },
    {
      policy: options.retry,
      signal,
      totalTimeoutMs,
      onRetry: ({ attempt, error, delayMs }) => {
        emitLog(options.logger, {
          level: "warn",
          message: `Retrying ${provider} stream open after ${error.code}`,
          code: error.code,
          provider,
          model,
          requestId: options.requestId,
          attempt,
          durationMs: delayMs,
        });
      },
    },
  );
  return value.parts;
}

function buildStepContent(
  textParts: Map<number, string>,
  reasoningParts: Map<number, string>,
  reasoningSignatures: Map<number, string>,
  calls: Map<string, ToolCallAccumulator>,
): ContentPart[] {
  const entries: Array<{ partIndex: number; part: ContentPart }> = [];

  for (const [partIndex, text] of textParts) {
    entries.push({ partIndex, part: { type: "text", text } });
  }
  for (const [partIndex, text] of reasoningParts) {
    const signature = reasoningSignatures.get(partIndex);
    entries.push({
      partIndex,
      part: { type: "reasoning", text, ...(signature === undefined ? {} : { signature }) },
    });
  }
  for (const [toolCallId, call] of calls) {
    if (!call.completed) continue;
    entries.push({
      partIndex: call.partIndex,
      part: {
        type: "tool-call",
        toolCallId,
        toolName: call.toolName,
        input: call.input ?? {},
        ...(call.inputRaw === undefined ? {} : { inputRaw: call.inputRaw }),
      },
    });
  }

  return entries.sort((a, b) => a.partIndex - b.partIndex).map((entry) => entry.part);
}

function assistantTurn(
  content: ContentPart[],
  options: RunStreamOptions,
  providerMetadata: ProviderMetadata | undefined,
): Message {
  return {
    id: `${options.messageId}_step`,
    conversationId: options.conversationId ?? "",
    seq: 0,
    role: "assistant",
    parts: content,
    status: "complete",
    createdAt: nowIso(),
    ...(providerMetadata === undefined ? {} : { providerMetadata }),
  };
}

export type { Logger };
