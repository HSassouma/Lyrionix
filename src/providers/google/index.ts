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
  isRecord,
  outputPrompt,
  resolveAuthHeaders,
  resolveBaseURL,
  resolveInstructions,
  type CredentialConfig,
} from "../../kit/provider.js";
import { noopLogger } from "../../logging.js";
import { partsOfType } from "../../model/parts.js";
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
import { GOOGLE_CAPABILITIES } from "../../capabilities.js";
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

export interface GoogleProviderOptions extends CredentialConfig {
  /** Defaults to `v1beta`. */
  apiVersion?: string;
}

const PROVIDER = "google";
const DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
const BROWSER_ACCESS: BrowserAccess = "direct";

type GeminiPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } }
  | { fileData: { mimeType: string; fileUri: string } }
  | { functionCall: { name: string; args: Record<string, unknown> } }
  | { functionResponse: { name: string; response: Record<string, unknown> } };

interface GeminiContent {
  role: "user" | "model";
  parts: GeminiPart[];
}

interface GeminiRequest {
  contents: GeminiContent[];
  systemInstruction?: { parts: Array<{ text: string }> };
  generationConfig?: {
    temperature?: number;
    topP?: number;
    topK?: number;
    maxOutputTokens?: number;
    stopSequences?: string[];
    responseMimeType?: string;
    responseJsonSchema?: Record<string, unknown>;
  };
  tools?: Array<{
    functionDeclarations: Array<{
      name: string;
      description: string;
      parametersJsonSchema: Record<string, unknown>;
    }>;
  }>;
  toolConfig?: {
    functionCallingConfig: { mode: "AUTO" | "ANY" | "NONE"; allowedFunctionNames?: string[] };
  };
}

interface GeminiUsage {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  totalTokenCount?: number;
  cachedContentTokenCount?: number;
  thoughtsTokenCount?: number;
}

interface GeminiResponse {
  candidates?: Array<{
    content?: {
      role?: string;
      parts?: Array<{
        text?: string;
        thought?: boolean;
        thoughtSignature?: string;
        functionCall?: { id?: string; name?: string; args?: Record<string, unknown> };
      }>;
    };
    finishReason?: string;
  }>;
  error?: { code?: unknown; message?: unknown; status?: unknown };
  usageMetadata?: GeminiUsage;
  promptFeedback?: { blockReason?: string };
  modelVersion?: string;
  responseId?: string;
}

export function google(options: GoogleProviderOptions = {}): ProviderAdapter {
  assertBrowserCredentialPolicy({
    provider: PROVIDER,
    browserAccess: BROWSER_ACCESS,
    staticKey: options.apiKey,
    allowBrowserCredentials: options.allowBrowserCredentials,
    logger: noopLogger,
  });

  const fallbackBaseURL = options.apiVersion
    ? `https://generativelanguage.googleapis.com/${options.apiVersion.replace(/^\/+|\/+$/g, "")}`
    : DEFAULT_BASE_URL;
  const baseURL = resolveBaseURL(options, fallbackBaseURL);

  return {
    providerId: PROVIDER,
    browserAccess: BROWSER_ACCESS,
    listModels: () => Object.keys(GOOGLE_CAPABILITIES),
    model(modelId: string): LanguageModel {
      return new GeminiModel(modelId, baseURL, options);
    },
  };
}

class GeminiModel implements LanguageModel {
  readonly providerId = PROVIDER;
  readonly browserAccess = BROWSER_ACCESS;
  readonly modelId: string;
  readonly capabilities: ModelCapabilities;
  readonly #baseURL: string;
  readonly #options: GoogleProviderOptions;

  constructor(modelId: string, baseURL: string, options: GoogleProviderOptions) {
    this.modelId = modelId;
    this.#baseURL = baseURL;
    this.#options = options;
    this.capabilities = GOOGLE_CAPABILITIES[modelId] ?? unknownCapabilities();
  }

  async #headers(requestHeaders?: Record<string, string>): Promise<Record<string, string>> {
    return resolveAuthHeaders(
      PROVIDER,
      this.#options,
      { header: "x-goog-api-key" },
      { "content-type": "application/json", ...this.#options.headers, ...requestHeaders },
    );
  }

