import { InvalidRequestError } from "../../errors/index.js";
import {
  normalizeHttpError,
  normalizeStreamError,
  normalizeStreamErrorPayload,
} from "../../errors/normalize.js";
import { httpRequest, joinUrl, safeJsonParse } from "../../kit/http.js";
import { openSseResponse, parseSse } from "../../kit/sse.js";
import {
  applyProviderOptions,
  assertBrowserCredentialPolicy,
  callTransportOptions,
  jsonSchemaName,
  outputPrompt,
  parseToolArguments,
  resolveAuthHeaders,
  resolveBaseURL,
  resolveInstructions,
  stringifyJson,
  type CredentialConfig,
} from "../../kit/provider.js";
import { noopLogger } from "../../logging.js";
import { messageText, partsOfType } from "../../model/parts.js";
import {
  emptyUsage,
  type ContentPart,
  type ConversionWarning,
  type FinishReason,
  type Message,
  type ModelCapabilities,
  type ProviderMetadata,
  type Usage,
} from "../../model/types.js";
import { OPENAI_CAPABILITIES } from "../../capabilities.js";
import { unknownCapabilities } from "../../model/types.js";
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

export interface OpenAIProviderOptions extends CredentialConfig {
  organization?: string;
  project?: string;
}

const PROVIDER = "openai";
const DEFAULT_BASE_URL = "https://api.openai.com/v1";
const BROWSER_ACCESS: BrowserAccess = "proxy-required";

type OpenAIContentPart =
  { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };

interface OpenAIMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | OpenAIContentPart[] | null;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
  tool_call_id?: string;
}

interface OpenAIRequest {
  model: string;
  messages: OpenAIMessage[];
  stream?: boolean;
  stream_options?: { include_usage: boolean };
  temperature?: number;
  top_p?: number;
  max_completion_tokens?: number;
  stop?: string[];
  seed?: number;
  tools?: Array<{
    type: "function";
    function: { name: string; description: string; parameters: Record<string, unknown> };
  }>;
  tool_choice?: "auto" | "none" | "required" | { type: "function"; function: { name: string } };
  response_format?:
    | { type: "json_object" }
    | {
        type: "json_schema";
        json_schema: { name: string; schema: Record<string, unknown>; strict?: boolean };
      };
}

interface OpenAIUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number };
  completion_tokens_details?: { reasoning_tokens?: number };
}

interface OpenAIChoice {
  message?: {
    content?: string | null;
    reasoning_content?: string | null;
    tool_calls?: Array<{
      id?: string;
      function?: { name?: string; arguments?: string };
    }>;
  };
  finish_reason?: string | null;
}

interface OpenAIResponse {
  id?: string;
  model?: string;
  created?: number;
  system_fingerprint?: string;
  choices?: OpenAIChoice[];
  usage?: OpenAIUsage;
}

export function openai(options: OpenAIProviderOptions = {}): ProviderAdapter {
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
    listModels: () => Object.keys(OPENAI_CAPABILITIES),
    model(modelId: string): LanguageModel {
      return new OpenAIChatModel(modelId, baseURL, options);
    },
  };
}

class OpenAIChatModel implements LanguageModel {
  readonly providerId = PROVIDER;
  readonly browserAccess = BROWSER_ACCESS;
  readonly modelId: string;
  readonly capabilities: ModelCapabilities;
  readonly #baseURL: string;
  readonly #options: OpenAIProviderOptions;

  constructor(modelId: string, baseURL: string, options: OpenAIProviderOptions) {
    this.modelId = modelId;
    this.#baseURL = baseURL;
    this.#options = options;
    this.capabilities = OPENAI_CAPABILITIES[modelId] ?? unknownCapabilities();
  }

