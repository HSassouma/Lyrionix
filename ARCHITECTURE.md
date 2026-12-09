# Lyrionix — Architecture Specification

> **Status:** Proposed architecture (planning document, no implementation yet)
> **Source of truth for product requirements:** [`lyrionix.md`](./lyrionix.md)
> **Companion documents:** [`TECH_STACK.md`](./TECH_STACK.md), [`ROADMAP.md`](./ROADMAP.md), [`ENGINEERING_STANDARDS.md`](./ENGINEERING_STANDARDS.md), [`OPEN_QUESTIONS.md`](./OPEN_QUESTIONS.md)

This document defines *how* Lyrionix will be built. It does not add product
requirements that are not in `lyrionix.md`; where the specification is ambiguous,
the ambiguity is recorded in `OPEN_QUESTIONS.md` and referenced here.

---

## 1. What Lyrionix Is (Architectural Reading of the Spec)

Lyrionix is a **JavaScript/TypeScript library** that a developer installs into an
application they already own, in order to build AI features. It is not a model
wrapper, not an agent framework, and not a service. Concretely, the architecture
has to make four things true:

| Spec claim | Architectural consequence |
| --- | --- |
| "Conversation is a durable application resource" (§8, Differentiator 1) | Conversation + message persistence is a first-class subsystem with its own storage contract, ordering guarantees, and concurrency semantics — not an array in a request payload. |
| "Preserve provider-specific information" (§7.11, §8 Differentiator 2) | The normalized message model carries `providerMetadata` and raw payload escape hatches at every level, and conversion never silently drops data. |
| "Honest provider compatibility" (§7.9, §7.14) | Capability data is a typed, versioned artifact with `unknown` as a distinct state, and adapters are gated by a shared contract suite. |
| "Testable without live API keys" (§7.10) | Provider transport is injected, so the same contract tests run against fixtures, mocks, and live APIs. |

The library is the entire product. `npm install lyrionix` must be sufficient to use
every feature: there is no Lyrionix-hosted endpoint, proxy, database, dashboard,
account or control plane to operate, and no framework to adopt. A design idea that
only works by making Lyrionix a service is rejected regardless of its convenience
(spec §0).

Explicit non-goals that shape the design: no hosted storage, no user/identity
system, no mandatory backend, no bundled proxy, no autonomous tool execution
without application policy. Authorization stays in the application; Lyrionix only
carries an opaque `ownerId` and never interprets it as a security decision.

---

## 2. Architectural Principles

These are the enforceable rules for the codebase. Each maps to a product principle
in §4 of the spec.

1. **The root entry is provider-agnostic.** It contains zero provider-specific
   branches. The only place a provider name appears there is a string identifier.
2. **Adapters are thin and dumb.** An adapter translates wire format ↔ normalized
   types. It does not retry, execute tools, persist, validate application schemas,
   or manage the multi-step loop. All of that lives in one engine.
3. **One engine, one loop.** Retries, timeouts, the tool loop, stream framing,
   usage aggregation, and error normalization live in exactly one place. This makes
   behavior identical across providers and testable in isolation.
4. **Lossy conversions are loud.** Any transformation that cannot represent source
   data produces a `ConversionWarning[]` on the result and, in strict mode, throws.
5. **`unknown` ≠ `unsupported`.** Capability gaps are representable. The SDK never
   asserts a capability it has not verified.
6. **No ambient environment access.** Core never reads `process.env`, never imports
   `node:*`, never assumes `window`. Everything environment-specific is injected.
7. **Public surface is small and explicit.** The `exports` map is the API contract;
   anything outside documented subpaths is private. One install (`lyrionix`) and
   provider subpaths (`lyrionix/openai`) — not a set of packages a developer has to
   discover, version and keep in step.
8. **Tool execution is a state machine**, not a function call (§7.6).
9. **Data formats are versioned.** Persisted and exported structures carry a
   `formatVersion`, independently of the package semver.
10. **Nothing is retried that could have had a side effect** unless the application
    explicitly marks it idempotent (§7.16 safety requirement).

---

## 3. System Overview

```mermaid
flowchart TB
  subgraph App["Application (developer-owned)"]
    UI[UI / server route]
    Tools[Tool implementations]
    Store[Storage adapter]
  end

  subgraph SDK["Lyrionix SDK"]
    Client["Lyrionix client<br/>(new Lyrionix)"]
    Registry["Provider registry<br/>+ model resolution"]
    Caps["Capability registry"]

    subgraph Engine["Core engine"]
      Gen[generate]
      Str[stream]
      Loop[Tool loop / step controller]
      Retry[Retry &amp; timeout policy]
      Err[Error normalization]
      Redact[Redaction]
    end

    subgraph Convo["Conversation engine"]
      ConvSvc[Conversation service]
      Hist[History assembly]
      Export[Export / import]
    end

    Storage["Storage contract<br/>(memory by default)"]
    Out[Structured output<br/>validate + map]
    Types["Message / content-part model<br/>+ JSON codecs"]
  end

  subgraph Prov["Provider adapters (subpath entries)"]
    OAI["lyrionix/openai"]
    ANT["lyrionix/anthropic"]
    GEM["lyrionix/google"]
  end

  Test["lyrionix/testing<br/>mock provider, fixtures,<br/>contract suite"]

  UI --> Client
  Client --> Registry
  Registry --> Caps
  Client --> Gen
  Client --> Str
  Client --> ConvSvc
  Gen --> Retry
  Str --> Retry
  Gen --> Loop
  Str --> Loop
  Loop --> Tools
  Loop --> Registry
  Gen --> Out
  Out --> Types
  Retry --> Err
  Err --> Redact
  ConvSvc --> Storage
  ConvSvc --> Hist
  Hist --> Types
  Export --> Types
  Registry --> OAI
  Registry --> ANT
  Registry --> GEM
  Test -.implements.-> Registry
  Store -.implements.-> Storage
```

---

## 4. Component Responsibilities

| Component | Owns | Explicitly does **not** own |
| --- | --- | --- |
| **Client (`new Lyrionix()`)** | Wiring, defaults, provider registration, exposing `generate`, `stream`, `chat`, `conversations` | Any provider logic, any storage logic |
| **Provider registry** | Provider id → adapter instance, model resolution (`providerId/modelId`), duplicate detection | Capability truth, retry policy |
| **Capability registry** | Static typed capability data, lookup, `assertCapability` | Runtime probing of providers |
| **Core engine** | Request building, step loop, retry/timeout, cancellation, usage aggregation, warning collection, error normalization | Message persistence semantics |
| **Provider adapters** | Wire protocol, auth headers, provider payload parsing, provider error → normalized error mapping, provider metadata capture | Tool execution, retries, storage |
| **Conversation service** | CRUD orchestration, ordering, pagination cursors, optimistic concurrency, export/import | Authentication/authorization, business rules |
| **Storage contract** | Persistence semantics; the adapter owns durability | ID generation policy (the SDK assigns IDs), validation of app schemas |
| **Streaming engine** | Event union, `seq` framing, lifecycle invariants, abort semantics, `ReadableStream`/async-iterable projections | Provider-side generation resumption |
| **Tool system** | Definition, input validation, approval gate, execution, dedupe, step/exec limit enforcement, result recording | Authorization policy (application-supplied), business logic |
| **Structured output** | Schema→provider request mapping, validation, typed errors, repair policy | Guaranteeing factual correctness |
| **Testing entry (`lyrionix/testing`)** | Mock provider, scripted streams, deterministic fixtures, shared contract suite | Production behavior; network access; credentials |