  #buildBody(request: ModelRequest): { body: GeminiRequest; warnings: ConversionWarning[] } {
    const { contents, warnings } = convertMessages(request);
    const params = request.params ?? {};
    const body: GeminiRequest = { contents };

    const system = resolveInstructions(request);
    if (system) body.systemInstruction = { parts: [{ text: system }] };

    const config: NonNullable<GeminiRequest["generationConfig"]> = {};
    if (params.temperature !== undefined) config.temperature = params.temperature;
    if (params.topP !== undefined) config.topP = params.topP;
    if (params.topK !== undefined) config.topK = params.topK;
    if (params.maxOutputTokens !== undefined) config.maxOutputTokens = params.maxOutputTokens;
    if (params.stop !== undefined) config.stopSequences = params.stop;
    if (params.seed !== undefined) {
      warnings.push({
        code: "PARAM_UNSUPPORTED",
        message: "Gemini does not support seed; it was not sent.",
        provider: PROVIDER,
      });
    }

    if (request.output) {
      const spec = request.output;
      if (spec.mode === "native" && spec.jsonSchema) {
        config.responseMimeType = "application/json";
        config.responseJsonSchema = spec.jsonSchema;
      } else {
        if (spec.mode === "json-mode") {
          config.responseMimeType = "application/json";
        }
        const prompt = outputPrompt(spec);
        if (prompt) {
          body.systemInstruction = body.systemInstruction
            ? { parts: [{ text: `${body.systemInstruction.parts[0]?.text ?? ""}\n\n${prompt}` }] }
            : { parts: [{ text: prompt }] };
        }
      }
    }

    if (Object.keys(config).length > 0) body.generationConfig = config;

