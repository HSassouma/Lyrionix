import { CapabilityRegistry } from "./capabilities.js";
import { ConversationService } from "./conversation/service.js";
import {
  InvalidRequestError,
  StorageError,
  toLyrionixError,
  type LyrionixError,
} from "./errors/index.js";
import type { Logger } from "./logging.js";
import { noopLogger } from "./logging.js";
import { newId, normalizeMessages, nowIso } from "./model/parts.js";
import type {
  CapabilityRecord,
  ConversionWarning,
  Message,
  MessageInput,
  ModelCapabilities,
  ModelRef,
  ProviderMetadata,
} from "./model/types.js";
import { unknownCapabilities } from "./model/types.js";
import { resolveOutputMode, resolveWireSchema, type OutputRequest } from "./output.js";
import {
  parseModelRef,
  type ModelParams,
  type ModelRequest,
  type ModelSelector,
  type ProviderAdapter,
  type ToolChoice,
} from "./provider/contract.js";
import {
  DEFAULT_MAX_STEPS,
  DEFAULT_MAX_CONCURRENT_TOOL_CALLS,
  DEFAULT_MAX_TOOL_CALLS_PER_STEP,
  type ToolDefinition,
} from "./tools/types.js";
import { toWireTool } from "./tools/runtime.js";
import { MemoryStore } from "./storage/memory.js";
import type { ConversationStore } from "./storage/contract.js";
import { resolveRetryPolicy, type RetryPolicyInput } from "./engine/retry.js";
import { runGenerate } from "./engine/generate.js";
import { runStream } from "./engine/stream.js";
import type { GenerateResult, ToolApprover } from "./engine/types.js";
import { ApprovalGate } from "./stream/gate.js";
import { LyrionixStream } from "./stream/stream.js";
import type { StreamEvent } from "./stream/events.js";

const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_TOTAL_TIMEOUT_MS = 300_000;

export interface LyrionixConfig {
  /** Provider adapters, keyed by provider id: `{ openai: openai({ apiKey }) }`. */
  providers: Record<string, ProviderAdapter>;
  /** Used when a request omits `model`. */
  defaultModel?: ModelSelector;
  /** Defaults to a non-durable in-memory store. */
  storage?: ConversationStore;
  logger?: Logger;
  fetch?: typeof fetch;
  headers?: Record<string, string>;
  /** Per-provider-call timeout. Default 60s. */
  timeoutMs?: number;
  /** Whole multi-step run timeout. Default 300s. */
  totalTimeoutMs?: number;
  /** `false` disables retries; a number sets total attempts. */
  retry?: RetryPolicyInput;
  maxSteps?: number;
  maxConcurrentToolCalls?: number;
  maxToolCallsPerStep?: number;
  toolTimeoutMs?: number;
  capabilities?: CapabilityRegistry;
}

export interface GenerateRequest<T = unknown> {
  model?: ModelSelector;
  messages?: Array<MessageInput | Message>;
  /** Sugar for a single user message. */
  prompt?: string;
  system?: string;
  params?: ModelParams;
  tools?: ToolDefinition[];
  toolChoice?: ToolChoice;
  output?: OutputRequest<T>;
  providerOptions?: ProviderMetadata;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxSteps?: number;
  maxConcurrentToolCalls?: number;
  maxToolCallsPerStep?: number;
  toolTimeoutMs?: number;
  onToolApproval?: ToolApprover;
  metadata?: Record<string, unknown>;
  logger?: Logger;
  fetch?: typeof fetch;
  headers?: Record<string, string>;
}

export interface ChatRequest<T = unknown> extends GenerateRequest<T> {
  conversationId: string;
  message?: MessageInput;
  /**
   * How to treat a previous assistant message that never finished:
   * `'continue'` keeps it as context, `'discard'` excludes it. Omit to be asked.
   */
  recovery?: "continue" | "discard";
}

export interface StreamRequest<T = unknown> extends GenerateRequest<T> {
  conversationId?: string;
  message?: MessageInput;
  recovery?: "continue" | "discard";
}

