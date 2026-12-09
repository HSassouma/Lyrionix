# Lyrionix — Implementation Roadmap

> **Status:** MVP implemented. Type checks, lint, 122 deterministic tests, build, export-graph
> check, `publint`, `attw` and a tarball install smoke test pass locally. Live provider
> calls were **not executed** here (no credentials); see `docs/limitations.md`.
> **Release gate for v0.1.0:** the full MVP Definition of Done in `lyrionix.md` §11.
> **Architecture reference:** [`ARCHITECTURE.md`](./ARCHITECTURE.md)

---

## 0. How This Roadmap Is Organized

The spec's MVP is labelled P0 and contains ten capability areas (§7.1–§7.10). That
is the correct scope for a **first release**, but it is not one divisible chunk:
several of those areas share contracts that must be frozen before any of them can be
implemented safely.

So the MVP is split into seven phases, **M0–M6**, ordered by contract dependency
rather than by feature visibility. Nothing is removed from P0; nothing from P1/P2 is
pulled forward.

Three rules govern the plan:

1. **Contracts before code.** M0 freezes the message model, provider contract, stream
   event union, storage contract, and error codes. Everything else builds on them.
2. **One vertical slice at a time.** Each phase ends with an end-to-end, demonstrable
   behavior plus tests — not a set of half-wired modules.
3. **No phase is "done" at compile time.** Each phase has behavioral acceptance
   criteria and a Definition of Done (DoD).

Indicative effort assumes one experienced TypeScript contributor working with review
support. They are sizing signals for sequencing, not commitments:

| Phase | Indicative effort |
| --- | --- |
| M0 Foundations & contracts | ~1 week |
| M1 Stateless generation + 3 adapters | ~3 weeks |
| M2 Conversations + storage | ~2.5 weeks |
| M3 Streaming + cancellation | ~2.5 weeks |
| M4 Tool execution lifecycle | ~3 weeks |
| M5 Structured output + testing toolkit + contract suite | ~2.5 weeks |
| M6 Hardening, docs, release | ~2.5 weeks |
| **Total MVP** | **~17 weeks** |

---

## 1. Critical Path and "Get It Right Once" Decisions

Anything in this list is expensive or impossible to change after v0.1.0 without a
breaking release. It is front-loaded deliberately.

| Decision | Why it is critical | Where it is defined |
| --- | --- | --- |
| Message + content-part shape (incl. `providerMetadata`, `status`, `seq`) | Persisted data; changing it breaks user data, not just code | ARCHITECTURE §5 |
| `providerMetadata` namespacing and retention rules | The "no data loss" promise depends on it; retrofitting is a data migration | ARCHITECTURE §5.2 |
| `LanguageModel` provider contract | Every adapter and every community contribution depends on it | ARCHITECTURE §6 |
| Stream event union + `seq` + terminal-event invariant | Consumers build UIs on it; changing it breaks every frontend | ARCHITECTURE §9.1 |
| `ConversationStore` contract (incl. `revision`, cursor pagination) | Third-party adapters must implement it | ARCHITECTURE §10.1 |
| Error `code` taxonomy | Public, documented, and asserted in user tests | ARCHITECTURE §13 |
| Capability data model (`true`/`false`/`'unknown'`, provenance) | Underpins the honesty differentiator | ARCHITECTURE §8 |
| `formatVersion` on persisted/exported data | Enables migration instead of breakage | ARCHITECTURE §5.4 |
| Module format + `exports` contract (dual ESM/CJS, provider subpaths) | Changing later is a packaging break for every consumer | TECH_STACK §3.2 |

**Not** on the critical path (safe to defer): middleware, routing, cost data,
context management, additional storage adapters, resumable streaming.

---

## 2. Phase M0 — Foundations and Frozen Contracts

**Objective:** establish the repository, the quality gates, and the data/interface
contracts that every later phase depends on — with no provider implementation yet.

**Features / work items**

- Single-package scaffold: `package.json` for `lyrionix`, `tsconfig.json`, one
  tsdown config with six entries × two formats, Vitest projects, ESLint + Prettier,
  Changesets, CI skeleton.
- Subpath entry skeletons: root, `openai`, `anthropic`, `google`, `testing`,
  `provider` — published-shaped, with the real `exports` map and empty payloads.