  async #headers(requestHeaders?: Record<string, string>): Promise<Record<string, string>> {
    const extra: Record<string, string> = {
      "content-type": "application/json",
      ...this.#options.headers,
      ...requestHeaders,
    };
    if (this.#options.organization) extra["openai-organization"] = this.#options.organization;
    if (this.#options.project) extra["openai-project"] = this.#options.project;
    return resolveAuthHeaders(
      PROVIDER,
      this.#options,
      { header: "authorization", prefix: "Bearer " },
      extra,
    );
  }

  #buildBody(
    request: ModelRequest,
    stream: boolean,
  ): { body: OpenAIRequest; warnings: ConversionWarning[] } {
    const { messages, warnings } = convertMessages(request);
    const body: OpenAIRequest = { model: this.modelId, messages };

    if (stream) {
      body.stream = true;
      body.stream_options = { include_usage: true };
    }

    const params = request.params ?? {};
    if (params.temperature !== undefined) body.temperature = params.temperature;
    if (params.topP !== undefined) body.top_p = params.topP;
    if (params.maxOutputTokens !== undefined) body.max_completion_tokens = params.maxOutputTokens;
    if (params.stop !== undefined) body.stop = params.stop;
    if (params.seed !== undefined) body.seed = params.seed;
    if (params.topK !== undefined) {
      warnings.push({
        code: "PARAM_UNSUPPORTED",
        message: "OpenAI does not support topK; it was not sent.",
        provider: PROVIDER,
      });
    }

    if (request.tools && request.tools.length > 0) {
      body.tools = request.tools.map((tool) => ({
        type: "function",
        function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
      }));
      const choice = request.toolChoice;
      if (choice === "auto" || choice === "none" || choice === "required")
        body.tool_choice = choice;
      else if (choice) body.tool_choice = { type: "function", function: { name: choice.toolName } };
    } else if (request.toolChoice === "required") {
      throw new InvalidRequestError({
        message: "toolChoice 'required' was set without any tools.",
        provider: PROVIDER,
      });
    }

    if (request.output) {
      const spec = request.output;
      if (spec.mode === "native" && spec.jsonSchema) {
        body.response_format = {
          type: "json_schema",
          json_schema: {
            name: jsonSchemaName(spec, "output"),
            schema: spec.jsonSchema,
            strict: spec.strict,
          },
        };
      } else if (spec.mode === "json-mode") {
        body.response_format = { type: "json_object" };
        appendSystem(body, outputPrompt(spec));
      } else {
        appendSystem(body, outputPrompt(spec));
      }
    }

    applyProviderOptions(body, request.providerOptions, PROVIDER);

    return { body, warnings };
  }