export interface RegenerateRequest<T = unknown> extends GenerateRequest<T> {
  conversationId: string;
  /** The assistant message to replace. */
  messageId: string;
}

interface PreparedRequest {
  adapter: ProviderAdapter;
  ref: ModelRef;
  capabilities: ModelCapabilities;
  request: ModelRequest;
  tools: ToolDefinition[];
  output?: OutputRequest;
  signal?: AbortSignal;
  logger: Logger;
  fetch?: typeof fetch;
  headers?: Record<string, string>;
  timeoutMs: number;
  totalTimeoutMs: number;
  maxSteps: number;
  maxConcurrentToolCalls: number;
  maxToolCallsPerStep: number;
  toolTimeoutMs: number;
  onToolApproval?: ToolApprover;
  metadata?: Record<string, unknown>;
  requestId: string;
  warnings: ConversionWarning[];
}

/**
 * The Lyrionix client. One instance holds provider adapters, defaults and the
 * conversation store; nothing is global and nothing leaves your process.
 */
export class Lyrionix {
  readonly conversations: ConversationService;
  readonly #providers: Map<string, ProviderAdapter>;
  readonly #config: LyrionixConfig;
  readonly #capabilities: CapabilityRegistry;
  readonly #logger: Logger;

  constructor(config: LyrionixConfig) {
    if (typeof config !== "object" || config === null) {
      throw new InvalidRequestError({ message: "Lyrionix requires a configuration object." });
    }
    const providers = config.providers ?? {};
    const entries = Object.entries(providers);
    if (entries.length === 0) {
      throw new InvalidRequestError({
        message:
          "Configure at least one provider, for example: new Lyrionix({ providers: { openai: openai({ apiKey }) } }).",
      });
    }

    this.#providers = new Map();
    for (const [id, adapter] of entries) {
      if (!adapter || typeof adapter.model !== "function") {
        throw new InvalidRequestError({
          message: `Provider "${id}" is not a Lyrionix provider adapter. Import it from "lyrionix/openai", "lyrionix/anthropic" or "lyrionix/google".`,
        });
      }
      this.#providers.set(id, adapter);
    }

    this.#config = config;
    this.#logger = config.logger ?? noopLogger;
    this.#capabilities = config.capabilities ?? new CapabilityRegistry();
    this.conversations = new ConversationService(config.storage ?? new MemoryStore(), this.#logger);
  }

  get providerIds(): string[] {
    return [...this.#providers.keys()];
  }

  get storage(): ConversationStore {
    return this.conversations.store;
  }

  /** Curated model ids per configured provider. */
  models(): Array<{ provider: string; models: string[] }> {
    return [...this.#providers.entries()].map(([provider, adapter]) => ({
      provider,
      models: adapter.listModels(),
    }));
  }

  capabilities(model: ModelSelector): CapabilityRecord {
    const ref = this.#resolveRef(model);
    const record = this.#capabilities.get(ref);
    if (record.provenance.source !== "default") return record;
    const adapter = this.#providers.get(ref.provider);
    if (!adapter || !adapter.listModels().includes(ref.model)) return record;
    return {
      provider: ref.provider,
      model: ref.model,
      capabilities: adapter.model(ref.model).capabilities,
      provenance: { source: "builtin", note: "Declared by the provider adapter." },
    };
  }

