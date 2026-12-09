/**
 * The portable message/conversation data model.
 *
 * These types are persisted and exported, so they carry a `formatVersion` and
 * contain only JSON-representable values. They are deliberately broader than
 * what any single provider supports: adapters fill the parts they can express
 * and report the rest as conversion warnings.
 */

export type ProviderId = string;
export type ModelId = string;

/** Canonical model reference. The string sugar `'openai/<model>'` splits on the first `/`. */
export interface ModelRef {
  provider: ProviderId;
  model: ModelId;
}

export type MessageRole = "system" | "user" | "assistant" | "tool";

/**
 * - `complete`: generation finished normally.
 * - `incomplete`: interrupted but recoverable (partial content retained).
 * - `failed`: provider/SDK error; excluded from history by default.
 * - `cancelled`: aborted by the caller.
 */
export type MessageStatus = "complete" | "incomplete" | "failed" | "cancelled";

/** Provider-specific payloads, namespaced per provider. Never user-visible by default. */
export type ProviderMetadata = Record<ProviderId, unknown>;

export interface UrlRef {
  type: "url";
  url: string;
}

export interface BinaryRef {
  type: "base64";
  data: string;
  mediaType: string;
}

export type MediaRef = UrlRef | BinaryRef;

export interface DocumentRef {
  type: "document";
  id: string;
  mediaType?: string;
}

export interface TextPart {
  type: "text";
  text: string;
}

export interface ReasoningPart {
  type: "reasoning";
  text: string;
  /** Opaque provider signature required to replay reasoning to the same provider. */
  signature?: string;
  providerMetadata?: ProviderMetadata;
}

export interface ToolCallPart {
  type: "tool-call";
  toolCallId: string;
  toolName: string;
  input: unknown;
  /** Raw argument JSON as received from the provider, when it differed from `input`. */
  inputRaw?: string;
  providerMetadata?: ProviderMetadata;
}

export interface ToolResultPart {
  type: "tool-result";
  toolCallId: string;
  toolName: string;
  output: unknown;
  isError: boolean;
  providerMetadata?: ProviderMetadata;
}

export interface ImagePart {
  type: "image";
  source: MediaRef;
  mediaType: string;
}

export interface FilePart {
  type: "file";
  source: MediaRef;
  mediaType: string;
  filename?: string;
}

export interface AudioPart {
  type: "audio";
  source: MediaRef;
  mediaType: string;
}

export interface CitationPart {
  type: "citation";
  source: UrlRef | DocumentRef;
  title?: string;
  quote?: string;
}

export interface CustomPart {
  type: "custom";
  providerId: ProviderId;
  kind: string;
  data: unknown;
}

export type ContentPart =
  | TextPart
  | ReasoningPart
  | ToolCallPart
  | ToolResultPart
  | ImagePart
  | FilePart
  | AudioPart
  | CitationPart
  | CustomPart;

/** Part types this version understands. Unknown types are preserved opaquely. */
export const KNOWN_PART_TYPES: readonly ContentPart["type"][] = [
  "text",
  "reasoning",
  "tool-call",
  "tool-result",
  "image",
  "file",
  "audio",
  "citation",
  "custom",
];

export interface Message {
  id: string;
  conversationId: string;
  /** Per-conversation monotonic order, assigned by the store. */
  seq: number;
  role: MessageRole;
  parts: ContentPart[];
  status: MessageStatus;
  /** ISO-8601 UTC. */
  createdAt: string;
  updatedAt?: string;
  /** Application-owned, opaque to the library. */
  metadata?: Record<string, unknown>;
  providerMetadata?: ProviderMetadata;
  /** Lineage for edit/regeneration (linear history with an audit trail). */
  supersedes?: string;
  supersededBy?: string;
}

/**
 * Input form of a message: identifiers and ordering are assigned by the library.
 * `content` is sugar for a single text part.
 */
export interface MessageInput {
  role: MessageRole;
  content?: string | ContentPart[];
  parts?: ContentPart[];
  metadata?: Record<string, unknown>;
  providerMetadata?: ProviderMetadata;
}

export interface Conversation {
  id: string;
  /** Opaque application identifier. Never interpreted as a security boundary. */
  ownerId?: string;
  title?: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  /** Optimistic concurrency token. */
  revision: number;
  messageCount: number;
  lastMessageAt?: string;
  formatVersion: 1;
}

export interface NewConversation {
  id?: string;
  ownerId?: string;
  title?: string;
  metadata?: Record<string, unknown>;
}

export interface ConversationPatch {
  title?: string;
  ownerId?: string;
  metadata?: Record<string, unknown>;
}

export interface MessagePatch {
  parts?: ContentPart[];
  status?: MessageStatus;
  metadata?: Record<string, unknown>;
  providerMetadata?: ProviderMetadata;
  supersededBy?: string;
}

export type FinishReason =
  "stop" | "length" | "tool-calls" | "content-filter" | "step-limit" | "error" | "unknown";

export interface Usage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  cachedInputTokens?: number;
  reasoningTokens?: number;
  /** How the numbers were obtained; absent numbers are `undefined`, never `0`. */
  source: "provider" | "derived" | "unavailable";
}

export const emptyUsage = (): Usage => ({ source: "unavailable" });

export type ConversionWarningCode =
  | "TOOL_HISTORY_UNSUPPORTED"
  | "REASONING_DROPPED"
  | "MEDIA_UNSUPPORTED"
  | "STRUCTURED_OUTPUT_EMULATED"
  | "PARAM_UNSUPPORTED"
  | "PART_UNKNOWN";

export interface ConversionWarning {
  code: ConversionWarningCode;
  message: string;
  path?: string;
  provider?: ProviderId;
}

export type CapabilityValue = boolean | "unknown";

export type StructuredOutputMode = "native" | "json-mode" | "prompt" | "unsupported" | "unknown";

export interface ModelCapabilities {
  text: CapabilityValue;
  streaming: CapabilityValue;
  tools: CapabilityValue;
  parallelToolCalls: CapabilityValue;
  structuredOutput: StructuredOutputMode;
  imageInput: CapabilityValue;
  audioInput: CapabilityValue;
  audioOutput: CapabilityValue;
  fileInput: CapabilityValue;
  reasoning: CapabilityValue;
  /** Whether reasoning parts can be sent back to the provider that produced them. */
  reasoningReplay: CapabilityValue;
  embeddings: CapabilityValue;
  contextWindow?: number;
  maxOutputTokens?: number;
}

export type CapabilitySource = "builtin" | "override" | "custom" | "default";

export interface CapabilityRecord {
  provider: ProviderId;
  model: ModelId;
  capabilities: ModelCapabilities;
  provenance: {
    source: CapabilitySource;
    updatedAt?: string;
    note?: string;
  };
}

/** Conservative starting point: every capability is unknown, nothing is claimed. */
export const unknownCapabilities = (): ModelCapabilities => ({
  text: true,
  streaming: "unknown",
  tools: "unknown",
  parallelToolCalls: "unknown",
  structuredOutput: "unknown",
  imageInput: "unknown",
  audioInput: "unknown",
  audioOutput: "unknown",
  fileInput: "unknown",
  reasoning: "unknown",
  reasoningReplay: "unknown",
  embeddings: "unknown",
});

export interface RequestDiagnostics {
  requestId: string;
  provider: ProviderId;
  model: ModelId;
  attempts: number;
  durationMs: number;
  providerRequestId?: string;
}

export interface ConversationExport {
  format: "lyrionix.conversation";
  formatVersion: 1;
  exportedAt: string;
  conversation: Conversation;
  messages: Message[];
  warnings?: ConversionWarning[];
}
