import type { LyrionixError } from "../errors/index.js";
import type { Logger } from "../logging.js";
import type { JsonSchema } from "../standard-schema.js";
import type {
  ContentPart,
  ConversionWarning,
  FinishReason,
  Message,
  ModelCapabilities,
  ModelId,
  ModelRef,
  ProviderId,
  ProviderMetadata,
  Usage,
} from "../model/types.js";

export type BrowserAccess = "direct" | "header-gated" | "proxy-required";

export interface CallOptions {
  signal?: AbortSignal;
  fetch?: typeof fetch;
  headers?: Record<string, string>;
  requestId?: string;
  logger?: Logger;
}

export interface ModelParams {
  temperature?: number;
  maxOutputTokens?: number;
  topP?: number;
  topK?: number;
  stop?: string[];
  seed?: number;
}

export type ToolChoice = "auto" | "none" | "required" | { toolName: string };

export interface ToolDefinitionForModel {
  name: string;
  description: string;
  inputSchema: JsonSchema;
}

export interface OutputSpecForModel {
  name?: string;
  description?: string;
  jsonSchema?: JsonSchema;
  mode: "native" | "json-mode" | "prompt";
  strict: boolean;
}

export interface ModelRequest {
  model: ModelId;
  messages: Message[];
  /** Hoisted system instructions; providers with a dedicated field use it. */
  instructions?: string[];
  tools?: ToolDefinitionForModel[];
  toolChoice?: ToolChoice;
  output?: OutputSpecForModel;
  params?: ModelParams;
  /** Namespaced provider options passed through untouched. */
  providerOptions?: ProviderMetadata;
}

export interface ModelResponse {
  content: ContentPart[];
  finishReason: FinishReason;
  usage: Usage;
  providerMetadata?: ProviderMetadata;
  /** Original provider payload for diagnostics. Never logged by default. */
  raw?: unknown;
  warnings?: ConversionWarning[];
  providerRequestId?: string;
}

export type ModelStreamPart =
  | { type: "text-delta"; delta: string; partIndex: number }
  | { type: "reasoning-delta"; delta: string; partIndex: number; signature?: string }
  | { type: "tool-call-start"; toolCallId: string; toolName: string; partIndex: number }
  | { type: "tool-call-delta"; toolCallId: string; argumentsDelta: string }
  | { type: "tool-call-end"; toolCallId: string; inputRaw: string }
  | {
      type: "finish";
      finishReason: FinishReason;
      usage: Usage;
      providerMetadata?: ProviderMetadata;
      providerRequestId?: string;
      warnings?: ConversionWarning[];
    }
  | { type: "provider-error"; error: LyrionixError };

export interface ModelStream {
  parts: AsyncIterable<ModelStreamPart>;
}

/**
 * The low-level provider contract. Adapters translate wire format ↔ normalized
 * types only: they never retry, execute tools, persist, or stream-frame.
 */
export interface LanguageModel {
  readonly providerId: ProviderId;
  readonly modelId: ModelId;
  readonly capabilities: ModelCapabilities;
  readonly browserAccess: BrowserAccess;
  generate(request: ModelRequest, options: CallOptions): Promise<ModelResponse>;
  stream(request: ModelRequest, options: CallOptions): Promise<ModelStream>;
}

export interface ProviderAdapter {
  readonly providerId: ProviderId;
  readonly browserAccess: BrowserAccess;
  /** Curated model ids this adapter ships capability data for. */
  listModels(): ModelId[];
  model(modelId: ModelId): LanguageModel;
}

export type ModelSelector = ModelId | ModelRef;

export function parseModelRef(selector: ModelSelector): ModelRef {
  if (typeof selector !== "string") return selector;
  const separator = selector.indexOf("/");
  if (separator <= 0 || separator === selector.length - 1) {
    throw new Error(
      `Invalid model reference "${selector}". Use "provider/model" (for example "openai/gpt-4.1") or the object form { provider, model }.`,
    );
  }
  return { provider: selector.slice(0, separator), model: selector.slice(separator + 1) };
}

export function formatModelRef(ref: ModelRef): string {
  return `${ref.provider}/${ref.model}`;
}