### 4.1 Dependency rules

One published package, enforced internal layers:

```
src/index.ts (root entry)      → model, client, engine, conversation, storage,
                                 tools, output, errors, logging   [never adapters]
src/{openai,anthropic,google}  → model, provider contract, kit, errors
                                                                [never client/engine]
src/testing                    → model, provider contract, kit  [dev-only usage]
src/provider (subpath)         → model, kit, errors               [@experimental]
src/kit (not exported)         → errors, model
src/**                         → zod (the only runtime dependency)
```

Enforced in CI (an import-graph script over static imports, not a grep):

- The **root entry must not reach any adapter** (`src/providers/**`), directly or
  transitively. Verified by bundling the root entry and asserting no provider code
  is present, plus an import-graph assertion.
- Adapters must not import each other, and must not import `src/client` or
  `src/engine` (no reverse dependencies into orchestration).
- No universal entry may reach `node:*` (browser-platform bundle check, §15).
- `src/testing` is never imported by any non-test module.
- `src/kit` is never exported from the package root; only through `lyrionix/provider`.

---

## 5. Data Model

### 5.1 Primitives

```ts
type ProviderId = string;          // 'openai' | 'anthropic' | 'google' | custom
type ModelId = string;             // provider-native model identifier

interface ModelRef {               // canonical form; string sugar 'openai/gpt-4.1'
  provider: ProviderId;
  model: ModelId;
}
```

Model ids can contain `/` or `:` (`meta-llama/Llama-3-x`), so the string form is
resolved by splitting on the **first** `/` only, and the object form is always
available when ambiguity exists.

### 5.2 Message and content parts

The message model must be able to represent P1's lossless format **without a
breaking change**, even though only a subset is populated in the MVP. So the
shape is defined once, in full, and adapters fill what they can.

```ts
type MessageRole = 'system' | 'user' | 'assistant' | 'tool';

type MessageStatus = 'complete' | 'incomplete' | 'failed' | 'cancelled';

interface Message {
  id: string;                       // 'msg_' + uuid
  conversationId: string;
  seq: number;                      // per-conversation monotonic order (storage-assigned)
  role: MessageRole;
  parts: ContentPart[];
  status: MessageStatus;
  createdAt: string;                // ISO-8601, UTC
  updatedAt?: string;
  metadata?: Record<string, unknown>;   // application-owned, opaque to the SDK
  providerMetadata?: ProviderMetadata;  // namespaced by provider id
  /** Internal lineage used by edit/regeneration; see §12.3 */
  supersedes?: string;
  supersededBy?: string;
}

type ProviderMetadata = Record<ProviderId, unknown>;   // e.g. { openai: { id, systemFingerprint } }
```

Content parts, discriminated on `type`:

```ts
type ContentPart =
  | TextPart          { type: 'text'; text: string }
  | ReasoningPart     { type: 'reasoning'; text: string; signature?: string; providerMetadata?: ProviderMetadata }
  | ToolCallPart      { type: 'tool-call'; toolCallId: string; toolName: string; input: unknown;
                        inputRaw?: string; providerMetadata?: ProviderMetadata }
  | ToolResultPart    { type: 'tool-result'; toolCallId: string; toolName: string;
                        output: unknown; isError: boolean; providerMetadata?: ProviderMetadata }
  | ImagePart         { type: 'image'; source: BinaryRef | UrlRef; mediaType: string }
  | FilePart          { type: 'file'; source: BinaryRef | UrlRef; mediaType: string; filename?: string }
  | AudioPart         { type: 'audio'; source: BinaryRef | UrlRef; mediaType: string }
  | CitationPart      { type: 'citation'; source: UrlRef | DocumentRef; title?: string; quote?: string }
  | CustomPart        { type: 'custom'; providerId: ProviderId; kind: string; data: unknown }
  ;
```

Design rules:

- **`tool-call` and `tool-result` are separate parts** (not nested) but linked by
  `toolCallId` **and** adjacency within the message sequence. This preserves the
  relationship the spec requires while keeping persistence flat and queryable.
- **Raw payloads are optional and nullable.** `providerMetadata` is
  `Record<string, unknown>`; adapters may attach the original JSON fragment. It is
  never rendered as user-visible content by default (§7.11 requirement).
- **`unknown` values are allowed** (`input`, `output`, `data`) because provider
  shapes differ; typed access is provided by validation helpers, not by casting.
- New part types may be added in a minor version; consumers must treat unknown
  part types as opaque rather than failing (documented, and exercised by a test
  with a synthetic future part).

### 5.3 Conversation

```ts
interface Conversation {
  id: string;                       // 'conv_' + uuid
  ownerId?: string;                 // opaque; SDK never authorizes on it
  title?: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  revision: number;                 // optimistic concurrency token
  messageCount: number;
  lastMessageAt?: string;
  formatVersion: 1;
}
```

`revision` is the concurrency primitive. `ownerId` is a filter, not a security
boundary — documented in the security section and enforced by the adapter contract
text, not by code (§11 acceptance: "deletion behavior is documented and testable").

### 5.4 Wire/export format

```ts
interface ConversationExport {
  format: 'lyrionix.conversation';
  formatVersion: 1;
  exportedAt: string;
  conversation: Conversation;
  messages: Message[];
  warnings?: ConversionWarning[];   // present when export cannot represent data
}
```

Export/import round-trips through JSON only — no `Map`, `Date`, `bigint`, or class
instances in the serialized model. Timestamps are ISO strings; IDs are strings.
This is a hard constraint checked by a round-trip property test.

---

## 6. Provider Contract

This is the single most important interface in the project. Providers implement a
**low-level model interface**; the core owns everything above it.

```ts
interface LanguageModel {
  readonly providerId: ProviderId;
  readonly modelId: ModelId;
  readonly capabilities: ModelCapabilities;

  generate(request: ModelRequest, options: CallOptions): Promise<ModelResponse>;
  stream(request: ModelRequest, options: CallOptions): Promise<ModelStream>;
}

interface CallOptions {
  signal?: AbortSignal;
  fetch?: typeof fetch;                 // injection point: proxies, fixtures, tests
  headers?: Record<string, string>;     // extra headers (gateways, tracing)
  requestId?: string;                   // correlation, echoed into responses
  logger?: Logger;                      // redacting logger hook
}

interface ModelRequest {
  messages: Message[];                  // normalized, ordered by seq
  instructions?: string[];              // system instructions (see §6.2)
  tools?: ToolDefinitionForModel[];     // schema + description only, no execute()
  toolChoice?: 'auto' | 'none' | 'required' | { toolName: string };
  output?: OutputSpec;                  // structured output request
  params?: ModelParams;                 // temperature, maxOutputTokens, topP, stop, seed...
  providerOptions?: ProviderMetadata;   // namespaced, passed through untouched
}

interface ModelResponse {
  content: ContentPart[];               // assistant parts, incl. tool-call parts
  finishReason: FinishReason;           // 'stop' | 'length' | 'tool-calls' | 'content-filter' | 'error' | 'unknown'
  usage: Usage;
  providerMetadata?: ProviderMetadata;
  raw?: unknown;                        // original provider payload, for diagnostics (never logged by default)
  warnings?: ConversionWarning[];
}

interface ModelStream {
  parts: AsyncIterable<ModelStreamPart>;   // adapter-level events, no framing
}

type ModelStreamPart =
  | { type: 'text-delta'; delta: string; partIndex: number }
  | { type: 'reasoning-delta'; delta: string; partIndex: number; signature?: string }
  | { type: 'tool-call-start'; toolCallId: string; toolName: string; partIndex: number }
  | { type: 'tool-call-delta'; toolCallId: string; argumentsDelta: string }
  | { type: 'tool-call-end'; toolCallId: string; inputRaw: string }
  | { type: 'finish'; finishReason: FinishReason; usage: Usage; providerMetadata?: ProviderMetadata }
  | { type: 'provider-error'; error: NormalizedError }
  ;
```