- Implement the **type-only** layer in `src/`:
  - `Message`, `ContentPart`, `Conversation`, `ConversationExport` and their JSON
    codecs (encode/decode + `formatVersion` guard).
  - `LanguageModel`, `ModelRequest`, `ModelResponse`, `ModelStreamPart`,
    `CallOptions`, `ModelCapabilities`.
  - `StreamEvent` union + `assertNever`.
  - `ConversationStore` + `EventStore` interfaces.
  - `LyrionixError` base, `ErrorCode` enum, category mapping, redactor.
- ADR files for the decisions in ARCHITECTURE §20.
- Publish the "public API surface" list (what each entry exports) for review.

**Components affected:** `src/model`, `src/provider`, `src/storage` (types only),
`src/errors`, repo tooling.

**Dependencies:** none.

**Deliverables**

- One buildable, publishable (dry-run) package with a correct dual-format `exports`
  map and no adapter code reachable from the root entry.
- `tsc --noEmit`, ESLint, and a dummy test green in CI on Linux and Windows.
- ADRs + API surface document reviewed and merged.
- `publint` + `attw` green for both `import` and `require` conditions (validates
  packaging early, before there is code to fix around it).
- **Pack smoke green:** `pnpm pack`, install the tarball into ESM, CJS and bundled
  fixtures, and typecheck each under `node16` and `bundler`. The empty package must
  already prove "one install works" — this is the gate that keeps the library
  identity honest from day one.

**Tests required**

- Codec round-trip tests for the model types (property-based over generated messages,
  including unknown part types and `providerMetadata`).
- `formatVersion` mismatch produces a typed error, not a silent partial parse.
- Redactor: a planted secret never appears in serialized errors.
- Bundle guard: the root entry bundles for `platform: browser` with no `node:`
  imports.

**Acceptance criteria**

- Freezing the contracts is a merged PR with explicit reviewer sign-off.
- Changing any contract type afterwards requires an ADR amendment.
- A consumer can `import type` the whole public model from `lyrionix` with
  `moduleResolution: node16` **and** `bundler`, from both an ESM and a CJS file
  (checked by `attw` and the pack smoke).

**DoD:** CI green on an empty implementation; contracts reviewed; no TODO stubs in
exported types.

---

## 3. Phase M1 — Stateless Generation and the Three Adapters

**Objective:** one consistent `generate()` call works against OpenAI, Anthropic, and
Google Gemini, with normalized results, capabilities, errors, retry, and timeouts —
no streaming, no conversations, no tools.

**Features / work items**

- `new Lyrionix()` wiring: provider registry, model resolution, defaults.
- `generate()` engine path: request build, provider call, usage aggregation,
  warnings, `raw` retention.
- Capability registry: typed static data file per provider, `assertCapability`,
  provenance fields.
- Retry and timeout policy (bounded, `Retry-After` aware, cancellation-aware).
- Error normalization per provider (status/type → `ErrorCode`), request ids.
- Logger interface + default no-op + redacting implementation.
- Three adapters:
  - OpenAI: request mapping, params, system instructions, response parsing, raw capture.
  - Anthropic: `system` field handling, `max_tokens` requirement, content block
    mapping, version header.
  - Google Gemini: contents/parts mapping, role mapping (`model` vs `assistant`),
    generation config mapping, safety-block handling.
- `src/kit`: HTTP helper (headers, timeouts, error envelope), retry metadata
  extraction, base mapper utilities.
- Warning generation for unsupported parameters and parts.

**Components affected:** `src/engine`, `src/provider`, `src/errors`,
`src/logging`, `src/kit`, all three adapters.

**Dependencies:** M0 contracts.

**Deliverables**

- `lyrionix.generate({ model: 'openai/...', messages })` returns the same
  `GenerateResult` shape for all three providers.
- Capability data for a curated initial model list per provider.
- Three example scripts in `examples/` (one per provider, minimal).
- Documented per-provider option passthrough (`providerOptions`).

**Tests required**

- Fixture-based request mapping tests per adapter: SDK messages → expected wire JSON
  (exact match, so drift is visible).
- Fixture-based response parsing: text, finish reasons, usage (present and absent).
- Error mapping table per provider: 401, 403, 400, 404, 429, 500, 529/overloaded,
  network failure, malformed body.
