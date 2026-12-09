import type { LyrionixError } from "../errors/index.js";
import type { FinishReason, ProviderMetadata, Usage, ConversionWarning } from "../model/types.js";

/** The serialized, secret-free form of an error, as carried on a stream. */
export type LyrionixErrorJSON = ReturnType<LyrionixError["toJSON"]>;

export type StreamStatus = "complete" | "failed" | "cancelled";

export type StreamEvent =
  | {
      type: "stream-start";
      seq: 0;
      streamId: string;
      messageId: string;
      conversationId?: string;
      provider: string;
      model: string;
    }
  | { type: "step-start"; seq: number; stepIndex: number }
  | { type: "text-delta"; seq: number; partIndex: number; delta: string }
  | { type: "reasoning-delta"; seq: number; partIndex: number; delta: string }
  | {
      type: "tool-call-start";
      seq: number;
      partIndex: number;
      toolCallId: string;
      toolName: string;
    }
  | { type: "tool-call-delta"; seq: number; toolCallId: string; argumentsDelta: string }
  | { type: "tool-call-end"; seq: number; toolCallId: string; input: unknown; inputRaw?: string }
  | {
      type: "tool-approval-request";
      seq: number;
      toolCallId: string;
      toolName: string;
      input: unknown;
    }
  | {
      type: "tool-result";
      seq: number;
      toolCallId: string;
      toolName: string;
      output: unknown;
      isError: boolean;
      durationMs: number;
    }
  | {
      type: "step-finish";
      seq: number;
      stepIndex: number;
      finishReason: FinishReason;
      usage: Usage;
    }
  | {
      type: "message-finish";
      seq: number;
      finishReason: FinishReason;
      usage: Usage;
      providerMetadata?: ProviderMetadata;
      warnings: ConversionWarning[];
    }
  | { type: "stream-error"; seq: number; error: LyrionixErrorJSON }
  | { type: "stream-end"; seq: number; status: StreamStatus };

export type StreamEventType = StreamEvent["type"];

export function isTerminalEvent(event: StreamEvent): boolean {
  return event.type === "stream-end";
}

export type { LyrionixError };