  async generate(request: ModelRequest, options: CallOptions): Promise<ModelResponse> {
    const { body, warnings } = this.#buildBody(request, false);
    const url = joinUrl(this.#baseURL, "chat/completions");
    const response = await httpRequest(
      url,
      { method: "POST", headers: await this.#headers(options.headers), body: JSON.stringify(body) },
      callTransportOptions(PROVIDER, this.modelId, options, this.#options.fetch),
    );

    const json = response.json() as OpenAIResponse;
    const choice = json.choices?.[0];
    if (!choice) {
      throw normalizeHttpError({
        status: 502,
        provider: PROVIDER,
        model: this.modelId,
        message: "OpenAI returned a response without choices.",
      });
    }

    const content: ContentPart[] = [];
    const reasoning = choice.message?.reasoning_content;
    if (typeof reasoning === "string" && reasoning.length > 0) {
      content.push({ type: "reasoning", text: reasoning });
    }
    const text = choice.message?.content;
    if (typeof text === "string" && text.length > 0) content.push({ type: "text", text });

    for (const call of choice.message?.tool_calls ?? []) {
      const raw = call.function?.arguments ?? "";
      content.push({
        type: "tool-call",
        toolCallId: call.id ?? `call_${content.length}`,
        toolName: call.function?.name ?? "unknown",
        input: parseToolArguments(raw),
        inputRaw: raw,
      });
    }

    return {
      content,
      finishReason: mapFinishReason(choice.finish_reason),
      usage: mapUsage(json.usage),
      providerMetadata: {
        [PROVIDER]: {
          ...(json.id === undefined ? {} : { id: json.id }),
          ...(json.model === undefined ? {} : { model: json.model }),
          ...(json.created === undefined ? {} : { created: json.created }),
          ...(json.system_fingerprint === undefined
            ? {}
            : { systemFingerprint: json.system_fingerprint }),
        },
      },
      raw: json,
      warnings,
      ...(response.requestId === undefined ? {} : { providerRequestId: response.requestId }),
    };
  }

  async stream(request: ModelRequest, options: CallOptions): Promise<ModelStream> {
    const { body, warnings } = this.#buildBody(request, true);
    const url = joinUrl(this.#baseURL, "chat/completions");
    const response = await openSseResponse({
      url,
      headers: await this.#headers(options.headers),
      body: JSON.stringify(body),
      ...callTransportOptions(PROVIDER, this.modelId, options, this.#options.fetch),
    });

    return {
      parts: toStreamParts(response, this.modelId, options.signal, warnings),
    };
  }
}

interface OpenToolCall {
  index: number;
  id: string;
  name: string;
  args: string;
  started: boolean;
}

function assembleFragment(current: string, incoming: string): string {
  if (current.length === 0) return incoming;
  if (incoming === current) return current;
  if (incoming.startsWith(current)) return incoming;
  return current + incoming;
}

async function* toStreamParts(
  body: ReadableStream<Uint8Array>,
  model: string,
  signal: AbortSignal | undefined,
  warnings: ConversionWarning[],
): AsyncGenerator<ModelStreamPart> {
  const textIndex = 0;
  const reasoningIndex = 1;
  const toolBase = 2;
  // OpenAI streams a tool call across chunks: the name and id may arrive in
  // pieces (or a later chunk than the first), so both are assembled before
  // emitting `tool-call-start`.
  const openCalls = new Map<number, OpenToolCall>();
  let usage: Usage = emptyUsage();
  let finish: FinishReason = "unknown";
  let providerMetadata: ProviderMetadata | undefined;
  let sawFinish = false;

  try {
    for await (const event of parseSse(body, {
      provider: PROVIDER,
      model,
      ...(signal === undefined ? {} : { signal }),
    })) {
      if (event.data === "[DONE]") break;
      const chunk = safeJsonParse(event.data) as
        | {
            id?: string;
            model?: string;
            error?: { message?: unknown; type?: unknown; code?: unknown; status?: unknown };
            choices?: Array<{
              delta?: {
                content?: string | null;
                reasoning_content?: string | null;
                tool_calls?: Array<{
                  index?: number;
                  id?: string;
                  function?: { name?: string; arguments?: string };
                }>;
              };
              finish_reason?: string | null;
            }>;
            usage?: OpenAIUsage;
            system_fingerprint?: string;
          }
        | undefined;
      if (chunk === undefined) {
        warnings.push({
          code: "PART_UNKNOWN",
          message: "Skipped an unparseable OpenAI stream chunk.",
          provider: PROVIDER,
        });
        continue;
      }
      if (chunk.error) {
        throw normalizeStreamErrorPayload(chunk.error, PROVIDER, model);
      }

      if (chunk.id !== undefined || chunk.system_fingerprint !== undefined) {
        providerMetadata = {
          [PROVIDER]: {
            ...(chunk.id === undefined ? {} : { id: chunk.id }),
            ...(chunk.model === undefined ? {} : { model: chunk.model }),
            ...(chunk.system_fingerprint === undefined
              ? {}
              : { systemFingerprint: chunk.system_fingerprint }),
          },
        };
      }
      if (chunk.usage) usage = mapUsage(chunk.usage);

      const choice = chunk.choices?.[0];
      if (!choice) continue;

      const delta = choice.delta;
      if (typeof delta?.content === "string" && delta.content.length > 0) {
        yield { type: "text-delta", delta: delta.content, partIndex: textIndex };
      }
      if (typeof delta?.reasoning_content === "string" && delta.reasoning_content.length > 0) {
        yield {
          type: "reasoning-delta",
          delta: delta.reasoning_content,
          partIndex: reasoningIndex,
        };
      }

      for (const toolDelta of delta?.tool_calls ?? []) {
        const index = toolDelta.index ?? 0;
        let open = openCalls.get(index);
        if (!open) {
          open = { index, id: "", name: "", args: "", started: false };
          openCalls.set(index, open);
        }

        if (!open.started) {
          if (typeof toolDelta.id === "string" && toolDelta.id.length > 0) {
            open.id = assembleFragment(open.id, toolDelta.id);
          }
          if (typeof toolDelta.function?.name === "string" && toolDelta.function.name.length > 0) {
            open.name = assembleFragment(open.name, toolDelta.function.name);
          }
        }

        const deltaText = toolDelta.function?.arguments;
        if (typeof deltaText === "string" && deltaText.length > 0) {
          open.args += deltaText;
          if (!open.started && open.name.length > 0) {
            open.started = true;
            open.id = open.id || `call_${index}`;
            yield {
              type: "tool-call-start",
              toolCallId: open.id,
              toolName: open.name,
              partIndex: toolBase + index,
            };
            yield { type: "tool-call-delta", toolCallId: open.id, argumentsDelta: open.args };
          } else if (open.started) {
            yield { type: "tool-call-delta", toolCallId: open.id, argumentsDelta: deltaText };
          }
        }
      }

      if (choice.finish_reason !== undefined && choice.finish_reason !== null) {
        finish = mapFinishReason(choice.finish_reason);
        sawFinish = true;
      }
    }
  } catch (error) {
    throw normalizeStreamError(error, PROVIDER, model);
  }

  if (signal?.aborted) return;

  for (const call of openCalls.values()) {
    if (!call.started) {
      call.started = true;
      call.id = call.id || `call_${call.index}`;
      call.name = call.name || "unknown";
      yield {
        type: "tool-call-start",
        toolCallId: call.id,
        toolName: call.name,
        partIndex: toolBase + call.index,
      };
      if (call.args.length > 0) {
        yield { type: "tool-call-delta", toolCallId: call.id, argumentsDelta: call.args };
      }
    }
    yield { type: "tool-call-end", toolCallId: call.id, inputRaw: call.args };
  }

  yield {
    type: "finish",
    finishReason: sawFinish ? finish : openCalls.size > 0 ? "tool-calls" : finish,
    usage,
    ...(providerMetadata === undefined ? {} : { providerMetadata }),
    warnings,
  };
}

function convertMessages(request: ModelRequest): {
  messages: OpenAIMessage[];
  warnings: ConversionWarning[];
} {
  const messages: OpenAIMessage[] = [];
  const warnings: ConversionWarning[] = [];

  const instructions = resolveInstructions(request);
  if (instructions) {
    messages.push({ role: "system", content: instructions });
  }

  for (const message of request.messages) {
    if (message.role === "system") continue;
    messages.push(...convertMessage(message, warnings));
  }

  return { messages, warnings };
}

function convertMessage(message: Message, warnings: ConversionWarning[]): OpenAIMessage[] {
  if (message.role === "tool") {
    const results = partsOfType(message.parts, "tool-result");
    return results.map((result) => ({
      role: "tool" as const,
      tool_call_id: result.toolCallId,
      content: stringifyJson(result.output),
    }));
  }

  if (message.role === "assistant") {
    const calls = partsOfType(message.parts, "tool-call");
    const text = messageText(message.parts);
    for (const part of message.parts) {
      if (part.type === "reasoning" && part.text.length > 0) {
        warnings.push({
          code: "REASONING_DROPPED",
          message:
            "Reasoning content was not sent back to OpenAI (chat completions does not accept it).",
          provider: PROVIDER,
        });
      }
    }
    return [
      {
        role: "assistant",
        content: text.length > 0 ? text : null,
        ...(calls.length === 0
          ? {}
          : {
              tool_calls: calls.map((call) => ({
                id: call.toolCallId,
                type: "function" as const,
                function: {
                  name: call.toolName,
                  arguments: call.inputRaw ?? stringifyJson(call.input),
                },
              })),
            }),
      },
    ];
  }

  const parts: OpenAIContentPart[] = [];
  for (const part of message.parts) {
    switch (part.type) {
      case "text":
        parts.push({ type: "text", text: part.text });
        break;
      case "image":
        parts.push({ type: "image_url", image_url: { url: mediaUrl(part.source) } });
        break;
      case "file":
      case "audio":
      case "citation":
        warnings.push({
          code: "MEDIA_UNSUPPORTED",
          message: `${part.type} parts are not sent to OpenAI chat completions and were skipped.`,
          provider: PROVIDER,
        });
        break;
      case "tool-call":
      case "tool-result":
      case "reasoning":
      case "custom":
        warnings.push({
          code: "PART_UNKNOWN",
          message: `${part.type} parts are not valid in a ${message.role} message and were skipped.`,
          provider: PROVIDER,
        });
        break;
    }
  }

  const onlyText = parts.every((part) => part.type === "text");
  return [
    {
      role: "user",
      content: onlyText ? parts.map((part) => (part as { text: string }).text).join("") : parts,
    },
  ];
}

function mediaUrl(
  source: { type: "url"; url: string } | { type: "base64"; data: string; mediaType: string },
): string {
  return source.type === "url" ? source.url : `data:${source.mediaType};base64,${source.data}`;
}

function appendSystem(body: OpenAIRequest, prompt: string | undefined): void {
  if (!prompt) return;
  const existing = body.messages[0];
  if (existing?.role === "system" && typeof existing.content === "string") {
    existing.content = `${existing.content}\n\n${prompt}`;
  } else {
    body.messages.unshift({ role: "system", content: prompt });
  }
}

function mapFinishReason(reason: string | null | undefined): FinishReason {
  switch (reason) {
    case "stop":
      return "stop";
    case "length":
      return "length";
    case "tool_calls":
    case "function_call":
      return "tool-calls";
    case "content_filter":
      return "content-filter";
    case null:
    case undefined:
      return "unknown";
    default:
      return "unknown";
  }
}

function mapUsage(usage: OpenAIUsage | undefined): Usage {
  if (!usage) return { source: "unavailable" };
  const out: Usage = { source: "provider" };
  if (typeof usage.prompt_tokens === "number") out.inputTokens = usage.prompt_tokens;
  if (typeof usage.completion_tokens === "number") out.outputTokens = usage.completion_tokens;
  if (typeof usage.total_tokens === "number") out.totalTokens = usage.total_tokens;
  const cached = usage.prompt_tokens_details?.cached_tokens;
  if (typeof cached === "number") out.cachedInputTokens = cached;
  const reasoning = usage.completion_tokens_details?.reasoning_tokens;
  if (typeof reasoning === "number") out.reasoningTokens = reasoning;
  return out;
}