- Retry: transient error retried exactly `maxAttempts`; `Retry-After` respected;
  non-retryable not retried; total delay bounded; abort stops immediately.
- Timeout: slow `fetch` produces `TIMEOUT`, not a raw abort.
- Capability gate: `false` throws before any `fetch`; `'unknown'` proceeds with a
  warning (asserted via a fake fetch that never resolves).
- Usage: absent token counts stay `undefined`, never `0`.
- Provider-specific metadata survives `generate()` and is reachable.

**Acceptance criteria (§7.1 / §7.2)**

- Text generation works with all three providers (fixtures in CI; live smoke run
  manually and recorded for the release notes).
- The response identifies provider and model.
- Provider-specific options are passed through and not silently dropped.
- Unsupported operations raise `UNSUPPORTED_FEATURE` with a useful message.
- No credentials appear in errors, logs, or `JSON.stringify` of any public object.

**DoD:** all of the above green; live smoke results attached to the phase PR;
capability data reviewed by a second person against provider docs.

---

## 4. Phase M2 — Conversations, Messages, and Storage

**Objective:** conversations and messages become durable, ordered, pageable resources
with a documented custom-storage contract, a default in-memory implementation, and
lossless export/import.

**Features / work items**

- `MemoryStore` implementing `ConversationStore` (atomic appends, revision CAS,
  cursor pagination, cascade delete).
- Conversation service: create/get/list/update/delete; append messages; list with
  pagination; deterministic `seq`; `messageCount`/`lastMessageAt` maintenance.
- `chat()` (non-streaming): persist user message → build history → generate →
  persist assistant message with final status. Multi-turn works across restarts with
  a persistent custom store.
- Partial/incomplete message handling: placeholder creation, finalization,
  `recovery: 'continue' | 'discard'` guard.
- Message editing and regeneration via `supersedes`/`supersededBy` (P0 §7.3; see
  note in §8.1 below).
- Export/import (`lyrionix.conversation` format v1) with round-trip guarantee and
  warnings.
- History assembly: exclusion of `failed` and superseded messages, `includeFailed`
  option, ordering by `seq` only.
- `StorageError` normalization; `persisted: false` semantics when generation
  succeeds but storage fails.

**Components affected:** `src/conversation`, `src/storage`, `src/engine` (chat
path), `src/errors`.

**Dependencies:** M0 (contracts), M1 (generation).

**Deliverables**

- A runnable example: CLI chat that persists across process restarts using a custom
  JSON-file store **implemented in the example**, proving the contract is usable
  without an official adapter (and keeping file I/O out of core).
- Storage contract documentation with a minimal reference implementation (< 100
  lines) in the docs.
- Export format documented and versioned.

**Tests required**

- CRUD + pagination (asc/desc, `before`/`after`, cursor stability when new messages
  are appended mid-pagination).
- Ordering: 100 concurrent appends produce a contiguous, gap-free, deterministic
  `seq` sequence; ordering never depends on `createdAt`.
- Concurrency: two writers with the same `expectedRevision` → exactly one succeeds,
  the other gets `STORAGE_CONFLICT` with the current revision.
- Storage failure injection: `append` throws → generation result reports
  `persisted: false`; no silent success.
- Delete cascade: deleting a conversation removes its messages; second delete is
  idempotent or throws `STORAGE_NOT_FOUND` (documented, tested choice).
- Export→import→export is byte-stable for messages with tool calls, metadata, and
  unknown part types.
- Edit/regeneration: history excludes superseded; original retained; ordering intact.
- Interrupted assistant message: `status: 'incomplete'` blocks a blind new turn;
  `recovery: 'discard'` proceeds; `recovery: 'continue'` includes it as context.

**Acceptance criteria (§7.3 / §7.4)**

- History survives restart with a persistent custom store.
- Message ordering is deterministic under concurrency.
- Tool calls and results remain associated (verified with a store round-trip).
- Export/import preserves supported content and metadata, with no silent loss.
- Core works with no database; a custom store can be plugged in; storage errors are
  visible.
- No conversation data leaves the process by default.

**DoD:** contract tests pass against both `MemoryStore` and the example file store;
the storage documentation is complete enough for a third party to implement it
without reading core source.

