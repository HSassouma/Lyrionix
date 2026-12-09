import { InvalidRequestError } from "../../errors/index.js";
import { normalizeStreamError } from "../../errors/normalize.js";
import { httpRequest, joinUrl, safeJsonParse } from "../../kit/http.js";
import { openSseResponse, parseSse } from "../../kit/sse.js";
import {
  assertBrowserCredentialPolicy,
  isBrowserLike,
  outputPrompt,
  resolveAuthHeaders,
  resolveBaseURL,
  type CredentialConfig,
} from "../../kit/provider.js";
import { noopLogger } from "../../logging.js";
import { partsOfType, systemText } from "../../model/parts.js";
import {
  emptyUsage,
  unknownCapabilities,
  type ContentPart,
  type ConversionWarning,
  type FinishReason,
  type Message,
  type ModelCapabilities,
  type ProviderMetadata,
  type Usage,
} from "../../model/types.js";
import { ANTHROPIC_CAPABILITIES } from "../../capabilities.js";
import type {
  BrowserAccess,
  CallOptions,
  LanguageModel,
  ModelRequest,
  ModelResponse,
  ModelStream,
  ModelStreamPart,
  ProviderAdapter,
} from "../../provider/contract.js";

export interface AnthropicProviderOptions extends CredentialConfig {
  /** Defaults to `2023-06-01`. */
  anthropicVersion?: string;
}

const PROVIDER = "anthropic";
const DEFAULT_BASE_URL = "https://api.anthropic.com/v1";
const DEFAULT_VERSION = "2023-06-01";
const BROWSER_ACCESS: BrowserAccess = "header-gated";
const DEFAULT_MAX_TOKENS = 4096;

type AnthropicBlock =
  | { type: "text"; text: string }
  | {
      type: "image";
      source: { type: "base64"; media_type: string; data: string } | { type: "url"; url: string };
    }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "tool_result"; tool_use_id: string; content: string; is_error?: boolean };

interface AnthropicMessage {
  role: "user" | "assistant";
  content: AnthropicBlock[];
}

interface AnthropicRequest {
  model: string;
  max_tokens: number;
  messages: AnthropicMessage[];
  system?: string;
  stream?: boolean;
  temperature?: number;
  top_p?: number;
  top_k?: number;
  stop_sequences?: string[];
  tools?: Array<{ name: string; description: string; input_schema: Record<string, unknown> }>;
  tool_choice?: { type: "auto" | "any" | "none" } | { type: "tool"; name: string };
}

interface AnthropicUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}

interface AnthropicResponse {
  id?: string;
  model?: string;
  type?: string;
  content?: Array<{ type: string; text?: string; id?: string; name?: string; input?: unknown }>;
  stop_reason?: string | null;
  usage?: AnthropicUsage;
}

export function anthropic(options: AnthropicProviderOptions = {}): ProviderAdapter {
  assertBrowserCredentialPolicy({
    provider: PROVIDER,
    browserAccess: BROWSER_ACCESS,
    staticKey: options.apiKey,
    allowBrowserCredentials: options.allowBrowserCredentials,
    logger: noopLogger,
  });

  const baseURL = resolveBaseURL(options, DEFAULT_BASE_URL);

  return {
    providerId: PROVIDER,
    browserAccess: BROWSER_ACCESS,
    listModels: () => Object.keys(ANTHROPIC_CAPABILITIES),
    model(modelId: string): LanguageModel {
      return new AnthropicMessagesModel(modelId, baseURL, options);
    },
  };
}

class AnthropicMessagesModel implements LanguageModel {
  readonly providerId = PROVIDER;
  readonly browserAccess = BROWSER_ACCESS;
  readonly modelId: string;
  readonly capabilities: ModelCapabilities;
  readonly #baseURL: string;
  readonly #options: AnthropicProviderOptions;

  constructor(modelId: string, baseURL: string, options: AnthropicProviderOptions) {
    this.modelId = modelId;
    this.#baseURL = baseURL;
    this.#options = options;
    this.capabilities = ANTHROPIC_CAPABILITIES[modelId] ?? {
      ...unknownCapabilities(),
      streaming: true,
      tools: true,
      structuredOutput: "prompt",
    };
  }

