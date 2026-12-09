# Lyrionix --- Product Vision & Feature Specification

> **Working name:** Lyrionix\
> **Tagline:** One interface. Reliable AI experiences. Your data, your
> rules.\
> **Status:** Product specification (revised after the product-identity
> clarification)\
> **Document type:** Product vision, requirements, feature scope and
> roadmap\
> **Revision:** 2026-12-08 — see §19 for the change log\
> **Important:** The name is provisional. Check npm, GitHub, domain and
> trademark availability before adopting it.

------------------------------------------------------------------------

## 0. Product Identity (normative)

This section is the authoritative statement of **what kind of product**
Lyrionix is. Where any other section could be read as describing a
service, this section wins.

**Lyrionix is a JavaScript/TypeScript library distributed as an npm
package.** A developer installs it into an application they already own
and build:

```bash
npm install lyrionix
```

...and imports it into their own code:

```typescript
import { Lyrionix } from "lyrionix";
import { openai } from "lyrionix/openai";

const ai = new Lyrionix({
  providers: { openai: openai({ apiKey: process.env.OPENAI_API_KEY }) }
});

const response = await ai.generate({
  model: "openai/<model-id>",
  prompt: "Explain JavaScript"
});
```

*Illustrative only.* The exact names and shapes are defined by the
architecture and remain open to review; they are not requirements
created by this example.

The Axios comparison is an **analogy about the product category**, not
about the feature set: Axios is a library a developer installs to avoid
re-implementing HTTP handling. Lyrionix is a library a developer
installs to avoid re-implementing AI provider integration, conversation
handling, streaming, tool execution, validation and reliability logic.

### Normative consequences

1. **The library is the product.** There is no companion product that
   the library depends on.