---

## 5. Phase M3 — Streaming and Cancellation

**Objective:** a normalized, ordered, cancellable event stream with documented
lifecycle semantics, consumable as an async iterable or a `ReadableStream`.

**Features / work items**

- Engine stream framing: `streamId`, `messageId`, `seq`, `step-start`/`step-finish`.
- Adapter stream parsing for all three providers (SSE decoding, delta assembly,
  multi-part handling).
- `chatStream()`: placeholder persistence, event emission, finalization on
  completion/failure/cancel.
- Cancellation: `AbortSignal` through engine → adapter → `fetch`; partial message
  persisted as `cancelled`.
- `toReadableStream()` with NDJSON framing and optional SSE framing.
- Stream lifecycle documentation (state diagram + invariants).
- Error events as data (`stream-error`) plus terminal `stream-end`.

**Components affected:** `src/engine` (stream path), `src/kit` (SSE
parser), all three providers, `src/conversation` (finalization).

**Dependencies:** M1 (adapters), M2 (persistence + message lifecycle).

**Deliverables**

- Streaming example for Node and an HTTP route example (Hono or plain `node:http` —
  decision in `OPEN_QUESTIONS.md` Q20), returning `toReadableStream()`.
- "Interrupted responses" guide: how to detect `incomplete`, `failed`, `cancelled`.
- Explicit statement that durable resumption is not in v0.1 (only the `EventStore`
  interface exists).

**Tests required**

- Chunk fragmentation: split provider bytes at arbitrary offsets (including mid-UTF-8
  sequence, mid-SSE `data:` line, mid-JSON) and assert identical events. Property-
  based over random split points.
- Invariants: `seq` contiguous from 0; `stream-start` first; exactly one terminal
  event; nothing after `stream-end`; exactly one of `message-finish`/`stream-error`.
- Cancellation at three points: before first byte, mid-text, during finalization.
  Assert message status, persisted parts, and terminal event each time.
- Provider mid-stream error → `stream-error` + `stream-end{failed}`, partial text kept.
- No retry after first emitted event (asserted by counting `fetch` calls).
- Backpressure: a slow consumer does not cause unbounded buffering (assert bounded
  queued chunks with a synthetic fast producer).
- All three providers produce the same event sequence for an equivalent fixture.

**Acceptance criteria (§7.5)**

- Consumers distinguish completion, failure, cancellation.
- Partial output is explicit (`status`, partial parts).
- Tool events… (deferred to M4, which adds tool events to the same union — the union
  is defined now so no consumer change is needed).
- Provider stream errors become SDK errors.
- Fragmented and interrupted streams are covered by tests.

**DoD:** lifecycle invariants enforced by a single reusable test harness
(`assertStreamInvariants(events)`) that every adapter's tests call.

---

## 6. Phase M4 — Tool Execution Lifecycle

**Objective:** model-requested tools are validated, optionally approved, executed
under hard limits, deduplicated, persisted, and returned to the model — as a
controlled state machine.

**Features / work items**

- `defineTool()` + Standard Schema input validation (strict mode, unknown-key
  rejection).
- Tool loop: `maxSteps`, step timeout, total timeout, concurrent execution limit,
  `toolChoice` mapping, `finishReason: 'step-limit'`.
- Execution ledger and duplicate protection (per-run key).
- Approval flow: `'always'`, `'never'`, predicate; streaming two-phase
  `tool-approval-request`/`approve()`; `onToolApproval` for non-streaming.
- Tool result serialization (JSON + text), output size limits, `isError` results.
- Persistence of tool-call and tool-result parts, including across restarts.
- `ToolExecutionError` taxonomy (`validation | execution | timeout | denied |
  duplicate | cancelled`).
- Multi-tool and parallel tool calls per step.
- `providerOptions` for provider-specific tool config, never losing unknown fields.

**Components affected:** `src/tools`, `src/engine` (step loop), all providers
(tool schema mapping + tool-call parsing), `src/conversation`.

**Dependencies:** M3 (stream events), M2 (persistence).

**Deliverables**

- Tools guide with a complete worked example (search + fetch + a "dangerous" tool
  requiring approval).
- Adapter tool-schema mapping documented per provider (any semantic differences
  surfaced, e.g. strict-mode support differences).