### 6.1 Why this boundary

- Adapters never see `streamId`, `seq`, tool execution, retries, or persistence.
- The engine can guarantee identical tool-loop, retry, and cancellation semantics
  for every provider because it is the only writer of public events.
- The contract is small enough that a community adapter is a contained task, and
  large enough that it is not a thin, leaky wrapper.

Alternative considered: a **high-level provider interface** where each adapter
implements `generate/stream/chat` including its own tool loop. Rejected — it
duplicates the loop per adapter (the exact problem the SDK exists to solve) and
makes cross-provider behavior untestable as a single contract.

Alternative considered: **wrapping the Vercel AI SDK's `LanguageModelV4`**. Rejected
for v0.1 (see `TECH_STACK.md` §4.2). It is recorded as a possible *adapter bridge*
later, not as the core contract — depending on it would import a competing
package's release cadence and semantics.

### 6.2 Message translation

Each adapter has a pure `toProviderMessages()` mapper and an inverse parser. Rules:

- `system` role messages are hoisted into `instructions` for providers with a
  dedicated field; the adapter records the transformation in `warnings` only if it
  changes semantics.
- `reasoning` parts are sent back **only** to the provider that produced them and
  only when its capability declares support (`reasoningReplay`). Cross-provider
  replay is never attempted.
- Tool calls/results that cannot be represented by the target provider produce a
  `ConversionWarning` with code `TOOL_HISTORY_UNSUPPORTED` rather than being dropped
  silently. `strictConversion: true` turns these warnings into a thrown error.

---

## 7. Engine: Request Lifecycle

```mermaid
sequenceDiagram
  participant App
  participant Client
  participant Conv as ConversationService
  participant Eng as Engine
  participant Cap as CapabilityRegistry
  participant Ad as ProviderAdapter
  participant Pri as Provider HTTP

  App->>Client: chat({ conversationId, message })
  Client->>Conv: append(user message) [atomic, revision++]
  Client->>Cap: assertCapability(model, required)
  Client->>Conv: loadHistory(conversationId)
  Client->>Eng: run(step loop)
  Eng->>Eng: buildModelRequest(messages, tools, output, params)
  Eng->>Ad: generate(request, { signal, fetch })
  Ad->>Pri: HTTP POST
  Pri-->>Ad: response JSON
  Ad-->>Eng: ModelResponse (normalized + providerMetadata)
  alt tool calls present
    Eng->>Eng: validate args → approval → execute (bounded)
    Eng->>Conv: append tool-result parts (assistant message + tool message)
    Eng->>Eng: next step (maxSteps check)
  end
  Eng->>Conv: finalize assistant message (status, usage, metadata)
  Eng-->>Client: GenerateResult
  Client-->>App: result { message, usage, steps, warnings }
```

Ordering guarantees that the engine enforces:

1. A user message is persisted **before** the provider call (so a crash leaves an
   inspectable record, and retries do not duplicate it).
2. An assistant message is created with `status: 'incomplete'` **before** generation,
   and finalized to `complete | failed | cancelled` exactly once. This is how
   "partial output is represented explicitly" (§7.5) is satisfied structurally.
3. Tool results are persisted before the next step's request is built.
4. If persistence fails, generation result is still returned but `result.persisted`
   is `false` and a `StorageError` is surfaced — the SDK never pretends data was
   saved (§7.4 acceptance).

### 7.1 Retry policy

Retries are applied **only** at the adapter call boundary and **only** for failures
classified as transport-level and retryable.

```ts
interface RetryPolicy {
  maxAttempts: number;          // total attempts, default 3 (1 + 2 retries)
  initialDelayMs: number;       // default 500
  maxDelayMs: number;           // default 8_000
  backoff: 'exponential-jitter';
  retryOn: ErrorCategory[];     // default: rate_limit, timeout, provider_unavailable, overloaded
  respectRetryAfter: true;      // honor provider hints, clamped to maxDelayMs
}
```

Rules:

- **Streams are retried only before the first part is emitted.** Once bytes have
  been delivered to the consumer, a retry would duplicate output; the stream
  terminates with `stream-error` and a resumable-position marker instead (§9.4).
- **Tool execution is never retried by the engine.** A tool may opt into retry only
  with `idempotent: true` **and** an explicit `retry` policy on the definition.
- Total attempts, total delay, and total wall-clock are all bounded.
- Cancellation short-circuits retry immediately.

### 7.2 Timeouts

- `requestTimeoutMs` (default 60s) applies to a single provider call; implemented
  with `AbortSignal.timeout` composed with the caller's signal.
- `stepTimeoutMs` and `totalTimeoutMs` bound the whole loop.
- Timeouts produce `TimeoutError` (`category: 'timeout'`), never a generic abort.

### 7.3 Usage

```ts
interface Usage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  cachedInputTokens?: number;
  reasoningTokens?: number;
  source: 'provider' | 'derived' | 'unavailable';   // explicit provenance
}
```

