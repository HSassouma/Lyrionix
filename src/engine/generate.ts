import { LyrionixError, ToolExecutionError } from "../errors/index.js";
import type { Logger } from "../logging.js";
import type {
  ContentPart,
  ConversionWarning,
  Message,
  ModelCapabilities,
  ProviderMetadata,
  Usage,
} from "../model/types.js";
import { messageText, newId, nowIso, partsOfType } from "../model/parts.js";
import type { LanguageModel, ModelRequest } from "../provider/contract.js";
import type { ToolDefinition, ToolExecutionRecord } from "../tools/types.js";
import { validateStructuredOutput, type OutputRequest } from "../output.js";
import { sumUsage } from "./usage.js";
import { assertApprovalHandlers, callModel, runToolCalls } from "./shared.js";
import type { RetryPolicy } from "./retry.js";
import type { GenerateResult, StepResult, ToolApprover } from "./types.js";

export interface RunGenerateOptions {
  adapter: LanguageModel;
  request: ModelRequest;
  tools: ToolDefinition[];
  output?: OutputRequest;
  maxSteps: number;
  maxConcurrentToolCalls: number;
  maxToolCallsPerStep: number;
  toolTimeoutMs: number;
  retry: RetryPolicy;
  requestTimeoutMs: number;
  totalTimeoutMs: number;
  signal?: AbortSignal;
  fetch?: typeof fetch;
  headers?: Record<string, string>;
  logger: Logger;
  requestId: string;
  messageId: string;
  conversationId?: string;
  onToolApproval?: ToolApprover;
  metadata?: Record<string, unknown>;
  capabilities: ModelCapabilities;
  /** Warnings known before the request (e.g. emulated structured output). */
  warnings?: ConversionWarning[];
}

export async function runGenerate(options: RunGenerateOptions): Promise<GenerateResult> {
  const { adapter, request } = options;
  const provider = adapter.providerId;
  const model = adapter.modelId;
  const started = Date.now();
  const deadline = started + options.totalTimeoutMs;

  assertApprovalHandlers(options.tools, options.onToolApproval);

  const toolMap = new Map(options.tools.map((tool) => [tool.name, tool]));
  const ledger = new Map<string, ToolExecutionRecord>();
  const messages: Message[] = [...request.messages];
  const steps: StepResult[] = [];
  const warnings: ConversionWarning[] = [...(options.warnings ?? [])];
  const assistantParts: ContentPart[] = [];
  const toolExecutions: ToolExecutionRecord[] = [];
  let providerMetadata: ProviderMetadata | undefined;
  let raw: unknown;
  let requestAttempts = 0;

  let finishReason: GenerateResult["finishReason"] = "unknown";
  let stepIndex = 0;

  for (; stepIndex < options.maxSteps; stepIndex += 1) {
    const stepRequest: ModelRequest = { ...request, messages };
    const response = await callModel(
      {
        adapter,
        provider,
        model,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
        ...(options.headers === undefined ? {} : { headers: options.headers }),
        requestTimeoutMs: options.requestTimeoutMs,
        retry: options.retry,
        logger: options.logger,
        requestId: options.requestId,
        deadline,
      },
      stepRequest,
    );
    requestAttempts += 1;

    if (response.warnings) warnings.push(...response.warnings);
    assistantParts.push(...response.content);
    if (response.providerMetadata) {
      providerMetadata = { ...(providerMetadata ?? {}), ...response.providerMetadata };
    }
    if (response.raw !== undefined) raw = response.raw;

    steps.push({
      index: stepIndex,
      finishReason: response.finishReason,
      usage: response.usage,
      content: response.content,
      warnings: response.warnings ?? [],
      ...(response.providerMetadata === undefined
        ? {}
        : { providerMetadata: response.providerMetadata }),
    });
    finishReason = response.finishReason;

    const calls = partsOfType(response.content, "tool-call");
    if (calls.length === 0 || options.tools.length === 0) break;

    const isLastAllowedStep = stepIndex === options.maxSteps - 1;
    if (isLastAllowedStep) {
      finishReason = "step-limit";
      warnings.push({
        code: "PART_UNKNOWN",
        message: `Reached the maximum of ${options.maxSteps} steps with tool calls still pending; the final answer is incomplete.`,
        provider,
      });
      break;
    }

    assertNotCancelled(options.signal, provider, model);

    const outcome = await runToolCalls(calls, {
      tools: toolMap,
      provider,
      ...(options.conversationId === undefined ? {} : { conversationId: options.conversationId }),
      messageId: options.messageId,
      stepIndex,
      signal: options.signal ?? new AbortController().signal,
      logger: options.logger,
      ...(options.metadata === undefined ? {} : { metadata: options.metadata }),
      maxConcurrent: options.maxConcurrentToolCalls,
      maxCallsPerStep: options.maxToolCallsPerStep,
      toolTimeoutMs: options.toolTimeoutMs,
      ...(options.onToolApproval === undefined ? {} : { onToolApproval: options.onToolApproval }),
      ledger,
    });
    toolExecutions.push(...outcome.records);

    messages.push({
      id: newId("msg"),
      conversationId: options.conversationId ?? "",
      seq: messages.length,
      role: "assistant",
      parts: response.content,
      status: "complete",
      createdAt: nowIso(),
      ...(response.providerMetadata === undefined
        ? {}
        : { providerMetadata: response.providerMetadata }),
    });
    messages.push({
      id: newId("msg"),
      conversationId: options.conversationId ?? "",
      seq: messages.length,
      role: "tool",
      parts: outcome.results,
      status: "complete",
      createdAt: nowIso(),
    });
  }

  const text = messageText(assistantParts);
  const message: Message = {
    id: options.messageId,
    conversationId: options.conversationId ?? "",
    seq: 0,
    role: "assistant",
    parts: assistantParts,
    status: "complete",
    createdAt: nowIso(),
    ...(providerMetadata === undefined ? {} : { providerMetadata }),
  };

  const usage: Usage = sumUsage(steps.map((step) => step.usage));
  let output: unknown;
  let providerEnforcedOutput: boolean | undefined;

  if (options.output) {
    const validated = await validateStructuredOutput(options.output, text, {
      provider,
      model,
      providerEnforced: options.capabilities.structuredOutput === "native",
    });
    output = validated.value;
    providerEnforcedOutput = validated.providerEnforced;
  }

  return {
    text,
    message,
    ...(options.output === undefined ? {} : { output }),
    finishReason,
    usage,
    steps,
    toolExecutions,
    warnings,
    capabilities: options.capabilities,
    provider,
    model,
    requestId: options.requestId,
    diagnostics: {
      requestId: options.requestId,
      provider,
      model,
      attempts: requestAttempts,
      durationMs: Date.now() - started,
    },
    ...(providerEnforcedOutput === undefined ? {} : { providerEnforcedOutput }),
    ...(providerMetadata === undefined ? {} : { providerMetadata }),
    ...(raw === undefined ? {} : { raw }),
  };
}

function assertNotCancelled(
  signal: AbortSignal | undefined,
  provider: string,
  model: string,
): void {
  if (signal?.aborted) {
    throw new LyrionixError({
      message: "Request was cancelled.",
      code: "CANCELLED",
      provider,
      model,
    });
  }
}

export { ToolExecutionError };