    if (request.tools && request.tools.length > 0) {
      body.tools = [
        {
          functionDeclarations: request.tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            parametersJsonSchema: tool.inputSchema,
          })),
        },
      ];
      const choice = request.toolChoice;
      if (choice === "none") body.toolConfig = { functionCallingConfig: { mode: "NONE" } };
      else if (choice === "required") body.toolConfig = { functionCallingConfig: { mode: "ANY" } };
      else if (choice && typeof choice === "object") {
        body.toolConfig = {
          functionCallingConfig: { mode: "ANY", allowedFunctionNames: [choice.toolName] },
        };
      }
    } else if (request.toolChoice === "required") {
      throw new InvalidRequestError({
        message: "toolChoice 'required' was set without any tools.",
        provider: PROVIDER,
      });
    }

    applyProviderOptions(body, request.providerOptions, PROVIDER);

    return { body, warnings };
  }

  #url(method: "generateContent" | "streamGenerateContent"): string {
    const base = joinUrl(this.#baseURL, `models/${encodeURIComponent(this.modelId)}:${method}`);
    return method === "streamGenerateContent" ? `${base}?alt=sse` : base;
  }

  async generate(request: ModelRequest, options: CallOptions): Promise<ModelResponse> {
    const { body, warnings } = this.#buildBody(request);
    const response = await httpRequest(
      this.#url("generateContent"),
      { method: "POST", headers: await this.#headers(options.headers), body: JSON.stringify(body) },
      callTransportOptions(PROVIDER, this.modelId, options, this.#options.fetch),
    );

    const json = response.json() as GeminiResponse;
    const candidate = json.candidates?.[0];
    if (!candidate) {
      const blocked = json.promptFeedback?.blockReason;
      throw normalizeHttpError({
        status: 400,
        provider: PROVIDER,
        model: this.modelId,
        message: blocked
          ? `Gemini blocked the prompt (${blocked}).`
          : "Gemini returned a response without candidates.",
      });
    }

    const content: ContentPart[] = [];
    for (const part of candidate.content?.parts ?? []) {
      if (typeof part.text === "string" && part.text.length > 0) {
        if (part.thought) {
          content.push({
            type: "reasoning",
            text: part.text,
            ...(typeof part.thoughtSignature === "string"
              ? { signature: part.thoughtSignature }
              : {}),
          });
        } else {
          content.push({ type: "text", text: part.text });
        }
      } else if (part.functionCall) {
        const raw = JSON.stringify(part.functionCall.args ?? {});
        content.push({
          type: "tool-call",
          toolCallId: part.functionCall.id ?? `call_${content.length}`,
          toolName: part.functionCall.name ?? "unknown",
          input: part.functionCall.args ?? {},
          inputRaw: raw,
        });
      }
    }

    return {
      content,
      finishReason: mapFinishReason(candidate.finishReason),
      usage: mapUsage(json.usageMetadata),
      providerMetadata: {
        [PROVIDER]: {
          ...(json.responseId === undefined ? {} : { id: json.responseId }),
          ...(json.modelVersion === undefined ? {} : { model: json.modelVersion }),
        },
      },
      raw: json,
      warnings,
      ...(response.requestId === undefined ? {} : { providerRequestId: response.requestId }),
    };
  }

  async stream(request: ModelRequest, options: CallOptions): Promise<ModelStream> {
    const { body, warnings } = this.#buildBody(request);
    const response = await openSseResponse({
      url: this.#url("streamGenerateContent"),
      headers: await this.#headers(options.headers),
      body: JSON.stringify(body),
      ...callTransportOptions(PROVIDER, this.modelId, options, this.#options.fetch),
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
  let usage: Usage = emptyUsage();
  let finish: FinishReason = "unknown";
  let providerMetadata: ProviderMetadata | undefined;
  let toolCounter = 0;
  const textIndex = 0;
  const reasoningIndex = 1;
  const toolBase = 2;

  try {
    for await (const event of parseSse(body, {
      provider: PROVIDER,
      model,
      ...(signal === undefined ? {} : { signal }),
    })) {
      const chunk = safeJsonParse(event.data) as GeminiResponse | undefined;
      if (chunk === undefined) {
        warnings.push({
          code: "PART_UNKNOWN",
          message: "Skipped an unparseable Gemini stream chunk.",
          provider: PROVIDER,
        });
        continue;
      }
      if (chunk.error) {
        throw normalizeStreamErrorPayload(chunk.error, PROVIDER, model);
      }

      if (chunk.usageMetadata) usage = mapUsage(chunk.usageMetadata);
      if (chunk.responseId !== undefined || chunk.modelVersion !== undefined) {
        providerMetadata = {
          [PROVIDER]: {
            ...(chunk.responseId === undefined ? {} : { id: chunk.responseId }),
            ...(chunk.modelVersion === undefined ? {} : { model: chunk.modelVersion }),
          },
        };
      }

      const candidate = chunk.candidates?.[0];
      if (!candidate) {
        const blocked = chunk.promptFeedback?.blockReason;
        if (blocked) {
          throw normalizeHttpError({
            status: 400,
            provider: PROVIDER,
            model,
            message: `Gemini blocked the prompt (${blocked}).`,
          });
        }
        continue;
      }

      for (const part of candidate.content?.parts ?? []) {
        if (typeof part.text === "string" && part.text.length > 0) {
          if (part.thought) {
            yield {
              type: "reasoning-delta",
              delta: part.text,
              partIndex: reasoningIndex,
              ...(typeof part.thoughtSignature === "string"
                ? { signature: part.thoughtSignature }
                : {}),
            };
          } else {
            yield { type: "text-delta", delta: part.text, partIndex: textIndex };
          }
        } else if (part.functionCall) {
          const id = part.functionCall.id ?? `call_${toolCounter}`;
          const partIndex = toolBase + toolCounter;
          toolCounter += 1;
          const args = JSON.stringify(part.functionCall.args ?? {});
          yield {
            type: "tool-call-start",
            toolCallId: id,
            toolName: part.functionCall.name ?? "unknown",
            partIndex,
          };
          yield { type: "tool-call-delta", toolCallId: id, argumentsDelta: args };
          yield { type: "tool-call-end", toolCallId: id, inputRaw: args };
        }
      }

      if (candidate.finishReason !== undefined) finish = mapFinishReason(candidate.finishReason);
    }
  } catch (error) {
    throw normalizeStreamError(error, PROVIDER, model);
  }

  if (signal?.aborted) return;

  yield {
    type: "finish",
    finishReason: finish,
    usage,
    ...(providerMetadata === undefined ? {} : { providerMetadata }),
    warnings,
  };
}

function convertMessages(request: ModelRequest): {
  contents: GeminiContent[];
  warnings: ConversionWarning[];
} {
  const contents: GeminiContent[] = [];
  const warnings: ConversionWarning[] = [];

  for (const message of request.messages) {
    if (message.role === "system") continue;
    const converted = convertMessage(message, warnings);
    if (converted.length === 0) continue;
    const last = contents[contents.length - 1];
    if (last && last.role === converted[0]?.role) {
      last.parts.push(...(converted[0]?.parts ?? []));
      contents.push(...converted.slice(1));
    } else {
      contents.push(...converted);
    }
  }

  return { contents, warnings };
}

function convertMessage(message: Message, warnings: ConversionWarning[]): GeminiContent[] {
  if (message.role === "tool") {
    const results = partsOfType(message.parts, "tool-result");
    return [
      {
        role: "user",
        parts: results.map((result) => ({
          functionResponse: {
            name: result.toolName,
            response: isRecord(result.output) ? result.output : { result: result.output },
          },
        })),
      },
    ];
  }

  if (message.role === "assistant") {
    const parts: GeminiPart[] = [];
    for (const part of message.parts) {
      if (part.type === "text" && part.text.length > 0) parts.push({ text: part.text });
      else if (part.type === "tool-call") {
        parts.push({
          functionCall: {
            name: part.toolName,
            args: isRecord(part.input) ? part.input : {},
          },
        });
      } else if (part.type === "reasoning") {
        warnings.push({
          code: "REASONING_DROPPED",
          message: "Reasoning content was not replayed to Gemini.",
          provider: PROVIDER,
        });
      }
    }
    if (parts.length === 0) parts.push({ text: "" });
    return [{ role: "model", parts }];
  }

  const parts: GeminiPart[] = [];
  for (const part of message.parts) {
    switch (part.type) {
      case "text":
        parts.push({ text: part.text });
        break;
      case "image":
      case "file":
      case "audio":
        parts.push(
          part.source.type === "base64"
            ? { inlineData: { mimeType: part.source.mediaType, data: part.source.data } }
            : { fileData: { mimeType: part.mediaType, fileUri: part.source.url } },
        );
        break;
      case "citation":
        warnings.push({
          code: "MEDIA_UNSUPPORTED",
          message: "citation parts are not sent to Gemini and were skipped.",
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

  if (parts.length === 0) parts.push({ text: "" });
  return [{ role: "user", parts }];
}

function mapFinishReason(reason: string | undefined): FinishReason {
  switch (reason) {
    case "STOP":
      return "stop";
    case "MAX_TOKENS":
      return "length";
    case "SAFETY":
    case "RECITATION":
    case "BLOCKLIST":
    case "PROHIBITED_CONTENT":
    case "SPII":
      return "content-filter";
    case "MALFORMED_FUNCTION_CALL":
      return "error";
    case undefined:
      return "unknown";
    default:
      return "unknown";
  }
}

function mapUsage(usage: GeminiUsage | undefined): Usage {
  if (!usage) return { source: "unavailable" };
  const out: Usage = { source: "provider" };
  if (typeof usage.promptTokenCount === "number") out.inputTokens = usage.promptTokenCount;
  if (typeof usage.candidatesTokenCount === "number") out.outputTokens = usage.candidatesTokenCount;
  if (typeof usage.totalTokenCount === "number") out.totalTokens = usage.totalTokenCount;
  if (typeof usage.cachedContentTokenCount === "number") {
    out.cachedInputTokens = usage.cachedContentTokenCount;
  }
  if (typeof usage.thoughtsTokenCount === "number") out.reasoningTokens = usage.thoughtsTokenCount;
  return out;
}
