import type {
  ContentPart,
  Message,
  MessageInput,
  MessageStatus,
  ProviderMetadata,
  TextPart,
  ToolCallPart,
  ToolResultPart,
} from "./types.js";

export const newId = (prefix: string): string =>
  `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, "")}`;

export const nowIso = (): string => new Date().toISOString();

export function textPart(text: string): TextPart {
  return { type: "text", text };
}

/** Turn a user-supplied `MessageInput` into the normalized `Message` shape. */
export function normalizeMessageInput(
  input: MessageInput,
  index: number,
  conversationId = "",
): Message {
  const parts: ContentPart[] = input.parts
    ? [...input.parts]
    : typeof input.content === "string"
      ? [textPart(input.content)]
      : Array.isArray(input.content)
        ? [...input.content]
        : [];

  const message: Message = {
    id: newId("msg"),
    conversationId,
    seq: index,
    role: input.role,
    parts,
    status: "complete",
    createdAt: nowIso(),
  };
  if (input.metadata !== undefined) message.metadata = input.metadata;
  if (input.providerMetadata !== undefined) message.providerMetadata = input.providerMetadata;
  return message;
}

export function normalizeMessages(
  messages: ReadonlyArray<MessageInput | Message>,
  conversationId = "",
): Message[] {
  return messages.map((message, index) =>
    isMessage(message) ? message : normalizeMessageInput(message, index, conversationId),
  );
}

export function isMessage(value: MessageInput | Message): value is Message {
  return (
    typeof (value as Message).id === "string" &&
    typeof (value as Message).seq === "number" &&
    typeof (value as Message).status === "string"
  );
}

export function partsOfType<T extends ContentPart["type"]>(
  parts: readonly ContentPart[],
  type: T,
): Extract<ContentPart, { type: T }>[] {
  return parts.filter((part): part is Extract<ContentPart, { type: T }> => part.type === type);
}

export function toolCalls(parts: readonly ContentPart[]): ToolCallPart[] {
  return partsOfType(parts, "tool-call");
}

export function toolResults(parts: readonly ContentPart[]): ToolResultPart[] {
  return partsOfType(parts, "tool-result");
}

/** Concatenate the assistant-visible text of a message. */
export function messageText(parts: readonly ContentPart[]): string {
  return parts
    .filter((part): part is TextPart => part.type === "text")
    .map((part) => part.text)
    .join("");
}

export function systemText(messages: readonly Message[]): string | undefined {
  const text = messages
    .filter((message) => message.role === "system")
    .map((message) => messageText(message.parts))
    .filter((value) => value.length > 0)
    .join("\n\n");
  return text.length > 0 ? text : undefined;
}

export function mergeProviderMetadata(
  target: Record<string, unknown> | undefined,
  provider: string,
  value: unknown,
): ProviderMetadata | undefined {
  if (value === undefined) return target as ProviderMetadata | undefined;
  return { ...(target ?? {}), [provider]: value } as ProviderMetadata;
}

export const TERMINAL_STATUSES: readonly MessageStatus[] = ["complete", "failed", "cancelled"];

export function isTerminalStatus(status: MessageStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}