- Explicit doc section: "exactly-once across process restarts is not provided; use
  `toolCallId` for application-level idempotency".

**Tests required**

- Validation: invalid input → `TOOL_INPUT_INVALID`, `execute` never called (spy).
- Unknown keys rejected in strict mode; coerced/accepted where schema allows.
- Approval: denied → `TOOL_DENIED` result with `isError`, model receives it, run
  continues; approval timeout → deny; non-streaming without `onToolApproval` throws
  before any network call.
- Limits: `maxSteps` → `step-limit` warning, no infinite loop; tool timeout →
  `TOOL_TIMEOUT`; total timeout cancels the run; concurrency never exceeds the limit
  (instrumented with a counter).
- Duplicate: model repeats the same `toolCallId` → one execution, second result is
  `reason: 'duplicate'`.
- Failure isolation: a throwing tool does not crash the run; error reaches the model
  and the result.
- Persistence: after restart, tool-call/result pairs are still associated and usable
  as context.
- Parallel tool calls: results ordered deterministically regardless of completion
  order.
- Non-idempotent tool is never retried after an uncertain failure (assert `execute`
  called once).

**Acceptance criteria (§7.6)**

- Invalid arguments rejected before execution.
- Max steps and timeouts enforced.
- Sensitive actions can require approval.
- Tool results persisted with the conversation.
- Tool failures distinguishable from model failures.

**DoD:** the tool state machine has a test per transition; the guide's example runs
end-to-end against the mock provider in CI.

---

## 7. Phase M5 — Structured Output, Testing Toolkit, Contract Suite

**Objective:** typed structured output end-to-end, plus everything a developer (and
this project) needs to test AI flows without live credentials.

**Features / work items**

- `OutputSpec` mapping (`native` / `json-mode` / `prompt` / `unknown` fallback) and
  Standard Schema validation with typed issues.
- `outputMeta.providerEnforced` exposure; `rawText` retention with redaction option;
  bounded opt-in repair (max 1 attempt, visible as an extra step).
- `lyrionix/testing`:
  - `mockProvider()` — scripted turns, capabilities declaration, latency injection,
    hang/timeout simulation, error injection by `code`.
  - `scriptedStream()` — deterministic chunk scripts (text, reasoning, tool calls,
    partial-then-error).
  - Fixture helpers: `createFixtureFetch()`, request recording format, fixture
    regeneration command.
  - `runProviderContract()` — the shared adapter contract suite, parametrized by
    declared capabilities.
- Each adapter runs the contract suite against fixtures; the live workflow runs it
  against real APIs.
- Capability matrix generator: contract-run results → Markdown table with provider,
  model, test date, SDK version, status, known limitations.
- Example application tested entirely with the mock provider (no keys).

**Components affected:** `src/output`, `src/testing`, all adapters,
`scripts/build-capability-matrix.mjs`, docs.

**Dependencies:** M1 (adapters), M3 (streams), M4 (tools) — the contract suite covers
all of them.

**Deliverables**

- `lyrionix/testing` shipped with documented, stable fixtures.
- `CONTRACT-TESTS.md` explaining how to run the suite for a community adapter.
- Generated compatibility matrix in docs (initially: 3 providers × curated models).
- Structured output guide (native vs emulated, validation errors, repair).

**Tests required**

- Structured output: valid → typed value; invalid → `STRUCTURED_OUTPUT_INVALID` with
  field paths; `providerEnforced` is `false` in prompt mode; repair attempt is capped
  and produces exactly one extra step; original output retained.
- Schema conversion: Zod schema → expected JSON Schema; unsupported schema construct
  → clear `INVALID_REQUEST_SCHEMA` (not a crash).
- Mock provider determinism: identical script → identical events, byte-for-byte
  (guards against nondeterministic fixture use in downstream projects).
- Contract suite self-test: a deliberately broken fake adapter fails the suite for
  every capability it wrongly claims (proves the suite has teeth).
- Capability matrix generation is reproducible from fixtures (no timestamps that
  change on every run beyond the documented test date).

**Acceptance criteria (§7.7 / §7.10)**

