/**
 * `lyrionix/provider` — the adapter-authoring kit, marked `@experimental`.
 *
 * Community adapters need the same transport helpers the official adapters use.
 * Nothing in the root entry imports this module, and nothing here imports an
 * adapter.
 */

export { httpRequest, joinUrl, safeJsonParse, resolveFetch } from "./kit/http.js";
export type { HttpOptions, HttpResult } from "./kit/http.js";
export { openSseResponse, parseSse } from "./kit/sse.js";
export type { OpenStreamOptions, SseEvent, SseOptions } from "./kit/sse.js";
export { withTimeout, delay, timeoutError, cancelledError } from "./kit/abort.js";
export type { TimeoutController } from "./kit/abort.js";
export {
  assertBrowserCredentialPolicy,
  isBrowserLike,
  jsonSchemaName,
  outputPrompt,
  resolveAuthHeaders,
  resolveBaseURL,
} from "./kit/provider.js";
export type { CredentialConfig } from "./kit/provider.js";
export {
  normalizeHttpError,
  normalizeStreamError,
  normalizeNetworkError,
  extractProviderError,
  parseRetryAfter,
} from "./errors/normalize.js";
export { redact, redactString } from "./errors/redact.js";
export { defineCapabilities, CapabilityRegistry } from "./capabilities.js";
export type {
  BrowserAccess,
  CallOptions,
  LanguageModel,
  ModelRequest,
  ModelResponse,
  ModelStream,
  ModelStreamPart,
  ProviderAdapter,
} from "./provider/contract.js";
export type {
  ContentPart,
  ConversionWarning,
  FinishReason,
  Message,
  ModelCapabilities,
  ProviderMetadata,
  Usage,
} from "./model/types.js";
export { emptyUsage, unknownCapabilities } from "./model/types.js";
export { messageText, partsOfType, systemText } from "./model/parts.js";
