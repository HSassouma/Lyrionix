import type { LyrionixError } from "../errors/index.js";
import type {
  ContentPart,
  ConversionWarning,
  FinishReason,
  Message,
  ModelCapabilities,
  ProviderMetadata,
  Usage,
} from "../model/types.js";
import type { ToolExecutionRecord } from "../tools/types.js";
import type { RequestDiagnostics } from "../model/types.js";

export interface StepResult {
  index: number;
  finishReason: FinishReason;
  usage: Usage;
  content: ContentPart[];
  warnings: ConversionWarning[];
  providerMetadata?: ProviderMetadata;
}

export interface GenerateResult<T = unknown> {
  /** Concatenated assistant text — the common case, without unwrapping parts. */
  text: string;
  /** The normalized assistant message, including tool-call parts. */
  message: Message;
  /** Validated structured output when `output` was requested. */
  output?: T;
  finishReason: FinishReason;
  usage: Usage;
  steps: StepResult[];
  toolExecutions: ToolExecutionRecord[];
  warnings: ConversionWarning[];
  capabilities: ModelCapabilities;
  provider: string;
  model: string;
  requestId: string;
  diagnostics: RequestDiagnostics;
  /** True when the provider enforced the output schema (not merely SDK-validated). */
  providerEnforcedOutput?: boolean;
  providerMetadata?: ProviderMetadata;
  raw?: unknown;
  /** Whether the assistant message was persisted (conversation calls only). */
  persisted?: boolean;
  storageError?: LyrionixError;
  /** Present when a stream ended in failure; the stream itself never throws. */
  error?: LyrionixError;
}

export interface ToolApprovalRequest {
  toolCallId: string;
  toolName: string;
  input: unknown;
  conversationId?: string;
  signal: AbortSignal;
}

export type ToolApprover = (request: ToolApprovalRequest) => boolean | Promise<boolean>;
