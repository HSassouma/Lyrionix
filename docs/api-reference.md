# API reference

Everything below is exported from `lyrionix` unless a subpath is named.

## `new Lyrionix(config)`

| Member | Signature |
| --- | --- |
| `generate` | `<T>(request: GenerateRequest<T>) => Promise<GenerateResult<T>>` |
| `stream` | `<T>(request: StreamRequest<T>) => LyrionixStream<T>` |
| `chat` | `<T>(request: ChatRequest<T>) => Promise<GenerateResult<T>>` |
| `regenerate` | `<T>(request: RegenerateRequest<T>) => Promise<GenerateResult<T>>` |
| `conversations` | `ConversationService` |
| `capabilities` | `(model: ModelSelector) => CapabilityRecord` |
| `registerCapabilities` | `(model, capabilities) => CapabilityRecord` |
| `models` | `() => Array<{ provider: string; models: string[] }>` |
| `providerIds` | `string[]` |
| `storage` | `ConversationStore` |

### `GenerateRequest<T>`

```ts
{
  model?: string | { provider: string; model: string };
  messages?: Array<MessageInput | Message>;
  prompt?: string;
  system?: string;
  params?: { temperature?; maxOutputTokens?; topP?; topK?; stop?; seed? };
  tools?: ToolDefinition[];
  toolChoice?: "auto" | "none" | "required" | { toolName: string };
  output?: OutputRequest<T>;
  providerOptions?: Record<string, unknown>;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxSteps?: number;
  maxConcurrentToolCalls?: number;
  maxToolCallsPerStep?: number;
  toolTimeoutMs?: number;
  onToolApproval?: (request: ToolApprovalRequest) => boolean | Promise<boolean>;
  metadata?: Record<string, unknown>;
  logger?: Logger;
  fetch?: typeof fetch;
  headers?: Record<string, string>;
}
```

`ChatRequest` adds `conversationId: string`, `message?: MessageInput` and `recovery?: "continue" | "discard"`.
`StreamRequest` adds `conversationId?`, `message?`, `recovery?`.
`RegenerateRequest` adds `conversationId: string` and `messageId: string`.

### `GenerateResult<T>`

```ts
{
  text: string;
  message: Message;
  output?: T;
  finishReason: "stop" | "length" | "tool-calls" | "content-filter" | "step-limit" | "error" | "unknown";
  usage: Usage;
  steps: StepResult[];
  toolExecutions: ToolExecutionRecord[];
  warnings: ConversionWarning[];
  capabilities: ModelCapabilities;
  provider: string;
  model: string;
  requestId: string;
  diagnostics: { requestId; provider; model; attempts; durationMs; providerRequestId? };
  providerEnforcedOutput?: boolean;
  providerMetadata?: Record<string, unknown>;
  raw?: unknown;
  persisted?: boolean;
  storageError?: LyrionixError;
  error?: LyrionixError;
}
```

## `LyrionixStream<T>`

| Member | Signature |
| --- | --- |
| `[Symbol.asyncIterator]` | `AsyncIterableIterator<StreamEvent>` |
| `next` | `() => Promise<IteratorResult<StreamEvent, GenerateResult<T>>>` |
| `result` | `() => Promise<GenerateResult<T>>` (consumes the stream) |
| `toReadableStream` | `(options?: { framing?: "ndjson" \| "sse" }) => ReadableStream<Uint8Array>` |
| `approve` | `(toolCallId: string, options?: { reason?: string }) => void` |
| `deny` | `(toolCallId: string, options?: { reason?: string }) => void` |
| `abort` | `(reason?: unknown) => void` |
| `aborted` | `boolean` |

## `ConversationService`