  async #headers(requestHeaders?: Record<string, string>): Promise<Record<string, string>> {
    const extra: Record<string, string> = {
      "content-type": "application/json",
      "anthropic-version": this.#options.anthropicVersion ?? DEFAULT_VERSION,
      ...this.#options.headers,
      ...requestHeaders,
    };
    if (isBrowserLike()) {
      // Required by Anthropic for cross-origin browser requests; the key is public either way.
      extra["anthropic-dangerous-direct-browser-access"] = "true";
    }
    return resolveAuthHeaders(PROVIDER, this.#options, { header: "x-api-key" }, extra);
  }

  #buildBody(
    request: ModelRequest,
    stream: boolean,
  ): { body: AnthropicRequest; warnings: ConversionWarning[] } {
    const { messages, warnings } = convertMessages(request);
    const params = request.params ?? {};

    const body: AnthropicRequest = {
      model: this.modelId,
      max_tokens: params.maxOutputTokens ?? DEFAULT_MAX_TOKENS,
      messages,
    };

    const system = request.instructions?.join("\n\n") ?? systemText(request.messages);
    if (system && system.length > 0) body.system = system;

    if (stream) body.stream = true;
    if (params.temperature !== undefined) body.temperature = params.temperature;
    if (params.topP !== undefined) body.top_p = params.topP;
    if (params.topK !== undefined) body.top_k = params.topK;
    if (params.stop !== undefined) body.stop_sequences = params.stop;
    if (params.seed !== undefined) {
      warnings.push({
        code: "PARAM_UNSUPPORTED",
        message: "Anthropic does not support seed; it was not sent.",
        provider: PROVIDER,
      });
    }

    if (request.tools && request.tools.length > 0) {
      body.tools = request.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        input_schema: tool.inputSchema,
      }));
      const choice = request.toolChoice;
      if (choice === "auto") body.tool_choice = { type: "auto" };
      else if (choice === "none") body.tool_choice = { type: "none" };
      else if (choice === "required") body.tool_choice = { type: "any" };
      else if (choice) body.tool_choice = { type: "tool", name: choice.toolName };
    } else if (request.toolChoice === "required") {
      throw new InvalidRequestError({
        message: "toolChoice 'required' was set without any tools.",
        provider: PROVIDER,
      });
    }

    if (request.output) {
      const prompt = outputPrompt(request.output);
      if (prompt) body.system = body.system ? `${body.system}\n\n${prompt}` : prompt;
      if (request.output.mode === "native") {
        warnings.push({
          code: "STRUCTURED_OUTPUT_EMULATED",
          message:
            "Anthropic has no provider-enforced JSON Schema output; the schema is prompt-injected and validated by the library.",
          provider: PROVIDER,
        });
      }
    }

    const providerOptions = request.providerOptions?.[PROVIDER];
    if (isRecord(providerOptions)) {
      for (const [key, value] of Object.entries(providerOptions)) {
        if (key in body) continue;
        (body as unknown as Record<string, unknown>)[key] = value;
      }
    }

    return { body, warnings };
  }

  async generate(request: ModelRequest, options: CallOptions): Promise<ModelResponse> {
    const { body, warnings } = this.#buildBody(request, false);
    const response = await httpRequest(
      joinUrl(this.#baseURL, "messages"),
      { method: "POST", headers: await this.#headers(options.headers), body: JSON.stringify(body) },
      {
        provider: PROVIDER,
        model: this.modelId,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        ...(options.fetch === undefined && this.#options.fetch === undefined
          ? {}
          : { fetch: options.fetch ?? this.#options.fetch }),
      },
    );

    const json = response.json() as AnthropicResponse;
    const content: ContentPart[] = [];

    for (const block of json.content ?? []) {
      if (block.type === "text" && typeof block.text === "string" && block.text.length > 0) {
        content.push({ type: "text", text: block.text });
      } else if (block.type === "tool_use") {
        content.push({
          type: "tool-call",
          toolCallId: block.id ?? `call_${content.length}`,
          toolName: block.name ?? "unknown",
          input: block.input ?? {},
          inputRaw: JSON.stringify(block.input ?? {}),
        });
      }
    }

    if (content.length === 0 && json.stop_reason === "refusal") {
      warnings.push({
        code: "PART_UNKNOWN",
        message: "Anthropic refused to answer this request.",
        provider: PROVIDER,
      });
    }

    return {
      content,
      finishReason: mapStopReason(json.stop_reason),
      usage: mapUsage(json.usage),
      providerMetadata: {
        [PROVIDER]: {
          ...(json.id === undefined ? {} : { id: json.id }),
          ...(json.model === undefined ? {} : { model: json.model }),
        },
      },
      raw: json,
      warnings,
      ...(response.requestId === undefined ? {} : { providerRequestId: response.requestId }),
    };
  }

  async stream(request: ModelRequest, options: CallOptions): Promise<ModelStream> {
    const { body, warnings } = this.#buildBody(request, true);
    const response = await openSseResponse({
      url: joinUrl(this.#baseURL, "messages"),
      headers: await this.#headers(options.headers),
      body: JSON.stringify(body),
      provider: PROVIDER,
      model: this.modelId,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      ...(options.fetch === undefined && this.#options.fetch === undefined
        ? {}
        : { fetch: options.fetch ?? this.#options.fetch }),
    });

    return { parts: toStreamParts(response, this.modelId, options.signal, warnings) };
  }
}

async function* toStreamParts(
  body: ReadableStream<Uint8Array>,
  model: string,
  signal: AbortSignal | undefined,
  warnings: ConversionWarning[],
): AsyncGenerator<ModelStreamPart> {
  const openCalls = new Map<number, { id: string; name: string; args: string }>();
  let usage: Usage = emptyUsage();
  let finish: FinishReason = "unknown";
  let providerMetadata: ProviderMetadata | undefined;

  try {
    for await (const event of parseSse(body, {
      provider: PROVIDER,
      model,
      ...(signal === undefined ? {} : { signal }),
    })) {
      const payload = safeJsonParse(event.data) as
        | {
            type?: string;
            index?: number;
            message?: { id?: string; model?: string; usage?: AnthropicUsage };
            content_block?: { type?: string; id?: string; name?: string };
            delta?: {
              type?: string;
              text?: string;
              partial_json?: string;
              thinking?: string;
              stop_reason?: string | null;
            };
            usage?: AnthropicUsage;
            error?: { type?: string; message?: string };
          }
        | undefined;

      if (payload === undefined) {
        warnings.push({
          code: "PART_UNKNOWN",
          message: "Skipped an unparseable Anthropic stream event.",
          provider: PROVIDER,
        });
        continue;
      }

      switch (payload.type) {
        case "message_start": {
          if (payload.message) {
            providerMetadata = {
              [PROVIDER]: {
                ...(payload.message.id === undefined ? {} : { id: payload.message.id }),
                ...(payload.message.model === undefined ? {} : { model: payload.message.model }),
              },
            };
            if (payload.message.usage) usage = mapUsage(payload.message.usage);
          }
          break;
        }
        case "content_block_start": {
          const index = payload.index ?? 0;
          if (payload.content_block?.type === "tool_use") {
            const id = payload.content_block.id ?? `call_${index}`;
            const name = payload.content_block.name ?? "unknown";
            openCalls.set(index, { id, name, args: "" });
            yield { type: "tool-call-start", toolCallId: id, toolName: name, partIndex: index };
          }
          break;
        }
        case "content_block_delta": {
          const index = payload.index ?? 0;
          const delta = payload.delta;
          if (delta?.type === "text_delta" && typeof delta.text === "string") {
            yield { type: "text-delta", delta: delta.text, partIndex: index };
          } else if (delta?.type === "thinking_delta" && typeof delta.thinking === "string") {
            yield { type: "reasoning-delta", delta: delta.thinking, partIndex: index };
          } else if (delta?.type === "input_json_delta" && typeof delta.partial_json === "string") {
            const call = openCalls.get(index);
            if (call) {
              call.args += delta.partial_json;
              yield {
                type: "tool-call-delta",
                toolCallId: call.id,
                argumentsDelta: delta.partial_json,
              };
            }
          }
          break;
        }
        case "content_block_stop": {
          const index = payload.index ?? 0;
          const call = openCalls.get(index);
          if (call) {
            yield { type: "tool-call-end", toolCallId: call.id, inputRaw: call.args };
            openCalls.delete(index);
          }
          break;
        }
        case "message_delta": {
          if (payload.delta?.stop_reason !== undefined && payload.delta.stop_reason !== null) {
            finish = mapStopReason(payload.delta.stop_reason);
          }
          if (payload.usage) {
            const merged = mapUsage(payload.usage);
            const outputTokens = merged.outputTokens ?? usage.outputTokens;
            usage = {
              ...usage,
              ...(outputTokens === undefined ? {} : { outputTokens }),
              ...(usage.inputTokens !== undefined && outputTokens !== undefined
                ? { totalTokens: usage.inputTokens + outputTokens }
                : {}),
              source: "provider",
            };
          }
          break;
        }
        case "error": {
          throw normalizeStreamError(
            new Error(payload.error?.message ?? "Anthropic stream error"),
            PROVIDER,
            model,
          );
        }
        default:
          break;
      }
    }
  } catch (error) {
    throw normalizeStreamError(error, PROVIDER, model);
  }

  for (const call of openCalls.values()) {
    yield { type: "tool-call-end", toolCallId: call.id, inputRaw: call.args };
  }

  yield {
    type: "finish",
    finishReason: finish,
    usage,
    ...(providerMetadata === undefined ? {} : { providerMetadata }),
    warnings,
  };
}

function convertMessages(request: ModelRequest): {
  messages: AnthropicMessage[];
  warnings: ConversionWarning[];
} {
  const messages: AnthropicMessage[] = [];
  const warnings: ConversionWarning[] = [];

  for (const message of request.messages) {
    if (message.role === "system") continue;
    const converted = convertMessage(message, warnings);
    if (converted.length === 0) continue;
    const last = messages[messages.length - 1];
    if (last && last.role === converted[0]?.role) {
      last.content.push(...(converted[0]?.content ?? []));
      messages.push(...converted.slice(1));
    } else {
      messages.push(...converted);
    }
  }

  return { messages, warnings };
}

function convertMessage(message: Message, warnings: ConversionWarning[]): AnthropicMessage[] {
  if (message.role === "tool") {
    const results = partsOfType(message.parts, "tool-result");
    return [
      {
        role: "user",
        content: results.map((result) => ({
          type: "tool_result" as const,
          tool_use_id: result.toolCallId,
          content: stringify(result.output),
          ...(result.isError ? { is_error: true } : {}),
        })),
      },
    ];
  }

  if (message.role === "assistant") {
    const blocks: AnthropicBlock[] = [];
    for (const part of message.parts) {
      if (part.type === "text" && part.text.length > 0)
        blocks.push({ type: "text", text: part.text });
      else if (part.type === "tool-call") {
        blocks.push({
          type: "tool_use",
          id: part.toolCallId,
          name: part.toolName,
          input: part.input ?? {},
        });
      } else if (part.type === "reasoning") {
        warnings.push({
          code: "REASONING_DROPPED",
          message: "Reasoning content was not replayed to Anthropic.",
          provider: PROVIDER,
        });
      }
    }
    if (blocks.length === 0) blocks.push({ type: "text", text: "" });
    return [{ role: "assistant", content: blocks }];
  }

  const blocks: AnthropicBlock[] = [];
  for (const part of message.parts) {
    switch (part.type) {
      case "text":
        blocks.push({ type: "text", text: part.text });
        break;
      case "image":
        blocks.push({
          type: "image",
          source:
            part.source.type === "base64"
              ? { type: "base64", media_type: part.source.mediaType, data: part.source.data }
              : { type: "url", url: part.source.url },
        });
        break;
      case "file":
      case "audio":
      case "citation":
        warnings.push({
          code: "MEDIA_UNSUPPORTED",
          message: `${part.type} parts are not supported by the Anthropic Messages API and were skipped.`,
          provider: PROVIDER,
        });
        break;
      default:
        warnings.push({
          code: "PART_UNKNOWN",
          message: `${part.type} parts are not valid in a user message and were skipped.`,
          provider: PROVIDER,
        });
        break;
    }
  }

  if (blocks.length === 0) blocks.push({ type: "text", text: "" });
  return [{ role: "user", content: blocks }];
}

function mapStopReason(reason: string | null | undefined): FinishReason {
  switch (reason) {
    case "end_turn":
    case "stop_sequence":
      return "stop";
    case "max_tokens":
      return "length";
    case "tool_use":
      return "tool-calls";
    case "refusal":
      return "content-filter";
    case null:
    case undefined:
      return "unknown";
    default:
      return "unknown";
  }
}

function mapUsage(usage: AnthropicUsage | undefined): Usage {
  if (!usage) return { source: "unavailable" };
  const out: Usage = { source: "provider" };
  if (typeof usage.input_tokens === "number") out.inputTokens = usage.input_tokens;
  if (typeof usage.output_tokens === "number") out.outputTokens = usage.output_tokens;
  if (typeof usage.input_tokens === "number" && typeof usage.output_tokens === "number") {
    out.totalTokens = usage.input_tokens + usage.output_tokens;
  }
  if (typeof usage.cache_read_input_tokens === "number") {
    out.cachedInputTokens = usage.cache_read_input_tokens;
  }
  return out;
}

function stringify(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value) ?? "null";
  } catch {
    return String(value);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