  /** Override or add capability data for a model. */
  registerCapabilities(model: ModelSelector, capabilities: ModelCapabilities): CapabilityRecord {
    const ref = this.#resolveRef(model);
    return this.#capabilities.set(ref.provider, ref.model, capabilities, {
      source: "custom",
      updatedAt: nowIso().slice(0, 10),
    });
  }

  async generate<T = unknown>(request: GenerateRequest<T>): Promise<GenerateResult<T>> {
    const prepared = this.#prepare(request);
    return runGenerate({
      ...this.#buildEngineBase(prepared, newId("msg")),
      retry: resolveRetryPolicy(this.#config.retry),
      ...(prepared.signal === undefined ? {} : { signal: prepared.signal }),
      ...(prepared.onToolApproval === undefined ? {} : { onToolApproval: prepared.onToolApproval }),
    }) as Promise<GenerateResult<T>>;
  }

  stream<T = unknown>(request: StreamRequest<T>): LyrionixStream<T> {
    const ref = this.#resolveRef(request.model);
    const gate = new ApprovalGate();
    const streamId = newId("stream");
    const messageId = newId("msg");
    const conversationId = request.conversationId;

    const conversations = this.conversations;
    const retryPolicy = resolveRetryPolicy(this.#config.retry);
    const prepare = <U>(input: GenerateRequest<U>): PreparedRequest =>
      this.#prepare(input, { isStream: true });
    const prepareTurn = (input: StreamRequest<T>, msgId: string) =>
      this.#prepareConversationTurn(input as ChatRequest<T>, msgId, { isStream: true });
    const buildBase = (prepared: PreparedRequest, msgId: string, convId?: string) =>
      this.#buildEngineBase(prepared, msgId, convId);

    const factory = async function* (context: {
      signal: AbortSignal;
    }): AsyncGenerator<StreamEvent, GenerateResult<T>> {
      let prepared: PreparedRequest;
      let placeholder: Message | undefined;

      try {
        if (conversationId !== undefined) {
          const turn = await prepareTurn(request, messageId);
          prepared = turn.prepared;
          placeholder = turn.placeholder;
        } else {
          prepared = prepare(request);
        }
      } catch (error) {
        const failure = toLyrionixError(error);
        yield {
          type: "stream-start",
          seq: 0,
          streamId,
          messageId,
          ...(conversationId === undefined ? {} : { conversationId }),
          provider: ref.provider,
          model: ref.model,
        };
        yield { type: "stream-error", seq: 1, error: failure.toJSON() };
        yield { type: "stream-end", seq: 2, status: "failed" };
        return failedResult(ref, messageId, failure, conversationId);
      }

      const result = yield* runStream({
        ...buildBase(prepared, messageId, conversationId),
        retry: retryPolicy,
        signal: context.signal,
        streamId,
        gate,
      });

      if (conversationId === undefined || placeholder === undefined) {
        return result as GenerateResult<T>;
      }

      return persistAssistantOutcome(conversations, conversationId, placeholder.id, result);
    };

    return new LyrionixStream<T>({
      factory,
      gate,
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    });
  }

  /** Conversation-aware generation: persists the user turn and the assistant reply. */
  async chat<T = unknown>(request: ChatRequest<T>): Promise<GenerateResult<T>> {
    const conversationId = request.conversationId;
    if (typeof conversationId !== "string" || conversationId.length === 0) {
      throw new InvalidRequestError({ message: "chat() requires a conversationId." });
    }

    const messageId = newId("msg");
    const { prepared, placeholder } = await this.#prepareConversationTurn(request, messageId);

    let result: GenerateResult<T>;
    try {
      result = (await runGenerate({
        ...this.#buildEngineBase(prepared, messageId, conversationId),
        retry: resolveRetryPolicy(this.#config.retry),
        ...(prepared.signal === undefined ? {} : { signal: prepared.signal }),
        ...(prepared.onToolApproval === undefined
          ? {}
          : { onToolApproval: prepared.onToolApproval }),
      })) as GenerateResult<T>;
    } catch (error) {
      const failure = toLyrionixError(error);
      if (placeholder) {
        await this.conversations
          .updateMessage(conversationId, placeholder.id, {
            status: failure.code === "CANCELLED" ? "cancelled" : "failed",
            metadata: { error: { code: failure.code, message: failure.message } },
          })
          .catch(() => undefined);
      }
      throw failure;
    }

    if (!placeholder) {
      return { ...result, persisted: false };
    }

    return persistAssistantOutcome(this.conversations, conversationId, placeholder.id, result);
  }

  /** Replace an assistant message with a fresh generation from the same history. */
  async regenerate<T = unknown>(request: RegenerateRequest<T>): Promise<GenerateResult<T>> {
    const conversationId = request.conversationId;
    const target = await this.conversations.getMessage(conversationId, request.messageId);
    if (!target) {
      throw new StorageError({
        code: "STORAGE_NOT_FOUND",
        message: `Message "${request.messageId}" was not found in conversation "${conversationId}".`,
      });
    }
    if (target.role !== "assistant") {
      throw new InvalidRequestError({
        message: "regenerate() expects the id of an assistant message.",
        details: { messageId: request.messageId, role: target.role },
      });
    }

    const history = (await this.conversations.history(conversationId)).filter(
      (message) => message.id !== target.id,
    );
    const { prompt: _prompt, ...rest } = request;
    const prepared = this.#prepare({ ...rest, messages: history });
    const replacementId = newId("msg");

    const result = (await runGenerate({
      ...this.#buildEngineBase(prepared, replacementId, conversationId),
      retry: resolveRetryPolicy(this.#config.retry),
      ...(prepared.signal === undefined ? {} : { signal: prepared.signal }),
      ...(prepared.onToolApproval === undefined ? {} : { onToolApproval: prepared.onToolApproval }),
    })) as GenerateResult<T>;

    try {
      await this.conversations.updateMessage(conversationId, target.id, {
        supersededBy: replacementId,
      });
      const appended = await this.conversations.appendMessages(conversationId, [
        { ...result.message, id: replacementId, conversationId, supersedes: target.id },
      ]);
      const stored = appended.messages[0];
      return stored
        ? { ...result, message: stored, persisted: true }
        : { ...result, persisted: false };
    } catch (error) {
      return { ...result, persisted: false, storageError: toLyrionixError(error) };
    }
  }

  async #prepareConversationTurn<T>(
    request: ChatRequest<T>,
    messageId: string,
    prepareOptions: { isStream?: boolean } = {},
  ): Promise<{ prepared: PreparedRequest; placeholder: Message | undefined }> {
    const conversationId = request.conversationId;
    if (request.message !== undefined && request.prompt !== undefined) {
      throw new InvalidRequestError({
        message: "Provide either `message` or `prompt`, not both.",
      });
    }

    await this.conversations.require(conversationId);
    let history = await this.conversations.history(conversationId, {
      includeIncomplete: request.recovery !== "discard",
    });

    const last = history[history.length - 1];
    if (
      last?.role === "assistant" &&
      last.status === "incomplete" &&
      request.recovery === undefined
    ) {
      throw new InvalidRequestError({
        message:
          "The last assistant message in this conversation is incomplete. Pass `recovery: 'continue'` to keep it as context or `recovery: 'discard'` to exclude it.",
        details: { conversationId, messageId: last.id },
      });
    }
    if (request.recovery === "discard") {
      history = history.filter((message) => message.status !== "incomplete");
    }

    const userInput: MessageInput | undefined =
      request.message ??
      (request.prompt !== undefined ? { role: "user", content: request.prompt } : undefined);

    const { prompt: _prompt, message: _message, ...rest } = request;
    const pendingHistory = userInput
      ? [...history, normalizeMessages([userInput], conversationId)[0] as Message]
      : history;

    // Validate capabilities and schemas before mutating storage.
    const prepared = this.#prepare({ ...rest, messages: pendingHistory }, prepareOptions);

    if (userInput) {
      const appendedUser = await this.conversations.appendMessage(conversationId, userInput);
      prepared.request.messages = [...history, appendedUser.message];
    }

    const placeholder = await this.conversations.appendMessages(conversationId, [
      {
        id: messageId,
        conversationId,
        seq: 0,
        role: "assistant",
        parts: [],
        status: "incomplete",
        createdAt: nowIso(),
      },
    ]);
    return { prepared, placeholder: placeholder.messages[0] };
  }

  #buildEngineBase(prepared: PreparedRequest, messageId: string, conversationId?: string) {
    return {
      adapter: prepared.adapter.model(prepared.ref.model),
      request: prepared.request,
      tools: prepared.tools,
      ...(prepared.output === undefined ? {} : { output: prepared.output }),
      maxSteps: prepared.maxSteps,
      maxConcurrentToolCalls: prepared.maxConcurrentToolCalls,
      maxToolCallsPerStep: prepared.maxToolCallsPerStep,
      toolTimeoutMs: prepared.toolTimeoutMs,
      requestTimeoutMs: prepared.timeoutMs,
      totalTimeoutMs: prepared.totalTimeoutMs,
      ...(prepared.fetch === undefined ? {} : { fetch: prepared.fetch }),
      ...(prepared.headers === undefined ? {} : { headers: prepared.headers }),
      logger: prepared.logger,
      requestId: prepared.requestId,
      messageId,
      ...(conversationId === undefined ? {} : { conversationId }),
      ...(prepared.metadata === undefined ? {} : { metadata: prepared.metadata }),
      capabilities: prepared.capabilities,
      warnings: prepared.warnings,
    };
  }

  #resolveRef(selector: ModelSelector | undefined): ModelRef {
    const chosen = selector ?? this.#config.defaultModel;
    if (chosen === undefined) {
      throw new InvalidRequestError({
        message:
          'No model specified. Pass `model: "openai/<model-id>"` or set `defaultModel` on the client.',
      });
    }
    let ref: ModelRef;
    try {
      ref = parseModelRef(chosen);
    } catch (error) {
      throw new InvalidRequestError({
        message: error instanceof Error ? error.message : "Invalid model reference.",
      });
    }
    if (!this.#providers.has(ref.provider)) {
      throw new InvalidRequestError({
        message: `Provider "${ref.provider}" is not configured. Configured providers: ${this.providerIds.join(", ") || "(none)"}.`,
        provider: ref.provider,
        details: { configured: this.providerIds },
      });
    }
    return ref;
  }

  #prepare<T>(
    request: GenerateRequest<T> | StreamRequest<T>,
    options: { isStream?: boolean } = {},
  ): PreparedRequest {
    const ref = this.#resolveRef(request.model);
    const adapter = this.#providers.get(ref.provider) as ProviderAdapter;
    const capabilities = this.capabilities(ref).capabilities;
    const logger = request.logger ?? this.#logger;

    if (request.messages === undefined && request.prompt === undefined) {
      throw new InvalidRequestError({
        message: "Provide `messages` or `prompt`.",
      });
    }
    if (request.messages !== undefined && request.prompt !== undefined) {
      throw new InvalidRequestError({
        message: "Provide either `messages` or `prompt`, not both.",
      });
    }

    const messages = normalizeMessages(
      request.messages ?? [{ role: "user", content: request.prompt ?? "" }],
    );

    const warnings: ConversionWarning[] = [];
    const pushWarning = (warning: ConversionWarning | undefined): void => {
      if (!warning) return;
      warnings.push(warning);
      logger.warn?.({ level: "warn", message: warning.message, provider: ref.provider });
    };

    if (options.isStream) {
      pushWarning(this.#capabilities.assertFeature(ref, "streaming", capabilities));
    }

    const tools = request.tools ?? [];
    if (tools.length > 0) {
      pushWarning(this.#capabilities.assertFeature(ref, "tools", capabilities));
    }

    const wireTools = tools.map((tool) => toWireTool(tool, ref.provider));

    let output: OutputRequest | undefined;
    let outputWire: ModelRequest["output"];
    if (request.output) {
      const outputWarning = this.#capabilities.assertFeature(ref, "structuredOutput", capabilities);
      output = request.output;
      const resolved = resolveOutputMode(capabilities, request.output.mode, ref.provider);
      if (outputWarning && resolved.mode !== "prompt") {
        pushWarning(outputWarning);
      } else {
        for (const item of resolved.warnings) pushWarning(item);
      }
      outputWire = {
        mode: resolved.mode,
        strict: request.output.strict ?? true,
        ...(request.output.name === undefined ? {} : { name: request.output.name }),
        ...(request.output.description === undefined
          ? {}
          : { description: request.output.description }),
        jsonSchema: resolveWireSchema(request.output, "structured output", ref.provider),
      };
    }

    const modelRequest: ModelRequest = {
      model: ref.model,
      messages,
      ...(request.system === undefined ? {} : { instructions: [request.system] }),
      ...(wireTools.length === 0 ? {} : { tools: wireTools }),
      ...(request.toolChoice === undefined ? {} : { toolChoice: request.toolChoice }),
      ...(outputWire === undefined ? {} : { output: outputWire }),
      ...(request.params === undefined ? {} : { params: request.params }),
      ...(request.providerOptions === undefined
        ? {}
        : { providerOptions: request.providerOptions }),
    };

    const mergedHeaders =
      this.#config.headers || request.headers
        ? { ...this.#config.headers, ...request.headers }
        : undefined;
    const mergedFetch = request.fetch ?? this.#config.fetch;

    return {
      adapter,
      ref,
      capabilities,
      request: modelRequest,
      tools,
      ...(output === undefined ? {} : { output }),
      ...(request.signal === undefined ? {} : { signal: request.signal }),
      logger,
      ...(mergedFetch === undefined ? {} : { fetch: mergedFetch }),
      ...(mergedHeaders === undefined ? {} : { headers: mergedHeaders }),
      timeoutMs: request.timeoutMs ?? this.#config.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      totalTimeoutMs: this.#config.totalTimeoutMs ?? DEFAULT_TOTAL_TIMEOUT_MS,
      maxSteps: request.maxSteps ?? this.#config.maxSteps ?? DEFAULT_MAX_STEPS,
      maxConcurrentToolCalls:
        request.maxConcurrentToolCalls ??
        this.#config.maxConcurrentToolCalls ??
        DEFAULT_MAX_CONCURRENT_TOOL_CALLS,
      maxToolCallsPerStep:
        request.maxToolCallsPerStep ??
        this.#config.maxToolCallsPerStep ??
        DEFAULT_MAX_TOOL_CALLS_PER_STEP,
      toolTimeoutMs: request.toolTimeoutMs ?? this.#config.toolTimeoutMs ?? 30_000,
      ...(request.onToolApproval === undefined ? {} : { onToolApproval: request.onToolApproval }),
      ...(request.metadata === undefined ? {} : { metadata: request.metadata }),
      requestId: newId("req"),
      warnings,
    };
  }
}

async function persistAssistantOutcome<T>(
  conversations: ConversationService,
  conversationId: string,
  messageId: string,
  result: GenerateResult<unknown>,
): Promise<GenerateResult<T>> {
  try {
    const updated = await conversations.updateMessage(conversationId, messageId, {
      parts: result.message.parts,
      status: result.message.status,
      ...(result.message.providerMetadata === undefined
        ? {}
        : { providerMetadata: result.message.providerMetadata }),
    });
    return { ...result, message: updated, persisted: true } as GenerateResult<T>;
  } catch (error) {
    return {
      ...result,
      persisted: false,
      storageError: toLyrionixError(error),
    } as GenerateResult<T>;
  }
}

function failedResult<T>(
  ref: ModelRef,
  messageId: string,
  error: LyrionixError,
  conversationId?: string,
): GenerateResult<T> {
  const requestId = newId("req");
  return {
    text: "",
    message: {
      id: messageId,
      conversationId: conversationId ?? "",
      seq: 0,
      role: "assistant",
      parts: [],
      status: "failed",
      createdAt: nowIso(),
    },
    finishReason: "error",
    usage: { source: "unavailable" },
    steps: [],
    toolExecutions: [],
    warnings: [],
    capabilities: unknownCapabilities(),
    provider: ref.provider,
    model: ref.model,
    requestId,
    diagnostics: {
      requestId,
      provider: ref.provider,
      model: ref.model,
      attempts: 0,
      durationMs: 0,
    },
    error,
  };
}