| Member | Signature |
| --- | --- |
| `create` | `(input?: NewConversation) => Promise<Conversation>` |
| `get` | `(id) => Promise<Conversation \| null>` |
| `require` | `(id) => Promise<Conversation>` (throws `STORAGE_NOT_FOUND`) |
| `list` | `(query?) => Promise<Page<Conversation>>` |
| `update` | `(id, patch, options?) => Promise<Conversation>` |
| `delete` | `(id) => Promise<void>` |
| `appendMessage` | `(id, input, options?) => Promise<{ message; conversation }>` |
| `appendMessages` | `(id, messages, options?) => Promise<AppendResult>` |
| `getMessage` | `(id, messageId) => Promise<Message \| null>` |
| `listMessages` | `(id, query?) => Promise<Page<Message>>` |
| `updateMessage` | `(id, messageId, patch) => Promise<Message>` |
| `deleteMessage` | `(id, messageId) => Promise<void>` |
| `history` | `(id, options?) => Promise<Message[]>` |
| `editMessage` | `(id, messageId, input) => Promise<{ message; superseded }>` |
| `exportConversation` | `(id) => Promise<ConversationExport>` |
| `importConversation` | `(data, options?) => Promise<{ conversation; messages }>` |
| `store` | `ConversationStore` |
| `capabilities` | `StorageCapabilities` |

## `tool(definition)`

```ts
tool<Input, Output = Input>({
  name, description, inputSchema, inputJsonSchema?, execute,
  approval?, timeoutMs?, idempotent?, strictInput?, maxOutputChars?,
}): ToolDefinition<Input, Output>
```

Throws `TypeError` for an invalid name or an empty description.

## `OutputRequest<T>`

```ts
{
  schema: StandardSchemaV1<unknown, T>;
  jsonSchema?: Record<string, unknown>;
  name?: string;
  description?: string;
  mode?: "auto" | "provider" | "prompt";
  repair?: { maxAttempts: 0 | 1 };
  strict?: boolean;
}
```

## Data model

```ts
type MessageRole = "system" | "user" | "assistant" | "tool";
type MessageStatus = "complete" | "incomplete" | "failed" | "cancelled";

interface Message {
  id: string; conversationId: string; seq: number;
  role: MessageRole; parts: ContentPart[]; status: MessageStatus;
  createdAt: string; updatedAt?: string;
  metadata?: Record<string, unknown>;
  providerMetadata?: Record<string, unknown>;
  supersedes?: string; supersededBy?: string;
}

type ContentPart =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string; signature?: string }
  | { type: "tool-call"; toolCallId: string; toolName: string; input: unknown; inputRaw?: string }
  | { type: "tool-result"; toolCallId: string; toolName: string; output: unknown; isError: boolean }
  | { type: "image" | "file" | "audio"; source: MediaRef; mediaType: string; filename?: string }
  | { type: "citation"; source: UrlRef | DocumentRef; title?: string; quote?: string }
  | { type: "custom"; providerId: string; kind: string; data: unknown };

interface Usage {
  inputTokens?: number; outputTokens?: number; totalTokens?: number;
  cachedInputTokens?: number; reasoningTokens?: number;
  source: "provider" | "derived" | "unavailable";
}
```

## Errors

`LyrionixError` plus the subclasses listed in [Errors](./errors.md), `isLyrionixError`, `isAbortError`, `toLyrionixError`, `ERROR_CODES`, `RETRYABLE_CODES`.

## Utilities

`messageText(parts)`, `normalizeMessages(messages)`, `parseModelRef(selector)`, `formatModelRef(ref)`, `unknownCapabilities()`, `emptyUsage()`, `isStandardSchema(value)`, `KNOWN_PART_TYPES`.

## Subpath entries

| Entry | Exports |
| --- | --- |
| `lyrionix/openai` | `openai`, `OpenAIProviderOptions` |
| `lyrionix/anthropic` | `anthropic`, `AnthropicProviderOptions` |
| `lyrionix/google` | `google`, `GoogleProviderOptions` |
| `lyrionix/testing` | `mockProvider`, `assertStreamInvariants`, `providerContractChecks`, `fixtures` |
| `lyrionix/provider` | Adapter-authoring kit (experimental) |
