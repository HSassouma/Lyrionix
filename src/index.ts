/**
 * Lyrionix — one interface for AI providers, inside your own application.
 *
 * The root entry is provider-agnostic: import adapters from their subpaths
 * (`lyrionix/openai`, `lyrionix/anthropic`, `lyrionix/google`).
 */

export { Lyrionix } from "./client.js";
export type {
  ChatRequest,
  GenerateRequest,
  LyrionixConfig,
  RegenerateRequest,
  StreamRequest,
} from "./client.js";

export { ConversationService } from "./conversation/service.js";
export type { HistoryOptions } from "./conversation/service.js";

export { MemoryStore } from "./storage/memory.js";
export type {
  AppendResult,
  ConversationStore,
  EventStore,
  ListConversationsQuery,
  ListMessagesQuery,
  Page,
  StorageCapabilities,
  WriteOptions,
} from "./storage/contract.js";

export { CapabilityRegistry, CAPABILITY_UPDATED_AT } from "./capabilities.js";
export type { FeatureName } from "./capabilities.js";

export { tool } from "./tools/types.js";
export type {
  ToolApproval,
  ToolContext,
  ToolDefinition,
  ToolExecutionRecord,
} from "./tools/types.js";
export {
  DEFAULT_MAX_STEPS,
  DEFAULT_MAX_CONCURRENT_TOOL_CALLS,
  DEFAULT_MAX_TOOL_CALLS_PER_STEP,
  DEFAULT_TOOL_TIMEOUT_MS,
} from "./tools/types.js";

export type { OutputRequest } from "./output.js";

export { LyrionixStream } from "./stream/stream.js";
export type { ReadableStreamOptions, StreamFraming } from "./stream/stream.js";
export type { StreamEvent, StreamEventType, StreamStatus } from "./stream/events.js";

export type {
  GenerateResult,
  StepResult,
  ToolApprovalRequest,
  ToolApprover,
} from "./engine/types.js";
export type { RetryPolicy, RetryPolicyInput } from "./engine/retry.js";

export type {
  BrowserAccess,
  CallOptions,
  LanguageModel,
  ModelParams,
  ModelRequest,
  ModelResponse,
  ModelSelector,
  ModelStream,
  ModelStreamPart,
  OutputSpecForModel,
  ProviderAdapter,
  ToolChoice,
  ToolDefinitionForModel,
} from "./provider/contract.js";
export { formatModelRef, parseModelRef } from "./provider/contract.js";

export type {
  CapabilityRecord,
  CapabilitySource,
  CapabilityValue,
  ContentPart,
  Conversation,
  ConversationExport,
  ConversationPatch,
  ConversionWarning,
  ConversionWarningCode,
  FinishReason,
  ImagePart,
  Message,
  MessageInput,
  MessagePatch,
  MessageRole,
  MessageStatus,
  ModelCapabilities,
  ModelId,
  ModelRef,
  NewConversation,
  ProviderId,
  ProviderMetadata,
  ReasoningPart,
  StructuredOutputMode,
  TextPart,
  ToolCallPart,
  ToolResultPart,
  Usage,
} from "./model/types.js";
export { KNOWN_PART_TYPES, emptyUsage, unknownCapabilities } from "./model/types.js";
export { messageText, normalizeMessages } from "./model/parts.js";

export type { Logger, LogEntry, LogLevel } from "./logging.js";

export type {
  InferSchemaInput,
  InferSchemaOutput,
  JsonSchema,
  StandardSchemaIssue,
  StandardSchemaResult,
  StandardSchemaV1,
} from "./standard-schema.js";
export { isStandardSchema } from "./standard-schema.js";

export {
  AuthenticationError,
  CancelledError,
  InsecureCredentialError,
  InvalidRequestError,
  LyrionixError,
  ModelNotFoundError,
  NetworkError,
  PermissionError,
  ProviderError,
  RateLimitError,
  SerializationError,
  StorageConflictError,
  StorageError,
  StructuredOutputError,
  TimeoutError,
  ToolExecutionError,
  UnsupportedFeatureError,
  isAbortError,
  isLyrionixError,
  toLyrionixError,
} from "./errors/index.js";
export type { LyrionixErrorOptions } from "./errors/index.js";
export { ERROR_CODES, RETRYABLE_CODES } from "./errors/codes.js";
export type { ErrorCategory, ErrorCode } from "./errors/codes.js";