- Invalid output never presented as validated data.
- Validation errors identify failing fields.
- Unsupported provider features surfaced, not emulated silently.
- Repair is bounded and opt-in.
- Developers can test application flows with no API keys.
- Adapters pass the shared contract suite for the capabilities they claim.
- Fixtures are stable and documented.

**DoD:** a brand-new contributor can add a fake provider adapter and run the contract
suite using only the docs — validated by having someone actually do it in review.

---

## 8. Phase M6 — Hardening, Documentation, and v0.1.0

**Objective:** make the published release match every checkbox in `lyrionix.md` §11,
including the quality criteria — not just functional ones.

**Features / work items**

- Security review pass: credential redaction audit (all error paths), browser guard
  verification by bundling an app that imports a provider, log-content default audit,
  `npm audit` + license check, dependency review.
- Runtime claim verification: browser bundle guard, Node 22/24, edge-like suite;
  publish only claims that pass (and name the check).
- Docs completion: getting started, providers, chatbot, persistence, streaming,
  tools, structured output, errors, security, runtime compatibility, capability
  matrix, migration notes.
- Runnable examples verified in CI (each example type-checks and runs against the
  mock provider).
- Known-limitations page (mandatory, generated partly from the capability matrix).
- Performance sanity: bundle size budget, first-request overhead, stream throughput
  sanity check (documented numbers, no marketing claims).
- Release mechanics: version 0.1.0, Changesets, provenance, GitHub release, npm
  dry-run verification, `README.md` rewrite (see note below).

**Note on the existing `README.md`:** it is currently UTF-16LE encoded and contains
only `# Lyrionix`. It is preserved untouched during planning. Replacing it with a
UTF-8 README is part of M6 (it is documentation, not implementation), and should
also add `.gitattributes` to prevent encoding regressions.

**Components affected:** all (audit), docs, examples, CI, release config.

**Deliverables**

- v0.1.0 published to npm as the single `lyrionix` package, with provenance and a
  changelog.
- Docs site deployed (hosting decision in `OPEN_QUESTIONS.md` Q11).
- Security review write-up in the repo (`SECURITY.md` + review notes).
- Capability matrix + known limitations published.

**Tests required**

- The §11 acceptance checklist is executed as a scripted end-to-end suite
  (`test/mvp-acceptance/`) covering every functional checkbox, run against fixtures
  (and once live before release).
- Quality checks: secret-scan test (planted keys in every error path), interrupted
  stream tests, duplicate/failed tool tests, storage failure/concurrency tests.
- Docs snippet type-check job green.
- `pnpm pack` inspection: no stray files, correct `exports`, correct `engines`.

**Acceptance criteria:** the complete §11 checklist, with each item linked to its
automated test or documented manual verification.

**DoD:** `v0.1.0` tag exists; `npm install lyrionix` into a clean project succeeds and
the getting-started example runs verbatim (ESM and CJS); all §11 boxes checked and
traceable.

---

## 9. Spec Coverage Map (Nothing Silently Dropped)

### 9.1 §11 functional acceptance

| §11 requirement | Phase |
| --- | --- |
| Configure each of the three providers | M1 |
| Text generation with all three | M1 |
| Basic chat with all three | M2 (non-stream) + M3 (stream) |
| Consistent documented response representation | M0 (types) + M1 (behavior) |
| Provider-specific information accessible | M1 |
| Conversations/messages create, retrieve, delete | M2 |
| In-memory storage without a database | M2 |
| Custom storage implementation connectable | M2 |
| Streaming lifecycle semantics documented | M3 |
| Cancellation supported and tested | M3 |
| Tool arguments validated before execution | M4 |
| Tool execution limits enforced | M4 |
| Approval for sensitive tools | M4 |
| Structured output validated | M5 |
| Errors normalized, provider context retained | M1 + M3 |
| Retry and timeout bounded | M1 (generate) + M3 (stream start) |
| Model capabilities discoverable | M1 |
| Mock provider + deterministic fixtures | M5 |
| Adapters pass contract tests for claimed capabilities | M5 |

### 9.2 §11 quality acceptance

| §11 requirement | Phase |
| --- | --- |
| No secrets in logs or browser bundles by default | M1 (design) + M6 (audit) |
| No silent data loss in export/import | M2 |
| Tests cover interrupted streams and partial responses | M3 |
| Tests cover duplicate and failed tool execution | M4 |
| Tests cover storage failures and concurrent updates | M2 |
| Runtime support claims backed by automated tests | M6 |
| Documentation examples executable and verified | M6 |
| Known limitations published | M6 |