2. **No mandatory infrastructure.** Lyrionix does not require a
   Lyrionix-hosted backend, proxy, database, dashboard or service, and
   there is no Lyrionix account or Lyrionix API key to obtain. There is
   nothing for the developer to sign up for. (Provider credentials are
   the developer's own, supplied by the application.)
3. **No framework dependency.** Lyrionix must be usable from a plain
   Node.js script, a CLI, a serverless function, an edge worker, a
   desktop app or any web framework. It must not require Express, Hono,
   Next.js, React, Vue or any other framework, and must not ship
   framework-specific entry points.
4. **Developer-owned runtime.** Credentials, storage, networking,
   deployment and process lifecycle belong to the application. Lyrionix
   supplies abstractions, defaults and adapters; it never becomes the
   place where the developer's application runs.
5. **Portability is a claim about runtimes, not about a hosted
   platform.** Supported environments are documented explicitly and
   tested; they are not assumed to behave identically.
6. **No unnecessary complexity.** Every abstraction, dependency and
   default must serve a developer need that is stated in this
   specification.

### Explicitly not Lyrionix

Lyrionix is **not**: a website, a SaaS product, a hosted API, a gateway
or proxy service, a conversation database, an account or identity
system, an admin dashboard, a deployment platform, a CLI-only tool, or a
framework. Features that would require any of those are out of scope by
definition, even if they would be convenient.

------------------------------------------------------------------------

## 1. Executive Summary

Lyrionix is an open-source JavaScript/TypeScript **library** (the npm
package `lyrionix`) intended to help developers build complete
AI-powered features without repeatedly implementing provider
integration, conversation handling, streaming, tool execution,
persistence, validation and reliability logic themselves.

The product is designed for developers building real applications:
chatbots, SaaS products, e-commerce assistants, internal tools, support
systems and AI-powered workflows.

Lyrionix should work with multiple AI providers through a consistent
developer experience while preserving meaningful provider-specific
capabilities. It should not pretend that every model behaves
identically. Instead, it should make differences visible, discoverable
and manageable.

The product direction is **complete and powerful**, but approachable:
simple tasks should require little code, while advanced users should
retain control over execution, data, storage, tools and
provider-specific options.

### Product promise

**Build AI features without rebuilding the infrastructure around every
AI request.**

### Strategic positioning

A reliable, provider-independent library for AI features inside
applications, with particular emphasis on:

1.  Reliable conversation and message handling.
2.  Portable data and developer-controlled storage.
3.  Consistent, recoverable streaming.
4.  Safe and observable tool execution.
5.  Honest provider/model capability compatibility.
6.  Testing AI features without depending on live provider calls.

------------------------------------------------------------------------

## 2. The Problem

Developers adding AI features to applications repeatedly face several
connected problems.

### 2.1 Provider fragmentation

Different providers expose different request formats, response
structures, model capabilities, error formats, streaming events,
tool-calling behavior and usage metadata.

A developer who supports multiple providers often has to write and
maintain separate integration logic, then build another layer to
normalize the results.

### 2.2 Conversation complexity

A production chatbot is more than sending a prompt and displaying a
response. It needs:

-   Conversation identity and ownership.
-   Message history and ordering.
-   System instructions and context.
-   Tool calls and their results.
-   Message edits and regeneration.
-   Pagination and long conversations.
-   Persistence and deletion.
-   Context-window management.
-   Safe handling of partial or interrupted responses.

### 2.3 Streaming reliability

Streaming can be interrupted by network failures, browser refreshes,
timeouts or provider errors. Applications need a reliable way to
represent partial output, tool events, cancellation, retries and
recovery.

### 2.4 Tool execution complexity

AI tools connect model output to real application behavior. They
introduce validation, permissions, timeouts, duplicate execution risks,
approval flows and audit requirements.

### 2.5 Inconsistent structured output

Models may return invalid JSON, incomplete fields or values that do not
satisfy the application's schema. Developers need validation and
predictable error handling rather than trusting generated output.

### 2.6 Production operations

Applications need understandable errors, bounded retries, request
cancellation, usage information, debugging and tests. These concerns are
easy to overlook in prototypes and expensive to retrofit later.

### 2.7 Testing difficulty

Tests that call live AI providers can be slow, expensive and
nondeterministic. Developers need mocks, recorded responses, replay and
contract tests to verify their own application logic.

------------------------------------------------------------------------

## 3. Target Users

### Primary audience

JavaScript and TypeScript developers building applications with AI
features.

### User groups

  -----------------------------------------------------------------------
  User                                Main need
  ----------------------------------- -----------------------------------
  Full-stack developer                Add an AI assistant to an existing
                                      application

  Backend developer                   Build reliable AI services and tool
                                      execution

  Frontend developer                  Consume streaming responses and
                                      render messages

  SaaS developer                      Manage conversations, users,
                                      persistence and usage

  AI application developer            Combine providers, tools, retrieval
                                      and workflows

  Open-source contributor             Add providers, storage integrations
                                      and extensions
  -----------------------------------------------------------------------

### Initial use cases

-   Customer-support chatbot.
-   E-commerce shopping assistant.
-   Internal company knowledge assistant.
-   Personal productivity assistant.
-   AI feature inside an existing SaaS product.
-   Application that lets users switch between AI providers or models.

------------------------------------------------------------------------

## 4. Product Principles

**Principle 0 (normative): Library, not a platform.** Lyrionix is
installed into a developer's application and runs there. It provides no
hosted component, requires no account, and imposes no framework. Every
principle below is subordinate to this one; a feature that only works
by making Lyrionix a service is not a Lyrionix feature.

1.  **Provider independence:** Applications should not need to rewrite
    their entire AI integration when changing providers.
2.  **No false equivalence:** Provider and model differences must be
    explicit. Unsupported features must not silently appear supported.
3.  **Developer ownership:** Developers control their API credentials,
    data, storage, tools and business rules.
4.  **Portable conversations:** Conversation data should be exportable
    and should preserve information that cannot be represented
    uniformly.
5.  **Safe by default:** Tool execution, retries and persistence must
    avoid unsafe implicit side effects.
6.  **Simple first, powerful when needed:** Common tasks should be easy;
    advanced controls should remain available.
7.  **Modular adoption:** Developers should be able to use individual
    capabilities without adopting an entire agent framework.
8.  **Runtime awareness:** Browser, server and edge environments have
    different security and capability constraints.
9.  **Observable behavior:** Developers should be able to understand
    what happened during a request.
10. **Testability:** Important behavior should be testable without live
    provider calls.
11. **Open ecosystem:** Provider and storage integrations should be
    extensible without depending on a single vendor.
12. **Honest documentation:** Compatibility, limitations and maturity
    must be documented accurately.

------------------------------------------------------------------------

## 5. Product Scope

Lyrionix aims to cover the lifecycle of AI features, from the first
model request to the operational concerns of a production application.

### In scope

-   A single installable npm package whose provider integrations are
    optional subpath entry points, so a developer installs one package
    and pays (in bundle size) only for the providers they import.
-   Provider integration and model selection.
-   Text generation and chat.
-   Conversation and message management.
-   Storage and persistence integrations.
-   Streaming and cancellation.
-   Tool definition, validation and execution lifecycle.
-   Structured output and schema validation.
-   Context management.
-   Errors, retries and timeouts.
-   Provider capability discovery.
-   Usage metadata.
-   Mocking and testing utilities.
-   Later: embeddings, retrieval, agents, workflows, multimodal support
    and observability.

### Out of scope

Lyrionix should not attempt to become:

-   A hosted AI model provider.
-   A Lyrionix-operated proxy, gateway, API relay or credential broker
    (a developer may write their own; Lyrionix does not ship or run one).
-   A dashboard, admin UI, CLI-as-a-service, or deployment platform.
-   A proprietary cloud database for user conversations.
-   A mandatory application backend.
-   A replacement for the application's business logic.
-   A user/identity management platform.
-   A payment, order-management or CRM system.
-   A model-training platform.
-   A vector database.
-   A promise that AI-generated output is always correct.
-   An autonomous system allowed to perform sensitive actions without
    application-defined controls.

The application developer remains responsible for domain data,
authorization, business rules and decisions about what tools are allowed
to do.

------------------------------------------------------------------------

## 6. Core Product Experience

A developer should be able to add Lyrionix to an application and
progressively adopt more capabilities.

### Example: installing and configuring

1.  The developer installs one package: `npm install lyrionix`.
2.  They import the client from the package root and one or more
    provider adapters from provider subpaths.
3.  They pass the credentials their application already manages (an
    environment variable, a secret manager, or a server-side session
    token). No account, project registration or remote configuration is
    involved.
4.  They can run the same application code against the mock provider in
    tests without any credentials.

### Example: adding an AI assistant

1.  The developer configures one or more providers.
2.  The application creates or retrieves a conversation.
3.  The user submits a message.
4.  Lyrionix prepares the model request using the conversation
    context.
5.  The selected provider generates a response.
6.  If the model requests a tool, Lyrionix validates and executes it
    according to the application's policy.
7.  Tool results are returned to the model when appropriate.
8.  The response is streamed or returned as a complete result.
9.  The conversation is persisted using the configured storage.
10. The application receives a normalized result, usage metadata and
    relevant execution information.

The developer should be able to inspect, customize or replace each
important part of this process.

### Example: changing providers

A developer should be able to switch providers without rewriting the
whole conversation feature. Model-specific settings and unsupported
capabilities must be surfaced rather than silently discarded.

### Example: interrupted response

If a response is interrupted, the application should be able to
determine whether it completed, failed, was cancelled or remains
recoverable. Where durable event storage is configured, the application
should be able to resume from a known event position without duplicating
already-delivered events.

------------------------------------------------------------------------

## 7. Feature Catalogue

Features are grouped by product capability and priority. Priority
indicates product sequencing, not a claim that every feature must ship
in the first release.

# P0 --- MVP: Reliable AI Application Foundation

## 7.1 Provider Integration

**Purpose:** Give developers one consistent way to configure and call
supported providers.

Required capabilities:

-   Initial official integrations: OpenAI, Anthropic and Google Gemini.
-   Consistent provider configuration.
-   Model selection.
-   Secure credential configuration.
-   Provider-specific options when needed.
-   Normalized request and response metadata.
-   Clear provider errors.
-   Provider capability declarations.
-   Ability to access provider-specific response details when
    normalization is insufficient.

Acceptance criteria:

-   A developer can perform supported text generation with each initial
    provider.
-   Common request options have consistent semantics where possible.
-   Provider-specific options are not silently lost.
-   Unsupported operations are reported clearly.
-   Credentials are not exposed in browser bundles or logs by default.

## 7.2 Unified Generation and Chat

Required capabilities:

-   Single-turn text generation.
-   Multi-message chat.
-   System, user and assistant messages.
-   Configurable model parameters where supported.
-   Consistent response representation.
-   Request metadata and usage information when available.
-   Cancellation through an application-provided signal.

Acceptance criteria:

-   The same basic application flow can work with each initial provider.
-   The response identifies the provider and model used.
-   Missing usage metadata is represented as unavailable, not invented.
-   Cancellation is distinguishable from provider failure.

## 7.3 Conversation Management

Required capabilities:

-   Create, retrieve, list and delete conversations.
-   Append and retrieve messages.
-   Stable conversation and message identifiers.
-   Message roles and typed content parts.
-   Timestamps and application metadata.
-   Pagination for long histories.
-   Message editing and regeneration support.
-   Preserve tool calls and tool results.
-   Conversation export and import.
-   Clear handling of incomplete or interrupted assistant messages.

Acceptance criteria:

-   Conversation history survives application restarts when persistent
    storage is configured.
-   Message ordering is deterministic.
-   Tool calls and results remain associated.
-   Export followed by import preserves supported content and metadata.
-   Deletion behavior is documented and testable.

## 7.4 Storage

**Product decision:** Provide storage *behavior* in the library, while
the developer owns where persistent data lives. Lyrionix ships an
in-memory default and a documented contract; it does not ship, host or
operate a database, and no conversation data is ever sent to a
Lyrionix-operated service.

MVP capabilities:

-   In-memory storage available by default, clearly documented as
    non-durable across process restarts.
-   A documented custom storage contract that a developer can implement
    over their own database, filesystem, object store or existing data
    layer.
-   Storage operations for conversations and messages.
-   Safe handling of concurrent updates.
-   Clear persistence semantics.
-   Data export and deletion support.

Potential early follow-up:

-   Local file storage for supported server environments.

Later integrations may include SQLite, PostgreSQL, MongoDB and Redis.
These should be optional integrations, not mandatory dependencies.

Acceptance criteria:

-   The core experience works without a database.
-   Developers can connect their own storage implementation.
-   No conversation data is sent to a Lyrionix-operated cloud service.
-   Storage errors are visible and do not silently pretend data was
    persisted.

## 7.5 Streaming

Required capabilities:

-   Normalized stream events.
-   Text deltas.
-   Tool-call events.
-   Completion and error events.
-   Cancellation.
-   Clear stream lifecycle states.
-   Backpressure-aware consumption where applicable.
-   Event ordering guarantees within a stream.

MVP boundary:

-   Reliable streaming and cancellation are required.
-   Durable stream resumption can follow once event persistence
    semantics are proven.

Acceptance criteria:

-   Consumers can distinguish completion, failure and cancellation.
-   Partial output is represented explicitly.
-   Tool events are not silently lost.
-   Provider stream errors become understandable SDK errors.
-   Tests cover fragmented chunks and interrupted streams.

## 7.6 Tool Calling

Required capabilities:

-   Define tools with names, descriptions and input schemas.
-   Validate tool arguments before execution.
-   Execute application-provided functions.
-   Return tool results to the model.
-   Support multiple tool calls in a response.
-   Limit execution steps and duration.
-   Control parallel execution.
-   Provide execution status and errors.
-   Support application-defined approval for sensitive operations.

Security requirements:

-   Tool execution must never be treated as inherently safe because a
    model requested it.
-   The application owns authorization and business rules.
-   Tool execution must not be automatically repeated after uncertain
    failures unless safe idempotency behavior is configured.
-   Tool inputs and outputs should be inspectable without leaking
    secrets.

Acceptance criteria:

-   Invalid arguments are rejected before tool execution.
-   Maximum steps and timeouts are enforced.
-   Sensitive actions can require approval.
-   Tool execution results can be persisted with the conversation.
-   Tool execution failures are distinguishable from model failures.

## 7.7 Structured Output

Required capabilities:

-   Request structured output where supported by the provider.
-   Validate returned data against a developer-supplied schema.
-   Return typed validation errors.
-   Preserve the original model output for diagnosis when safe.
-   Clearly distinguish provider-enforced structured output from
    SDK-side validation.

Acceptance criteria:

-   Invalid output is never represented as validated data.
-   Validation errors identify the failing fields.
-   Unsupported provider features are surfaced.
-   Any repair or retry behavior is bounded and opt-in.

## 7.8 Reliability

Required capabilities:

-   Unified error categories.
-   Request timeouts.
-   Bounded retry policies.
-   Respect provider retry hints where available.
-   Cancellation.
-   Rate-limit and temporary-unavailability handling.
-   Request identifiers and diagnostic metadata.
-   Configurable logging hooks.

Acceptance criteria:

-   Retries have a maximum attempt count and bounded delay.
-   Cancellation stops further work where possible.
-   Side-effecting tool operations are not blindly retried.
-   Errors preserve useful provider context without exposing secrets.
-   Timeout, cancellation and provider failure are distinguishable.

## 7.9 Model Capability Registry

Required capabilities:

-   Record capabilities by provider and model.
-   Text, streaming, tools, structured output, image input, audio and
    embeddings where relevant.
-   Represent unknown capability separately from unsupported capability.
-   Expose model limitations to the developer.
-   Keep capability data updateable.

Acceptance criteria:

-   The SDK does not claim unsupported functionality is available.
-   Capability checks happen before unsupported operations when
    possible.
-   Capability information includes provenance or update information.
-   Provider-specific exceptions remain accessible.

## 7.10 Testing Toolkit

Required capabilities:

-   Mock provider.
-   Deterministic fake responses.
-   Simulated streaming.
-   Simulated provider errors and timeouts.
-   Tool execution tests.
-   Conversation persistence tests.
-   Provider adapter contract tests.
-   Fixtures for common response and event shapes.

Acceptance criteria:

-   Developers can test application AI flows without live API
    credentials.
-   Tests can simulate success, failure, cancellation and tool calls.
-   Provider adapters must pass a shared contract suite for the
    capabilities they claim.
-   Test fixtures are stable and documented.

------------------------------------------------------------------------

# P1 --- Production Differentiators

## 7.11 Lossless, Portable Message Format

A major differentiator should be a typed message representation that
preserves more than plain text.

Potential content parts:

-   Text.
-   Reasoning or other provider-specific non-user-facing content, where
    exposed and permitted.
-   Tool call.
-   Tool result.
-   Image reference or image input.
-   Audio input and output.
-   File/document reference.
-   Citation or source reference.
-   Custom provider-specific part.

Requirements:

-   Preserve unknown provider-specific fields.
-   Preserve ordering and relationships between tool calls and results.
-   Support serialization and deserialization.
-   Provide explicit conversion warnings when information cannot be
    represented by another provider.
-   Never expose hidden reasoning or internal provider data as
    user-visible content by default.

## 7.12 Conversation Portability and Migration

Enable developers to move conversation data between providers and
compatible systems.

Potential capabilities:

-   Export/import format.
-   Provider metadata preservation.
-   Conversation validation before migration.
-   Conversion report showing unsupported or transformed content.
-   Migration from supported external message formats.
-   No silent loss of tool history or metadata.

## 7.13 Resumable Streaming

Potential capabilities:

-   Stable event IDs.
-   Durable event persistence through an application-configured store.
-   Resume from a last-seen event.
-   Duplicate-event protection.
-   Reconnection support.
-   Explicit incomplete/failed stream state.

Important limitation: resuming delivery of already-generated events is
different from resuming generation at the provider. Provider-side
generation may not be resumable. The SDK must document this distinction.

## 7.14 Provider Compatibility and Conformance Suite

Create a transparent compatibility matrix for each provider/model
capability.

Test dimensions:

-   Text generation.
-   Streaming.
-   Tool calling.
-   Parallel tool calls.
-   Structured output.
-   Cancellation.
-   Usage metadata.
-   Multimodal input.
-   Error normalization.
-   Message round-tripping.

Publish results with:

-   Tested provider/model.
-   Test date.
-   SDK version.
-   Supported/partial/unsupported status.
-   Known limitations.
-   Reproducible test details where possible.

This should become a trust signal, not a marketing claim.

## 7.15 Context Management

Potential capabilities:

-   Token estimation where supported.
-   Context-window limits.
-   Message selection and truncation policies.
-   Summarization hooks.
-   Context compaction.
-   Prioritization rules.
-   Preserve original history when summarizing.
-   Explain which messages were omitted or summarized.

The SDK must not imply that token estimates are exact when the provider
does not expose exact counts.

## 7.16 Provider Routing and Fallback

Potential capabilities:

-   Configurable provider priority.
-   Capability-aware routing.
-   Fallback for selected transient failures.
-   Developer-defined routing rules.
-   Cost and latency preferences.
-   Per-request routing decisions.
-   Routing diagnostics.

Safety requirements:

-   Do not automatically retry non-idempotent tool operations.
-   Do not switch providers if doing so would violate a required
    capability or data policy.
-   Make provider changes visible to the application.
-   Avoid unexpected cost escalation.

## 7.17 Usage and Cost Intelligence

Potential capabilities:

-   Input/output token usage when reported.
-   Cached and reasoning token metadata where available.
-   Provider/model attribution.
-   Estimated cost using versioned pricing data.
-   Missing or approximate usage indicators.
-   Per-conversation aggregation.
-   Application-defined usage limits and hooks.

Cost figures must be labeled estimates unless sourced from authoritative
billing data.

## 7.18 Developer Diagnostics

Potential capabilities:

-   Request lifecycle events.
-   Provider and model metadata.
-   Tool execution timeline.
-   Stream event inspection.
-   Retry and fallback trace.
-   Redacted request diagnostics.
-   Hooks for external observability systems.

Secrets and sensitive user content must be redacted by default.

------------------------------------------------------------------------

# P2 --- Extended AI Ecosystem

## 7.19 Embeddings and Retrieval

-   Unified embedding interface.
-   Embedding provider adapters.
-   Batch embedding.
-   Vector-store integration contracts.
-   Document ingestion hooks.
-   Retrieval interfaces.
-   Metadata filtering.
-   Source attribution.

## 7.20 RAG Toolkit

-   Document loading integrations.
-   Chunking strategies.
-   Metadata extraction.
-   Retrieval orchestration.
-   Context assembly.
-   Citation/source preservation.
-   Retrieval evaluation hooks.

The product should not require one specific vector database.

## 7.21 Agents and Workflows

-   Multi-step execution.
-   Agent state.
-   Tool planning and execution.
-   Workflow definitions.
-   Step limits.
-   Checkpointing.
-   Human approval and handoff.
-   Failure recovery.
-   Execution tracing.

Agents should be an optional layer, not a prerequisite for ordinary
chat.

## 7.22 Multimodal Support

-   Image input.
-   Audio input and output.
-   Transcription.
-   Speech generation.
-   Video or document inputs where providers support them.
-   Capability-aware modality conversion.
-   Clear representation of unsupported modalities.

## 7.23 Evaluation and Quality

-   Test datasets.
-   Expected behavior assertions.
-   Output quality evaluators.
-   Tool-use evaluation.
-   Regression testing.
-   Human review hooks.
-   Provider/model comparisons.

## 7.24 Extension Ecosystem

-   Community provider adapters.
-   Community storage integrations.
-   Middleware extensions.
-   Tool packages.
-   Validation and compatibility requirements.
-   Clear versioning and support policy.

------------------------------------------------------------------------

## 8. The Five Main Differentiators

The project should not claim to be better at everything. Its identity
should be built around a small number of capabilities that can be
demonstrated and measured.

### Differentiator 1 --- Reliable Conversation Engine

A conversation is a durable application resource, not merely an array of
prompt messages.

The engine should preserve message ordering, tool relationships,
metadata, partial responses and portable history.

### Differentiator 2 --- Portable Data

Developers should be able to own, export, inspect, migrate and delete
their conversation data.

Provider-specific information should be preserved rather than discarded
during normalization.

### Differentiator 3 --- Reliable Streaming

Streaming should have explicit lifecycle states, cancellation behavior,
event ordering and, later, durable resumption.

### Differentiator 4 --- Honest Provider Compatibility

The SDK should publish what each provider/model actually supports and
continuously test the adapters against a common contract.

### Differentiator 5 --- AI Testing Toolkit

Developers should be able to test AI application logic with mocks,
deterministic fixtures, simulated streams and controlled failures
without live provider calls.

------------------------------------------------------------------------

## 9. Security, Privacy and Trust Requirements

Security is a product requirement, not an optional enhancement.

### Credentials

-   Never expose provider secret keys in browser code by default.
-   Support secure server-side configuration.
-   Allow short-lived/scoped credentials only where the provider
    supports them.
-   Never log secrets.
-   Redact credentials from errors and diagnostics.

### Conversation data

-   No mandatory Lyrionix-hosted storage.
-   No hidden data collection.
-   Developer-controlled persistence.
-   Clear deletion and export behavior.
-   Avoid retaining sensitive content in logs by default.
-   Document data flow and provider transmission.

### Tool execution

-   Application-defined authorization.
-   Schema validation.
-   Timeouts and execution limits.
-   Approval for sensitive actions.
-   Idempotency controls for retryable operations.
-   Clear audit events.

### Browser and edge environments

-   Explicitly document which capabilities are safe and available in
    each environment, per provider where the answer differs.
-   Do not assume browser code can safely hold provider secrets. A
    library cannot make a secret secret once it is in a browser bundle.
-   Never imply that an API key embedded in frontend code is protected.
-   State browser access per provider (direct, header-gated, or
    proxy-required) based on that provider's actual policy and the
    browser's CORS rules — not on a single global claim.
-   Browser support is for orchestration, rendering, streaming
    consumption and client-side tools; provider credentials remain the
    application's responsibility, normally injected by the developer's
    own server route.
-   Separate user-visible client behavior from privileged server-side
    execution.

### AI output

-   Treat model output as untrusted input.
-   Validate structured data.
-   Never equate a valid schema with a true or safe answer.
-   Do not let generated content bypass application authorization.

------------------------------------------------------------------------

## 10. Developer Experience Requirements

The product should provide two levels of use.

### Installation and package surface

-   One package: `npm install lyrionix`.
-   Provider adapters are subpath imports (`lyrionix/openai`), so the
    default install does not force every provider's code into a bundle.
-   Testing utilities are a subpath import (`lyrionix/testing`), usable
    without credentials.
-   No configuration file, code generation step, account, CLI
    requirement or framework plugin.
-   Works identically when imported from ESM and from CommonJS (see the
    module-format decision in `OPEN_QUESTIONS.md` Q1/Q9).
-   Tree-shakeable: importing the root entry must not pull provider
    adapters into the bundle.
-   Types resolve for both `node16` and `bundler` module resolution.

### Simple path

A developer should be able to make a basic generation or chat request
with minimal configuration.

### Advanced path

Developers should be able to control:

-   Provider-specific options.
-   Model capabilities.
-   Storage.
-   Context handling.
-   Streaming.
-   Tool execution.
-   Retry and timeout behavior.
-   Logging and diagnostics.
-   Middleware and custom integrations.

### Documentation

Documentation should include:

-   Getting started.
-   Provider setup.
-   Chatbot guide.
-   Conversation persistence guide.
-   Streaming guide.
-   Tool calling guide.
-   Structured output guide.
-   Error handling.
-   Security guide.
-   Runtime compatibility.
-   Installation and package layout (including subpath imports).
-   Provider capability matrix.
-   Migration guides.
-   Runnable examples that run against the mock provider without keys.

Documentation must state which features are stable, experimental or
provider-dependent.

------------------------------------------------------------------------

## 11. MVP Definition of Done

The MVP is not complete merely because the library compiles or a demo
works.

### Functional acceptance

-   [ ] A developer can configure each of the three initial official
    providers.
-   [ ] Text generation works with all three providers.
-   [ ] Basic chat works with all three providers.
-   [ ] Responses use a consistent documented representation.
-   [ ] Provider-specific information can be accessed when needed.
-   [ ] Conversations and messages can be created, retrieved and
    deleted.
-   [ ] In-memory storage works without a database.
-   [ ] A custom storage implementation can be connected.
-   [ ] Streaming events have documented lifecycle semantics.
-   [ ] Cancellation is supported and tested.
-   [ ] Tool arguments are validated before execution.
-   [ ] Tool execution limits are enforced.
-   [ ] Sensitive tools can require application approval.
-   [ ] Structured output is validated.
-   [ ] Errors are normalized without losing useful provider context.
-   [ ] Retry and timeout policies are bounded.
-   [ ] Model capabilities are discoverable.
-   [ ] Mock provider and deterministic test fixtures are available.
-   [ ] Provider adapters pass the contract tests for claimed
    capabilities.
-   [ ] Message editing and regeneration are supported without implicit
    data loss (added in the 2026-12-08 revision; §7.3 was already P0).
-   [ ] Multiple tool calls in one response are supported, with
    application-controlled parallel execution (added; §7.6).
-   [ ] Long conversation histories can be paged deterministically
    (added; §7.3).
-   [ ] Requests expose identifiers and diagnostic metadata (added;
    §7.8).
-   [ ] Logging hooks are configurable and redact content by default
    (added; §7.8).
-   [ ] Capability data reports its provenance and update information
    (added; §7.9).
-   [ ] Structured output distinguishes provider-enforced output from
    SDK-side validation (added; §7.7).

### Quality acceptance

-   [ ] No secrets appear in logs or browser bundles by default.
-   [ ] No silent data loss during supported conversation export/import.
-   [ ] Tests cover interrupted streams and partial responses.
-   [ ] Tests cover duplicate and failed tool execution scenarios.
-   [ ] Tests cover storage failures and concurrent updates.
-   [ ] Runtime support claims are backed by automated tests.
-   [ ] Documentation examples are executable and verified.
-   [ ] Known limitations are published.
-   [ ] The published package installs into a clean project and imports
    successfully from both ESM and CommonJS (added).
-   [ ] Public types resolve under both `node16` and `bundler` module
    resolution (added).
-   [ ] The root entry point contains no provider adapter code, verified
    by a bundle check (added).
-   [ ] Browser support is stated per provider and backed by the
    documented check (added).

------------------------------------------------------------------------

## 12. Product Success Metrics

Measure product value rather than feature count.

### Adoption

-   Weekly active projects using the SDK.
-   Number of provider integrations used.
-   Number of production deployments reported by users.
-   Community contributions and integrations.

### Developer experience

-   Time to first successful AI request.
-   Time to implement a persistent chatbot.
-   Documentation task completion rate.
-   Developer-reported integration friction.

### Reliability

-   Provider adapter contract test pass rate.
-   Stream completion and recovery behavior.
-   Data round-trip integrity.
-   Tool execution correctness.
-   Rate of unhandled SDK errors.

### Portability

-   Conversation export/import success rate.
-   Provider migration conversion warnings.
-   Percentage of provider-specific data preserved.

### Testing

-   Percentage of application tests that can run without live provider
    credentials.
-   Mock/replay adoption.
-   Regression defects caught by contract tests.

Do not publish unsupported numerical claims. Establish baselines before
setting targets.

------------------------------------------------------------------------

## 13. Roadmap

> The phases below are the **product-level** sequence. The engineering plan
> that delivers them (contracts, gates, acceptance tests) is
> `ROADMAP.md`, and it is the document to follow for implementation.

### Phase 0 --- Product Definition

-   Finalize product requirements.
-   Define message and conversation semantics.
-   Define provider compatibility policy.
-   Define storage guarantees.
-   Define security boundaries.
-   Write acceptance criteria.

### Phase 1 --- Core AI Experience

-   Initial provider support.
-   Text generation and chat.
-   Consistent response representation.
-   Basic conversation lifecycle.
-   In-memory storage.
-   Custom storage contract.

### Phase 2 --- Production Chat

-   Streaming.
-   Cancellation.
-   Tool calling.
-   Structured output.
-   Error normalization.
-   Timeouts and bounded retries.

### Phase 3 --- Trust and Reliability

-   Provider capability registry.
-   Provider contract suite.
-   Mock provider and testing utilities.
-   Conversation export/import.
-   Data integrity tests.
-   Security review.

### Phase 4 --- Differentiation

-   Lossless message representation.
-   Provider compatibility reports.
-   Resumable streaming where durable event storage is configured.
-   Advanced context management.
-   Diagnostics and usage metadata.

### Phase 5 --- Extended Ecosystem

-   Embeddings.
-   Retrieval and RAG integrations.
-   Provider routing and fallback.
-   Agents and workflows.
-   Multimodal support.
-   Evaluation and extension ecosystem.

------------------------------------------------------------------------

## 14. Competitive Strategy

The market already includes mature projects such as Vercel AI SDK,
LangChain.js, LangGraph, Mastra and TanStack AI.

Lyrionix should not compete by simply claiming to support more
providers or listing more features.

### Competitive approach

  -----------------------------------------------------------------------
  Existing market strength            Lyrionix response
  ----------------------------------- -----------------------------------
  Unified provider APIs               Add compatibility verification and
                                      explicit capability reporting

  Rich agent frameworks               Keep ordinary AI application
                                      development modular and
                                      approachable

  Existing memory/storage options     Focus on portable, developer-owned
                                      conversation data

  Existing streaming APIs             Focus on clear lifecycle semantics,
                                      cancellation and recovery

  Existing tool calling               Focus on validation, safety,
                                      idempotency and execution
                                      visibility

  Existing testing support            Make deterministic AI testing a
                                      first-class product capability

  Existing abstractions               Preserve provider-specific data and
                                      provide escape hatches
  -----------------------------------------------------------------------

### Competitive rule

A feature is not a differentiator merely because it exists in
Lyrionix. It becomes a differentiator when it is measurably more
reliable, easier to use, more portable or more transparent than
available alternatives.

------------------------------------------------------------------------

## 15. Risks and Mitigations

  -----------------------------------------------------------------------
  Risk                                Mitigation
  ----------------------------------- -----------------------------------
  Scope becomes too large             Keep Complete as the vision; ship a
                                      focused MVP

  Competitors move quickly            Focus on measurable quality and
                                      developer trust

  Provider APIs change                Contract tests, version tracking
                                      and adapter maintenance

  False cross-provider equivalence    Explicit capability declarations
                                      and conversion warnings

  Conversation data loss              Round-trip tests, stable formats
                                      and export tools

  Unsafe tool retries                 Idempotency controls and explicit
                                      retry policies

  Browser credential exposure         Secure defaults and clear runtime
                                      guidance

  Cost surprises                      Visible usage metadata and
                                      controlled fallback

  Too many integrations               Require quality and maintenance
                                      criteria for official support

  Difficult documentation             Runnable examples and task-based
                                      guides
  -----------------------------------------------------------------------

------------------------------------------------------------------------

## 16. Project Name and Identity

### Chosen name: Lyrionix

**Lyrionix** is the selected project name and replaces the previous
working name throughout this specification.

The name is intended to feel modern, memorable and broad enough for a
provider-independent AI development library. It does not tie the
project to one model provider, one AI capability or chat alone.

The product identity remains focused on helping developers build
reliable AI-powered applications through a unified, developer-controlled
experience.

**Tagline:** One interface. Reliable AI experiences. Your data, your
rules.

**Naming status:** Selected working name; availability has not yet been
verified. Before public adoption, check npm package availability,
GitHub repository and organization naming, domain availability, and
relevant trademark conflicts.

------------------------------------------------------------------------

## 17. Product Decision Summary

  -----------------------------------------------------------------------
  Decision                            Current direction
  ----------------------------------- -----------------------------------
  Product vision                      Complete AI development library

  Positioning                         Powerful, modular and
                                      developer-controlled

  Primary users                       JavaScript/TypeScript application
                                      developers

  Initial providers                   OpenAI, Anthropic, Google Gemini

  Conversation storage                Built-in behavior plus custom
                                      persistence

  Default storage                     In-memory

  Provider strategy                   Official integrations first

  Core differentiators                Conversation reliability,
                                      portability, streaming,
                                      compatibility and testing

  License intention                   MIT

  Initial release                     Focused production-minded MVP

  Technology stack                    Decided for v0.1 in
                                      `TECH_STACK.md` (TypeScript,
                                      runtime-agnostic, one runtime
                                      dependency); see its verified/
                                      assumed split

  Codebase architecture               Decided for v0.1 in
                                      `ARCHITECTURE.md`

  Package organization                One npm package `lyrionix` with
                                      provider subpath entry points
                                      (`lyrionix/openai`, …). Revised
                                      from a multi-package plan because
                                      the product is one library that a
                                      developer installs once.
                                      Recorded in
                                      `OPEN_QUESTIONS.md` Q27;
                                      requires owner approval

  Distribution model                  Library only. No hosted service,
                                      proxy, database, account or
                                      dashboard (§0)
  -----------------------------------------------------------------------

------------------------------------------------------------------------

## 18. Final Product Statement

**Lyrionix is an open-source library for building reliable AI-powered
applications. It brings provider integration, conversations, streaming,
tools, structured outputs, storage and testing into one
developer-controlled experience. It preserves provider differences
instead of hiding them, keeps application data under the developer's
control, and makes reliability and testability core product
capabilities.**

The goal is not to become another wrapper around model APIs. The goal is
to reduce the difficult, repetitive work required to turn AI model
access into a dependable application feature — inside the developer's
own application, with the developer's own credentials, storage and
deployment.

------------------------------------------------------------------------

## 19. Revision Log

### 2026-12-08 — Product-identity revision

Trigger: clarification that Lyrionix is a JavaScript/TypeScript
**library**, not a website, SaaS product, hosted service or backend
platform.

Changed:

-   Added §0 (normative product identity) and principle 0 in §4.
-   Added installation/package-surface requirements to §10, including
    ESM + CommonJS, subpath imports and tree-shaking.
-   Clarified §5 and §7.4: storage is a library contract plus an
    in-memory default; persistence infrastructure belongs to the
    developer.
-   Replaced the single global browser statement in §9 with a
    per-provider policy requirement, and stated plainly that a key in a
    browser bundle cannot be protected by any library.
-   Added the P0 items that §11 was missing (editing/regeneration,
    multiple tool calls, pagination, request ids, logging hooks,
    capability provenance, provider-vs-SDK structured output) and four
    library-delivery checks (install/import, type resolution, provider-
    free root bundle, per-provider browser claims).
-   Updated §17: technology stack, architecture and package organization
    are now decided for v0.1; distribution model is library-only.

Not changed: the product vision, the five differentiators, the P0/P1/P2
feature catalogue, the out-of-scope list, the success metrics and the
MIT license intention. No new features were introduced; every addition
above restates an existing requirement or makes an existing one
verifiable.