`derived` is only used when a trustworthy derivation exists (e.g. sum of reported
parts). Absent numbers stay `undefined` — never `0` — so consumers cannot mistake
"unknown" for "free" (§7.2 acceptance: "Missing usage metadata is represented as
unavailable, not invented").

### 7.4 Conversion warnings

```ts
interface ConversionWarning {
  code: 'TOOL_HISTORY_UNSUPPORTED' | 'REASONING_DROPPED' | 'MEDIA_UNSUPPORTED'
      | 'STRUCTURED_OUTPUT_EMULATED' | 'PARAM_UNSUPPORTED' | 'PART_UNKNOWN';
  message: string;
  path?: string;          // e.g. 'messages[4].parts[1]'
  provider?: ProviderId;
}
```

Warnings are returned on results, logged once through the logger hook, and never
swallowed.

---

## 8. Architectural Detail: Model Reference vs Capability

Two different concepts, deliberately kept separate:

- **Capability registry** answers *what can this model do* (static, versioned data).
- **Runtime behavior** answers *what happened* (responses, errors, warnings).

`assertCapability(model, 'tools')` behavior:

| Capability value | Behavior |
| --- | --- |
| `true` | Proceed |
| `false` | Throw `UnsupportedFeatureError` before any network call |
| `'unknown'` | Proceed, mark the request `capabilityUnverified`, attach a warning, normalize provider failure if it fails |

This resolves the tension between §7.9 ("unknown capability is separate") and §7.10
("adapters must pass contract tests for claimed capabilities"): the contract suite
runs against **declared** capabilities; `unknown` means untested, and the runtime
is allowed to try but must report the uncertainty.

---

## 9. Streaming Architecture

### 9.1 Public event union

```ts
type StreamEvent =
  | { type: 'stream-start'; seq: 0; streamId: string; messageId: string;
      conversationId?: string; provider: ProviderId; model: ModelId }
  | { type: 'step-start'; seq: number; stepIndex: number }
  | { type: 'text-delta'; seq: number; partIndex: number; delta: string }
  | { type: 'reasoning-delta'; seq: number; partIndex: number; delta: string }
  | { type: 'tool-call-start'; seq: number; partIndex: number; toolCallId: string; toolName: string }
  | { type: 'tool-call-delta'; seq: number; toolCallId: string; argumentsDelta: string }
  | { type: 'tool-call-end'; seq: number; toolCallId: string; input: unknown }
  | { type: 'tool-approval-request'; seq: number; toolCallId: string; toolName: string; input: unknown }
  | { type: 'tool-result'; seq: number; toolCallId: string; toolName: string;
      output: unknown; isError: boolean; durationMs: number }
  | { type: 'step-finish'; seq: number; stepIndex: number; finishReason: FinishReason; usage: Usage }
  | { type: 'message-finish'; seq: number; finishReason: FinishReason; usage: Usage;
      providerMetadata?: ProviderMetadata; warnings: ConversionWarning[] }
  | { type: 'stream-error'; seq: number; error: SerializedError }
  | { type: 'stream-end'; seq: number; status: 'complete' | 'failed' | 'cancelled' };
```

Invariants (tested, not aspirational):

1. `seq` starts at `0` and increases by exactly `1`.
2. `stream-start` is always first; `stream-end` is always last and occurs exactly once.
3. Exactly one of `message-finish` / `stream-error` precedes `stream-end`.
4. No events are emitted after `stream-end`.
5. Cancellation always produces `stream-end` with `status: 'cancelled'` — never a
   bare promise rejection to the consumer.
6. Deltas are ordered; `partIndex` is stable for a given part.

### 9.2 Surfaces

The canonical internal representation is an **async generator** (pull-based, works
everywhere, trivially testable). Two public projections:

- `for await (const event of stream)` — async iterable.
- `stream.toReadableStream()` — WHATWG `ReadableStream` for HTTP/edge responses.

No `node:stream` in core. A Node helper (`pipeToNodeResponse`) arrives with the Node
entry point post-MVP. Backpressure: because the generator is pull-based and the
`ReadableStream` is created with an underlying `pull`, slow consumers throttle the
source; adapters must not buffer an entire response.

### 9.3 Cancellation

`AbortSignal` end-to-end: caller signal → engine → adapter → `fetch`. On abort:

- The adapter's HTTP body reader is cancelled.
- The partial assistant message is persisted with `status: 'cancelled'` and its
  accumulated parts, plus `metadata.cancellation = { reason, at }`.
- The engine emits `stream-end { status: 'cancelled' }`.
- Retry and pending tool executions receive the same signal; tool results already
  obtained are kept.

`CancelledError` is a distinct category from provider failure (§7.2 acceptance).

### 9.4 Resumability path (P1, designed now)

MVP does **not** persist stream events. What MVP must provide so P1 is not a
redesign:

- Stable `streamId` and `messageId` from the first event, generated by the client.
- Monotonic `seq` on every event.
- An `EventStore` **interface** defined in core, with a no-op default:

```ts
interface EventStore {
  append(streamId: string, events: StreamEvent[]): Promise<void>;
  read(streamId: string, afterSeq: number): Promise<StreamEvent[]>;
  markTerminal(streamId: string, status: StreamStatus): Promise<void>;
}
```

- Documentation of the §7.13 distinction: replaying stored events ≠ resuming
  provider-side generation. A resumed stream replays buffered events and then
  continues only if the provider connection is still alive; otherwise it ends
  `incomplete` with `metadata.resumable: false`.

### 9.5 Framing for HTTP

`stream.toReadableStream()` emits **NDJSON** (one JSON event per line) by default,
with an explicit `streamFraming: 'ndjson' | 'sse'` option. SSE is offered because it
is what browser `EventSource` and many proxies expect; NDJSON is the default because
it preserves non-string payloads and avoids SSE's event-name/`data:` escaping edge
cases.

---

## 10. Conversation Engine and Storage

### 10.1 Storage contract

```ts
interface StorageCapabilities {
  atomicAppend: boolean;        // appends + revision bump in one transaction
  transactions: boolean;
  listing: 'cursor' | 'offset';
  durable: boolean;             // false for MemoryStore: state dies with the process
}

interface ConversationStore {
  readonly capabilities: StorageCapabilities;

  createConversation(input: NewConversation): Promise<Conversation>;
  getConversation(id: string): Promise<Conversation | null>;
  listConversations(query: ListConversationsQuery): Promise<Page<Conversation>>;
  updateConversation(id: string, patch: ConversationPatch,
                     opts: { expectedRevision?: number }): Promise<Conversation>;
  deleteConversation(id: string): Promise<void>;      // cascade: messages removed

  appendMessages(conversationId: string, messages: Message[],
                 opts: { expectedRevision?: number }): Promise<AppendResult>;
  getMessage(conversationId: string, messageId: string): Promise<Message | null>;
  listMessages(conversationId: string, query: ListMessagesQuery): Promise<Page<Message>>;
  updateMessage(conversationId: string, messageId: string,
                patch: MessagePatch): Promise<Message>;
  deleteMessage(conversationId: string, messageId: string): Promise<void>;
}
```

Deliberate omissions: no `search`, no full-text, no vector storage, no user table.
Those would couple storage to product features the spec excludes from MVP.

### 10.2 Ordering and pagination

- `seq` is assigned by the **store**, not the caller, so concurrent appends cannot
  produce duplicate orderings.
- `listMessages` supports `{ limit, before?: seq, after?: seq }` with a cursor
  (`nextCursor` opaque string). Default ordering is ascending `seq`; `order: 'desc'`
  is available for chat UIs that load newest-first.
- The SDK never sorts by `createdAt`; clock skew across writers would break
  deterministic ordering (§7.3 acceptance).

### 10.3 Concurrency

- `expectedRevision` enables compare-and-set. A mismatch throws
  `StorageConflictError` (`code: 'STORAGE_CONFLICT'`, `retryable: false`) with the
  current revision.
- When `capabilities.atomicAppend` is `false`, the SDK documents that concurrent
  appends may interleave and offers `serializeAppends: true` on the client, which
  uses an in-process async mutex **per conversation** (single-process safety only,
  explicitly documented).
- The built-in memory store is atomic and single-process by definition.

### 10.4 Message lifecycle and incomplete messages

| Status | Meaning | Can be used as context? |
| --- | --- | --- |
| `complete` | Generation finished normally | Yes |
| `incomplete` | Stream interrupted, recoverable | Yes, with warning; developer may exclude |
| `cancelled` | User aborted | Yes, with warning |
| `failed` | Provider/SDK error | Excluded by default (`includeFailed: false`) |

`chat()` refuses to append a new user turn to a conversation whose last assistant
message is `incomplete` unless `{ recovery: 'continue' | 'discard' }` is provided.
This is the explicit handling §7.3 requires instead of silent corruption.

### 10.5 Editing and regeneration

MVP data model supports both; the public API for them lands in the phase that
implements them (§ `ROADMAP.md` M2/M5). Semantics chosen for v0.1:

- **Regeneration** creates a new message with `supersedes: <oldMessageId>` and sets
  the old message's `supersededBy`. History assembly skips superseded messages.
- **Editing** a user message creates a new message with `supersedes`, and marks the
  following assistant messages superseded. Non-destructive: nothing is deleted
  implicitly.
- This yields a **linear history with an audit trail**, not a tree. Tree/branching
  UI semantics are deferred and flagged in `OPEN_QUESTIONS.md` (Q10) because they
  change the storage contract (`parentId`, branch heads) and pagination.

---

## 11. Tool Execution Architecture

### 11.1 Definition

```ts
interface ToolDefinition<Input, Output> {
  name: string;                       // ^[a-zA-Z0-9_-]{1,64}$
  description: string;
  inputSchema: StandardSchemaV1<Input>;   // any validator implementing ~standard
  inputJsonSchema?: JsonSchema;           // wire schema; see "Schema → wire" below
  execute(input: Input, ctx: ToolContext): Promise<ToolOutput<Output>>;
  approval?: 'never' | 'always' | ((input: Input, ctx: ToolContext) => boolean | Promise<boolean>);
  timeoutMs?: number;                 // default 30s, hard capped by client config
  idempotent?: boolean;               // default false
  strictInput?: boolean;              // default true: reject unknown keys
  maxOutputChars?: number;            // guard against model-flooding outputs
}

interface ToolContext {
  toolCallId: string;
  conversationId?: string;
  messageId: string;
  stepIndex: number;
  signal: AbortSignal;
  logger: Logger;
  metadata?: Record<string, unknown>; // application-provided per request
}
```

### 11.1a Schema → wire (the JSON Schema requirement)

Validation and the provider wire format are two different needs, and conflating
them is a known failure mode in this category of library:

- **Validation** uses the validator's own logic (`~standard.validate`).
- **Every provider tool/structured-output API we target needs a JSON Schema**, not
  a validator instance. Standard Schema v1 standardises validation, not JSON Schema
  introspection.

Therefore the rule is explicit:

```ts
type JsonSchema = Record<string, unknown>;
```

Resolution order for the wire schema:

1. An explicit `inputJsonSchema` / `output.jsonSchema` always wins. This is the
   universal escape hatch and works with any validator, at any version.
2. Otherwise, if the schema implements the Standard JSON Schema extension
   (`~standard.jsonSchema`), that is used.
3. Otherwise the SDK throws `INVALID_REQUEST_SCHEMA` **before any network call**,
   naming the missing piece and showing the one-line fix for the common validators.

There is deliberately **no built-in Zod-specific path**, even though Zod is the
package's internal dependency. Detecting a Zod schema and converting it with *our*
copy of Zod would break for applications on a different Zod major or with a second
copy installed — exactly the kind of silent coupling this library exists to remove.
The package may still ship a documented convenience helper later; it may not make
the public contract depend on one validator (`OPEN_QUESTIONS.md` Q26).

This is fail-fast by design: a tool whose schema cannot be represented on the wire
is a programming error, not a degraded mode.

### 11.2 Execution state machine

```mermaid
stateDiagram-v2
  [*] --> Received: model emits tool-call
  Received --> Validated: schema parse (fail → InputInvalid)
  Validated --> AwaitingApproval: approval required
  Validated --> Executing: auto-approved
  AwaitingApproval --> Executing: approved
  AwaitingApproval --> Denied: rejected / timeout
  Executing --> Succeeded: result
  Executing --> Failed: throws
  Executing --> TimedOut: timeoutMs exceeded
  Executing --> Cancelled: signal aborted
  InputInvalid --> [*]
  Denied --> [*]
  Succeeded --> [*]
  Failed --> [*]
  TimedOut --> [*]
  Cancelled --> [*]
```

Every terminal state produces a `ToolResultPart` with `isError` set appropriately,
persisted with the conversation. Failures are `ToolExecutionError` with
`category: 'tool'` and a `reason` (`validation | execution | timeout | denied |
cancelled | duplicate`), so they are distinguishable from model failures (§7.6
acceptance).

### 11.3 Duplicate-execution protection

- Each execution has a deterministic key: `${streamId}:${stepIndex}:${toolCallId}`.
- The engine keeps a per-run execution ledger. If the model repeats a `toolCallId`
  within a run, the recorded result is reused and the duplicate is reported as
  `reason: 'duplicate'` rather than re-executed.
- Because retries happen *before* a response is consumed, a retried step cannot
  cause tool execution to occur twice for a request that never reached the client.
- Across process restarts there is no guarantee; the ledger is in-memory and the
  docs state plainly that **exactly-once tool execution across restarts is not
  provided**. Applications needing that must use their own idempotency keys inside
  `execute` (the `toolCallId` is stable and exposed for this purpose).

### 11.4 Limits

| Limit | Default | Configurable |
| --- | --- | --- |
| `maxSteps` | 5 | per request |
| `maxToolCallsPerStep` | 8 | per client |
| `maxConcurrentToolCalls` | 4 | per request |
| `toolTimeoutMs` | 30_000 | per tool (capped) |
| `totalTimeoutMs` | 300_000 | per request |
| `maxOutputChars` | 32_000 | per tool |

Hitting `maxSteps` ends the run with `finishReason: 'step-limit'` and a warning;
it is not an exception, because a partially complete answer is a valid outcome.

### 11.5 Approval flow

`approval: 'always'` turns execution into an explicit two-phase interaction:

1. Stream emits `tool-approval-request` and the run **suspends** (the async
   generator yields control; no polling).
2. Application calls `stream.approve(toolCallId, { approved, reason? })` /
   `stream.deny(...)`.
3. Approved → execute; denied → `ToolResultPart` with `isError: true`,
   `output: { denied: true, reason }` so the model can respond gracefully.

For non-streaming `generate()`, an `onToolApproval` callback is required when any
tool has `approval: 'always'`; otherwise the call throws `ToolApprovalRequiredError`
before any network request.

---

## 12. Structured Output

```ts
interface OutputSpec<T = unknown> {
  schema: StandardSchemaV1<T>;             // validated with ~standard.validate
  jsonSchema?: JsonSchema;                 // wire schema; see §11.1a
  name?: string;
  description?: string;
  mode?: 'auto' | 'provider' | 'prompt';   // default 'auto'
  repair?: { maxAttempts: 0 | 1 };          // default 0
  strict?: boolean;                         // default true: no extra keys
}
```

If no wire schema can be resolved (§11.1a), `mode: 'provider'` and `mode: 'auto'`
throw `INVALID_REQUEST_SCHEMA`; the caller may still use `mode: 'prompt'` with an
explicit `description` — but the result is then labelled `providerEnforced: false`,
because prompt-only shaping is not enforcement.

Mode mapping (per capability registry):

| Model capability | Behavior |
| --- | --- |
| `structuredOutput: 'native'` | Send JSON Schema via the provider's structured-output field |
| `structuredOutput: 'json-mode'` | Send JSON mode + schema in the prompt |
| `structuredOutput: 'prompt'` | Prompt-injected instructions only |
| `structuredOutput: 'unknown'` | Try `native`, on provider rejection fall back to `prompt`, emit warning |
| `structuredOutput: 'unsupported'` | Use `prompt` and warn (never silently claim enforcement) |

Validation:

- Uses Standard Schema `~standard.validate` so any validator library works.
- The *wire* schema is a separate, explicit value (§11.1a). "Validated" and
  "enforced by the provider" are reported separately, never conflated.
- Failure throws `StructuredOutputError` with `issues[]` (path, message, code),
  `rawText` (retained for diagnosis unless `redactRaw: true`), and
  `providerEnforced: boolean`.
- `result.outputMeta.providerEnforced` distinguishes provider-enforced structured
  output from SDK-side validation (§7.7).
- Repair is bounded (`maxAttempts <= 1`), opt-in, and emits a new step visible in
  `result.steps[]`.

---

## 13. Error Model

```ts
abstract class LyrionixError extends Error {
  readonly code: ErrorCode;             // stable, UPPER_SNAKE, part of public API
  readonly category: ErrorCategory;
  readonly retryable: boolean;
  readonly provider?: ProviderId;
  readonly model?: ModelId;
  readonly requestId?: string;
  readonly statusCode?: number;
  readonly details?: Record<string, unknown>;   // redacted at construction
  readonly cause?: unknown;
}
```

Known `code` values (v0 stable set):

```
AUTHENTICATION_FAILED      PERMISSION_DENIED        INVALID_REQUEST
MODEL_NOT_FOUND            RATE_LIMITED             TIMEOUT
CANCELLED                  PROVIDER_UNAVAILABLE     PROVIDER_OVERLOADED
CONTEXT_LENGTH_EXCEEDED    CONTENT_FILTERED         UNSUPPORTED_FEATURE
CAPABILITY_UNVERIFIED      INVALID_REQUEST_SCHEMA   STRUCTURED_OUTPUT_INVALID
TOOL_INPUT_INVALID         TOOL_EXECUTION_FAILED    TOOL_TIMEOUT
TOOL_DENIED                TOOL_APPROVAL_REQUIRED   TOOL_STEP_LIMIT
STORAGE_FAILED             STORAGE_CONFLICT         STORAGE_NOT_FOUND
CONVERSION_LOSSY           SERIALIZATION_FAILED     INTERNAL_ERROR
```

Normalization lives in one place (`src/errors/normalize.ts`), with provider
mappers supplying a small shape (`{ status, type, message, retryAfterMs, requestId }`)
rather than constructing SDK errors themselves. This keeps categories consistent
across OpenAI/Anthropic/Google.

Redaction happens at construction: a central list of sensitive keys
(`authorization`, `api-key`, `x-api-key`, `key`, `token`, `secret`, `password`)
is scrubbed from `details`, `cause.message`, and any attached request snapshot.
Tests assert that a deliberately planted key never appears in `JSON.stringify(error)`.

---

## 14. Security Boundaries

### 14.1 Credentials

- Keys are passed explicitly: `openai({ apiKey })`, `anthropic({ apiKey })`,
  `google({ apiKey })`. The SDK never reads environment variables; there is no
  "magic" env loading that could surprise a deploy.
- Adapters hold credentials in a closure and never expose them on public objects.
  `JSON.stringify(provider)` and `util.inspect(provider)` must not leak them
  (custom `toJSON`/`nodejs.util.inspect.custom` returning a redacted shape, guarded
  by `typeof Symbol.for('nodejs.util.inspect.custom')`).

### 14.1a Browser access is a per-provider fact, not a global switch

A library cannot make a key secret once it is in a browser bundle. What it can do
is (a) refuse to pretend otherwise, and (b) describe each provider's actual browser
policy. Each adapter therefore declares `browserAccess`:

| Adapter | `browserAccess` | Why (checked 2026-12-08) |
| --- | --- | --- |
| `lyrionix/openai` | `proxy-required` | The API does not return `Access-Control-Allow-Origin` for browser origins, so direct browser calls are blocked by CORS regardless of the key; OpenAI's own guidance is never to expose keys in client-side code. |
| `lyrionix/anthropic` | `header-gated` | CORS is accepted only when the request carries `anthropic-dangerous-direct-browser-access: true`; the adapter can send it, but the key is then visible to every visitor. |
| `lyrionix/google` | `direct` | CORS is accepted; Google's guidance is still not to hardcode keys in web apps, and keys must be restricted (HTTP referrer / API restrictions). The key is visible either way. |

Runtime rule when a **static string secret** is supplied in a browser-like global
(`globalThis.document` or `globalThis.window`):

- `proxy-required` → throw `InsecureCredentialError` with the proxy guidance, before
  any request. There is no flag that makes this work, because CORS will not.
- `header-gated` / `direct` → throw unless the caller sets
  `allowBrowserCredentials: true`; the error explains that the credential becomes
  public and points at the proxy pattern. With the flag, proceed and emit a
  one-time warning through the logger.
- A **credential function** (`authorization: async () => token`) plus `baseURL` is
  always allowed: no secret is in the bundle, which is the supported browser path.

Guard-rail honesty: detection is best-effort (bundlers and edge runtimes can evaluate
code in unexpected contexts). It is a mistake-prevention aid, not a security
boundary, and the docs say exactly that. `allowBrowserCredentials` deliberately does
not borrow the `dangerouslyAllowBrowser` name, which implies a safety switch that
does not exist.

The supported browser architecture is the developer's own route:

```ts
// client bundle
const ai = new Lyrionix({
  providers: {
    openai: openai({ baseURL: "/api/ai", authorization: async () => sessionToken() }),
  },
});
```

See `OPEN_QUESTIONS.md` Q4.

### 14.2 Data

- No default persistence beyond the process (memory store).
- Provider transmission is documented per adapter (endpoint, fields sent).
- Logging is off by default; when a logger is supplied, message content is logged
  only at `debug` and only if `logger.logContent: true` is explicitly set.
- `raw` provider payloads are retained on results but excluded from logs and from
  `error.details`.

### 14.3 Tool execution

- Model output is untrusted: schema validation always precedes execution.
- Application owns authorization: the SDK provides `approval`, `metadata`, and
  `ToolContext`, but never decides what a tool may do.
- Outputs are size-limited before being sent back to the model.
- Tool errors never include secrets; `details` pass through the same redactor.

---

## 15. Runtime Strategy

Verified environment facts are in `TECH_STACK.md`. This section states what the
architecture permits, not what marketing will claim.

| Capability | Node.js ≥22 (ESM + CJS) | Browsers | Edge (workerd, Deno, Bun, Vercel Edge) |
| --- | --- | --- | --- |
| Message model, client wiring, tools, structured output, stream consumption | ✅ | ✅ | ✅ |
| In-memory store | ✅ | ✅ (per page, non-durable) | ⚠️ per-isolate, non-durable |
| Conversation persistence | developer's store | developer's store | developer's store |
| `generate` / `stream` via `lyrionix/openai` | ✅ | ❌ CORS-blocked; use the developer's proxy | ✅ |
| `generate` / `stream` via `lyrionix/anthropic` | ✅ | ⚠️ header-gated + key visible | ✅ |
| `generate` / `stream` via `lyrionix/google` | ✅ | ⚠️ CORS allowed + key visible; restrict the key | ✅ |
| File / SQL adapters | developer-owned, post-MVP official adapters | ❌ | ❌ |
| `lyrionix/node` (Node stream piping, post-MVP) | ✅ | ❌ | ❌ |

Every row is a claim; each is either covered by an automated check or explicitly
marked as a manual, dated verification (`TECH_STACK.md` §7.5). The browser column is
derived from the per-adapter `browserAccess` metadata in §14.1a, not from a blanket
"browser supported" statement.

Design rules that make this true:

- No `node:*` imports in the root, adapter, `testing` or `provider` entries.
  Enforced by a CI step that bundles each entry for `platform: 'browser'` with an
  esbuild plugin that **errors** on any `node:` specifier or Node builtin.
- No `Buffer`, `process`, `__dirname`, `require`. Use `Uint8Array`, `TextEncoder`,
  `globalThis`.
- Base64 uses an internal helper (`btoa`/`atob` with a `Uint8Array` fallback), not
  `Buffer`.
- `AbortSignal.timeout`, `AbortSignal.any`, `structuredClone`, `crypto.randomUUID`
  are assumed (all shipped in Node 22, evergreen browsers, and workerd).
- A Node-specific entry point exists only when a feature genuinely needs Node
  (`lyrionix/node` — post-MVP), keeping the root import universal.

### 15.1 Runtime-specific entry points

```
lyrionix            → universal: client, model, engine, conversations, storage,
                      tools, output, errors, logging, MemoryStore
lyrionix/openai     → universal (browser policy: proxy-required)
lyrionix/anthropic  → universal (browser policy: header-gated)
lyrionix/google     → universal (browser policy: direct)
lyrionix/testing    → universal, dev-only usage: mock provider, fixtures, contract suite
lyrionix/provider   → universal, @experimental: adapter contract + SSE/HTTP/mapper kit
lyrionix/node       → Node-only: stream piping and Node-specific helpers (post-MVP)
```

`lyrionix/provider` exists because community adapters need the same transport helpers
the official adapters use; it is documented as `@experimental` and may change in a
minor within 0.x. Nothing in the root entry imports it, and nothing in it imports an
adapter.

---

## 16. Package and Directory Structure

### 16.1 Package decision

**One published package: `lyrionix`.** Provider adapters and testing utilities are
subpath entry points, not separate installs.

Justification:

- The product is a library a developer installs once (`npm install lyrionix`).
  Requiring them to discover, install and keep in step four or five packages
  contradicts the stated developer experience.
- Version skew disappears. There is one version, so an adapter can never be
  mismatched with the engine that drives it — which matters because retry, the tool
  loop and stream framing live in the engine, not in the adapter.
- Bundle size is still per provider. `lyrionix/openai` is a separate build entry, so
  a consumer importing only Anthropic never ships OpenAI's mapping code, and the
  root entry contains no adapter at all (§4.1).
- Testing utilities ship as `lyrionix/testing` (the `ai/test` precedent). They are
  pure TypeScript with no runtime dependencies, so they cost files, not weight.
- The alternative — a monorepo of packages plus an umbrella re-export package —
  maintains two release graphs, peer-dependency ranges and a fixed version group to
  deliver the same single install. That is machinery with no user-visible benefit.

Not adopted:

- **Separate `@lyrionix/*` packages**: right for a framework with optional
  integrations, wrong for a library whose promise is one install.
- **A package per feature** (chat, storage, tools): fragments one coherent engine and
  multiplies compatibility questions.
- **A separate package per official adapter**: the same skew problem, with no gain.

Community adapters *are* separate packages (`lyrionix-provider-<name>`), because they
are not maintained in lockstep. That is the one place independent versioning is
correct.

```
lyrionix/
├── .github/
│   ├── workflows/
│   │   ├── ci.yml                 # typecheck, lint, unit, contract, build, pack smoke
│   │   ├── live.yml               # scheduled live provider smoke + matrix refresh
│   │   └── release.yml            # changesets → publish → provenance
│   └── ISSUE_TEMPLATE/
├── .changeset/
├── docs/                          # Astro Starlight site (guides + generated API ref)
│   ├── src/content/docs/
│   └── astro.config.mjs
├── examples/                      # standalone projects, install the packed tarball
│   ├── node-cli-chat/
│   ├── web-standard-streaming/    # Request → ReadableStream, no framework
│   ├── hono-streaming-chat/
│   └── browser-proxy-chat/
├── src/
│   ├── index.ts                   # root entry: NO adapter imports
│   ├── openai.ts                  # subpath entry: lyrionix/openai
│   ├── anthropic.ts               # subpath entry: lyrionix/anthropic
│   ├── google.ts                  # subpath entry: lyrionix/google
│   ├── testing.ts                 # subpath entry: lyrionix/testing
│   ├── provider.ts                # subpath entry: lyrionix/provider (@experimental)
│   ├── node.ts                    # placeholder only; lyrionix/node is post-MVP
│   ├── client/                    # Lyrionix class, defaults, model handle
│   ├── model/                     # message, content-part, ids, model-ref, codecs
│   ├── provider/                  # contract.ts, registry.ts, capabilities.ts
│   ├── providers/
│   │   ├── openai/                # wire mapping + http + capabilities + browser policy
│   │   ├── anthropic/
│   │   └── google/
│   ├── engine/                    # generate, stream, step-loop, retry, timeout
│   ├── conversation/              # service, history, export-import, edit
│   ├── storage/                   # contract.ts, memory.ts, cursor.ts
│   ├── tools/                     # define, validate, execute, approval, ledger
│   ├── output/                    # structured output mapping + validation
│   ├── errors/                    # base, codes, normalize, redact
│   ├── logging/                   # Logger interface, redacting logger
│   ├── kit/                       # internal: sse, http, mapper helpers
│   ├── testing/                   # mock provider, scripted streams, fixtures, contract
│   └── internal/                  # never exported
├── test/
│   ├── contract/                  # runs the shared suite against each adapter
│   ├── engine/
│   ├── integration/
│   └── mvp-acceptance/            # one file per §11 checkbox
├── scripts/
│   ├── check-runtime.mjs          # browser-platform bundle guard
│   ├── check-import-graph.mjs     # root entry must not reach adapters
│   └── build-capability-matrix.mjs
├── eslint.config.js
├── .prettierrc.json
├── tsconfig.json
├── tsdown.config.ts
└── package.json
```

### 16.2 Directory contracts

| Directory | Contains | Must not contain |
| --- | --- | --- |
| `src/model` | Pure types + encode/decode | Any network or storage access |
| `src/provider` | Contracts, registry, capability types | Provider implementations |
| `src/engine` | Orchestration, retry, stream framing | Storage calls (engine receives an interface) |
| `src/conversation` | Orchestration over `ConversationStore` | Direct DB/file access |
| `src/storage` | Contract + memory impl | Product features (search, users) |
| `src/kit` | Reusable transport helpers for adapters | Business logic, anything exported from the root |
| `src/providers/*` | One provider's wire mapping + HTTP calls + capability data | Retry, tool execution, persistence, imports of another adapter |
| `src/testing` | Mocks, fixtures, contract suite | Network code, imports of adapters, runtime dependencies |
| `src/index.ts` | Re-exports only (no logic) | Any import that reaches `src/providers/**` |

Note: the engine receives a `ConversationStore` rather than importing one, and the
conversation service receives an already-normalized `Logger`. Nothing is a global
singleton; `new Lyrionix()` is pure wiring, so two clients with different
providers/storage can coexist in one process (required for multi-tenant apps). The
same property is what makes duplicate copies of the package safe (§20, A12): no
module-level registry is shared, so state cannot diverge between two copies.

---

## 17. End-to-End Data Flows

### 17.1 Non-streaming generation (stateless)

```mermaid
sequenceDiagram
  App->>Client: generate({ model, messages, output })
  Client->>Cap: resolve + assert capabilities
  Client->>Eng: run
  Eng->>Eng: normalize input messages (+ warnings if unsupported parts)
  Eng->>Ad: generate()
  Ad->>Ad: toProviderMessages + JSON schema mapping
  Ad-->>Eng: ModelResponse
  Eng->>Eng: validate output schema (if OutputSpec)
  Eng-->>App: { text, output, usage, finishReason, warnings, providerMetadata, raw }
```

### 17.2 Streaming chat with persistence

```mermaid
sequenceDiagram
  App->>Client: chatStream({ conversationId, message })
  Client->>Store: append user message (atomic, revision++)
  Client->>Store: append assistant placeholder (status=incomplete)
  Client-->>App: stream handle (streamId, messageId)
  App->>Client: for await (event)
  Client->>Ad: stream()
  Ad-->>Client: parts (text/tool deltas)
  Client-->>App: stream-start, step-start, text-delta…
  Client->>Store: finalize assistant message (complete)
  Client-->>App: message-finish, stream-end
```

Persistence is written **incrementally** (message finalized at the end, placeholder
at the start) rather than on every delta, to keep storage write amplification
bounded. Durable per-event persistence is P1 via `EventStore` (§9.4).

### 17.3 Tool-calling interaction

```mermaid
sequenceDiagram
  App->>Client: chat({ conversationId, message, tools })
  Client->>Ad: generate(step 0, tools schemas)
  Ad-->>Client: tool-call parts (finishReason=tool-calls)
  Client->>Store: persist assistant message with tool-call parts (incomplete)
  Client->>Client: validate inputs (Standard Schema)
  alt approval required
    Client-->>App: tool-approval-request
    App->>Client: approve(toolCallId)
  end
  Client->>App: execute(input, ctx)
  App-->>Client: result | error
  Client->>Store: persist tool-result parts
  Client->>Ad: generate(step 1, history + tool results)
  Ad-->>Client: final text
  Client->>Store: finalize assistant message (complete)
  Client-->>App: { message, steps, usage }
```

---

## 18. Extensibility Points

These are the only supported extension seams in v0.1. Everything else is internal.

| Seam | Contract | Used by |
| --- | --- | --- |
| Provider | `LanguageModel` | Official + community adapters |
| Storage | `ConversationStore` | Memory, file (later), SQL adapters |
| Event store | `EventStore` | P1 resumable streaming |
| Tools | `defineTool` | Applications |
| Logger | `Logger` | Diagnostics, external observability |
| Fetch | `CallOptions.fetch` | Proxies, gateways, fixture replay, tracing |
| Middleware | **Not in v0.1** — deliberately deferred (see Q12) | — |

Deliberately *not* extensible in v0.1: the message model (additive changes only),
the engine's step loop, the stream event union (additive only). Middleware is the
most requested extension point in comparable SDKs, but designing it before the
engine's behavior is stable would lock in the wrong hook set. It is scheduled as a
post-MVP design item with the existing seams as a fallback.

---

## 19. Deferred by Design (Do Not Build in MVP)

Each item below is future work whose *interface* is present but whose behavior is
not: capability fields, `EventStore`, `output.mode`, `providerOptions`, part types.
This is the minimum needed to avoid a redesign, and no more.

- Provider routing / fallback (§7.16)
- Cost and pricing data (§7.17)
- Context trimming, summarization, compaction (§7.15)
- Embeddings, RAG, vector stores (§7.19–7.20)
- Agents and workflows (§7.21)
- Multimodal generation (image/audio output) — the *types* exist; adapters may
  reject with `UNSUPPORTED_FEATURE`
- Evaluation harness (§7.23)
- File/SQL storage adapters
- Durable stream resumption (§7.13)
- Middleware pipeline
- OpenTelemetry export (hooks only in v0.1)

---

## 20. Architecture Decision Log (summary)

| # | Decision | Rationale |
| --- | --- | --- |
| A1 | One published package `lyrionix`, adapters as subpath entries | One install; no version skew; per-provider bundle slices preserved |
| A2 | Low-level `LanguageModel` contract, core owns the loop | One implementation of retry/tools/streaming semantics |
| A3 | Raw `fetch` adapters, no provider SDKs | Edge compatibility, smaller dependency surface, full raw-payload access |
| A4 | Standard Schema for user schemas; Zod internal only | No validator lock-in; one small runtime dep |
| A5 | Async generator as canonical stream, `ReadableStream` projection | Works in every runtime, trivially testable, backpressure-safe |
| A6 | Store-assigned `seq` + revision CAS | Deterministic ordering and safe concurrency without a DB |
| A7 | Linear history with supersession, not a message tree | Keeps storage/pagination simple; branching is Q10 |
| A8 | Explicit `'unknown'` capability state | Honest compatibility, resolves §7.9 vs §7.10 tension |
| A9 | `EventStore` interface in v0.1, no implementation | Makes P1 resumption additive |
| A10 | Provider adapters are stateless and transport-injected | Fixture replay and proxy support fall out for free |
| A11 | Teardown of `ConversationStore` and engine | No globals, multiple clients per process, testable |
| A12 | Dual ESM + CJS output; errors identified by a `Symbol.for` brand + `code`, not `instanceof` | CJS consumers stay supported without the dual-package hazard breaking error handling |
| A13 | Per-adapter `browserAccess` policy + explicit `allowBrowserCredentials` | Honest, provider-specific browser claims instead of one global switch that cannot be true |
| A14 | Validation schema (Standard Schema) and wire schema (JSON Schema) are separate inputs | Provider APIs need JSON Schema; Standard Schema does not provide it — guessing would be dishonest |
| A15 | Public client is a class (`new Lyrionix`) | Matches how libraries in this category are used; one obvious construction path instead of a factory alias |
| A12 | `formatVersion` on persisted data | SDK semver and data-format semver move independently |