### 9.3 §7.3 requirements not in the §11 checklist

`lyrionix.md` §7.3 (P0) requires **message editing and regeneration support**, but
§11's checklist omits them. Requirement §7.3 wins: both are implemented in **M2**
(data model + service + history semantics), with no UI-level branching. This is
recorded in `OPEN_QUESTIONS.md` Q10 because the branching model is a product
decision, not just a technical one.

---

## 10. Post-MVP (P1) — Sequence Only, Not Committed Dates

Ordered by dependency and by differentiation value; each item is its own
specification before implementation.

| # | Item | Depends on | Notes |
| --- | --- | --- | --- |
| P1-1 | **Portable message format completion + migration report** (§7.11/7.12) | M0 part types | Types exist; adapters must populate reasoning/media/citations; conversion report becomes user-facing |
| P1-2 | **Provider compatibility matrix automation** (§7.14) | M5 contract suite | Extend from fixtures to scheduled live runs; publish dated results per SDK version |
| P1-3 | **Usage & cost intelligence** (§7.17) | M1 usage | Versioned local pricing data; label every figure "estimate"; no remote pricing fetch by default |
| P1-4 | **Developer diagnostics** (§7.18) | M1 logger, M4 ledger | Lifecycle event hooks; redacted request snapshots; optional OTel bridge |
| P1-5 | **Context management** (§7.15) | M2 history | Token estimation with explicit `estimated` provenance; truncation + summarization hooks; "which messages were omitted" reporting |
| P1-6 | **Resumable streaming** (§7.13) | M3 + `EventStore` | Durable event persistence adapter; `afterSeq` replay; duplicate suppression; docs on the replay-vs-regeneration distinction |
| P1-7 | **Provider routing & fallback** (§7.16) | M1 capabilities, P1-3 | Never retry side-effecting tools; capability- and policy-aware; visible provider switch |
| P1-8 | **File / SQLite / Postgres storage adapters** (§7.4 follow-up) | M2 contract | Separate packages; Node-only for file/SQLite; must pass the same store contract suite |
| P1-9 | **`openai-compatible` adapter** (new `lyrionix/openai-compatible` subpath) | M1 | Covers most self-hosted/third-party OpenAI-shaped APIs cheaply |
| P1-10 | **Middleware / extension hooks** | M3, M4 stable | Design after the loop is stable; today's seams are the fallback |

---

## 11. Long-Term (P2)

Not designed yet; listed to keep the architecture honest. Each requires its own spec
and must not leak into core prematurely.

- Embeddings + vector-store contract (§7.19)
- RAG toolkit: loaders, chunking, citation-preserving context assembly (§7.20)
- Agents and workflows: checkpoints, approvals, recovery (§7.21) — explicitly
  *optional*, never required for chat
- Multimodal I/O beyond input parts: audio in/out, transcription, speech (§7.22)
- Evaluation toolkit: datasets, assertions, tool-use evaluation, regression (§7.23)
- Extension ecosystem: community adapters, compatibility requirements, support policy
  (§7.24)
- Additional official providers beyond the initial three

---

## 12. Milestone Gates (What "Approved to Continue" Means)

| Gate | Must be true |
| --- | --- |
| M0 → M1 | Contracts merged and signed off; packaging + pack-smoke green (ESM, CJS, bundled, types); ADRs accepted |
| M1 → M2 | Three providers pass fixture contract for text generation; error/retry/timeout policy reviewed; live smoke recorded |
| M2 → M3 | Store contract tests pass on two independent implementations (memory + example file store) |
| M3 → M4 | Stream invariants harness green for all three adapters; cancellation matrix complete |
| M4 → M5 | Tool state machine fully covered; duplicate-execution and approval tests green |
| M5 → M6 | Every adapter passes the shared contract suite for declared capabilities; mock provider stable |
| M6 → v0.1.0 | Every §11 checkbox traceable to a test or documented manual check; security review complete |

Any gate failure sends work back to that phase; later-phase work does not begin on an
unmet gate. This is the main protection against the spec's own top risk ("scope
becomes too large").
