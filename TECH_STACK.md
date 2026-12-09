# Lyrionix — Technology Stack and Technical Decisions

> **Status:** Proposed (planning only; nothing installed, nothing built)
> **Scope:** Every technology choice needed to ship the MVP defined in `lyrionix.md`
> §7 and §11, plus the choices that would be expensive to reverse later.

Two kinds of statements appear here and are labelled explicitly:

- **[Verified]** — checked against official docs / repositories / registries during
  this analysis (dates noted). Facts decay; re-verify before freezing versions.
- **[Recommendation]** — my judgement, with the reasoning and the alternatives.

---

## 1. Selection Criteria

Applied to every decision below, in priority order:

1. **Stability and maintenance** — active maintainer, credible release cadence,
   no single-maintainer abandonment risk for a critical path.
2. **TypeScript ergonomics** — precise declarations, no `any` leaks in public API,
   `exports`-map support.
3. **Runtime portability** — must not block Node/browser/edge support.
4. **Correctness surface** — an SDK's bugs become users' production bugs.
5. **Dependency cost** — every runtime dependency is a security and compatibility
   liability for a library whose value proposition is reliability.
6. **Contributor accessibility** — the toolchain must be learnable by open-source
   contributors, not just the core team.

Explicit non-criteria: novelty, popularity as a proxy for quality, and "we may need
it later".

---

## 2. Stack Summary

| Area | Choice | Kind |
| --- | --- | --- |
| Language | TypeScript (strict), targeting ES2022+ | Recommendation |
| Module format | Dual ESM + CJS, `"type": "module"` | Recommendation (see §3.2) |
| Node baseline | `>=22` (`engines`) | Recommendation |
| Build | `tsdown` (Rolldown/Oxc), two formats + declarations; `tsc --noEmit` as type authority | Recommendation |
| Repo | Single package `lyrionix`, provider subpath entries | Recommendation (see §8) |
| Versioning/release | Changesets + npm provenance (one version) | Recommendation |
| Runtime deps | `zod` only (internal use); `@standard-schema/spec` (types only) | Recommendation |
| User schemas | Standard Schema v1 + explicit JSON Schema for the wire | Recommendation |
| Streaming | WHATWG `ReadableStream` + async generators | Recommendation |
| Testing | Vitest 5 + fixture-injected `fetch` | Recommendation |
| Lint/format | typescript-eslint (type-aware) + Prettier | Recommendation |
| Docs | Astro Starlight + TypeDoc-generated API reference | Recommendation |
| CI | GitHub Actions (Linux + Windows + macOS matrix on unit tests) | Recommendation |
| Package correctness | `publint` + `@arethetypeswrong/cli` | Recommendation |
| Coverage | `@vitest/coverage-v8` with critical-directory thresholds | Recommendation |

---

## 3. Language and Build

### 3.1 TypeScript **[Recommendation]** — version pinning

Pin an exact TypeScript version; do not use a caret range. The compiler is the
source of truth for the public API, so an unattended compiler upgrade is a
behavioral risk.

**Caveat to verify at implementation time:** as of late 2026 the TypeScript
ecosystem is mid-transition to the native (Go) compiler line — build-tool
comparisons from November/December 2026 reference `typescript@7.x`, and `tsdown`'s
Oxc declaration path benefits from it. Before freezing a version, verify:

- `verbatimModuleSyntax`, `isolatedDeclarations`, `noUncheckedIndexedAccess`,
  `exactOptionalPropertyTypes` all behave as documented;
- `tsdown`'s declaration output is semantically identical to `tsc --emitDeclarationOnly`;
- editor/plugin (VS Code) support for that exact version.

Until that check passes, the safe default is the latest 5.x line. This is recorded
as a blocking pre-implementation check, not a guess.

Recommended `tsconfig.base.json`:

```jsonc
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2022", "DOM"],           // DOM for fetch/ReadableStream types only
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "verbatimModuleSyntax": true,
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "noImplicitOverride": true,
    "noFallthroughCasesInSwitch": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "isolatedModules": true,
    "skipLibCheck": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true,
    "types": []
  }
}
```

Notes on the contentious flags:

- `exactOptionalPropertyTypes` is painful but correct: it prevents
  `{ toolChoice: undefined }` from silently meaning "unset" in a public API where
  that distinction is documented. **[Recommendation: enable.]**
- `noUncheckedIndexedAccess` catches the class of bugs that appears when iterating
  stream chunks and message parts.
- `isolatedDeclarations` **[Recommendation: enable for published packages]**: it
  forces explicit types on every export, which is exactly what an SDK wants, and it
  unlocks the fast Oxc declaration path. Cost: more explicit annotations internally.
  If it proves too disruptive in the engine, it can be limited to the adapter
  directories without affecting consumers.

`skipLibCheck: true` is a deliberate compromise for build speed; it is offset by
`@arethetypeswrong/cli` in CI, which checks the *emitted* declarations as consumers
see them.

### 3.2 Module system: dual ESM + CJS **[Recommendation, revised]**

The first draft recommended ESM-only. That was reconsidered against the clarified
product identity: Lyrionix is a library whose adoption cost *is* the product, and
"CJS consumers" are not the same population as "people running end-of-life Node".

- **The Node floor stays `>=22`.** Node 20 reached end of life on 2026-04-30
  **[Verified: nodejs/Release schedule, Dec 2026]**. Node 22 is Maintenance LTS
  until 2027-04-30; 24 and 26 are supported. Supporting an EOL runtime would mean
  maintaining paths nobody patches.
- **CJS is a module-format question, not a Node-version question.** A Node 22 or 26
  application can still be authored in CJS. ESM-only excludes it for no technical
  reason.
- **The dual-package hazard is removable by design.** Its usual damage is
  `instanceof` failing across two copies. Lyrionix therefore does not make
  `instanceof` part of the contract: every error carries a stable `code` **and** a
  `Symbol.for('lyrionix.error')` brand, checked by `isLyrionixError()`. `Symbol.for`
  resolves through the realm-wide registry, so two copies agree. The second hazard —
  divergent module-level state — cannot occur because there is no module-level
  mutable state; everything lives on the client instance.
- **Cost:** two build outputs and two declaration trees, verified by `attw`. That is
  build configuration, not source complexity.

Consequences, documented for users:

- `import { Lyrionix } from 'lyrionix'` and
  `const { Lyrionix } = require('lyrionix')` both work.
- `exports` uses nested `import`/`require` conditions, each with its own `types`
  (`.d.ts` / `.d.cts`), `sideEffects: false`.
- **[Verify at implementation time]** that tsdown emits `.d.cts` for the CJS format
  and that `attw` reports no "masquerading" or resolution errors under `node16` for
  both conditions. If it does not, the fallback is a second `tsc` declaration pass
  for the CJS tree — still no source change.

**Alternative rejected:** ESM-only. It is simpler, and it is what AI SDK 7 chose
**[Verified: Vercel docs, Dec 2026]**, but for a general-purpose library the
excluded audience is real and the hazard is fixable by design.

### 3.3 Build tool: `tsdown` **[Recommendation]**

**[Verified, Dec 2026]**

- `tsup`'s own README states the project "is not actively maintained anymore.
  Please consider using tsdown instead." Its last substantive release was 8.5.1
  (Nov 2025); 9.0.0 (Oct 2026) was an esbuild/Node-baseline bump.
- `tsdown` is the Rolldown/Oxc-based successor, actively maintained
  (`v0.23.7`, 6 Nov 2026), pre-1.0, MIT, from the VoidZero/Rolldown org.
- It auto-externalizes `dependencies`/`peerDependencies`, bundles devDependencies
  used in code, and auto-generates declarations when a `types` field exists.

Why it fits Lyrionix specifically:

- Six entries × two formats + declarations means build time matters for contributors and CI.
- Declaration generation via Oxc is fast, and `isolatedDeclarations` fits our API
  discipline.
- Zero bundler-specific features are relied on, so **exit cost is low**: if tsdown
  regresses, the fallback is plain `tsc` (see below), a one-config change.

**Risk:** pre-1.0 (0.x). Mitigation: pin the version exactly, keep build config
minimal (`entry`, `format: ['esm', 'cjs']`, `dts: true`, `platform: 'neutral'`,
`treeshake: true`, `clean: true`, `sourcemap: true`), and keep a `build:tsc` fallback
script that runs `tsc -p tsconfig.build.json` into `dist/` so releases are never
blocked by a bundler regression.

**Alternatives considered:**

| Alternative | Why not |
| --- | --- |
| `tsup` | Maintainer-declared unmaintained; declaration build breaks with newer TS. |
| Plain `tsc` only | Perfectly viable and maximally boring, but produces unbundled many-file output; for ESM this is fine, yet it complicates `exports` subpath trees and slows `import` graph resolution slightly. Kept as the fallback. |
| `unbuild`/`obuild` | `unbuild` has had no releases in over a year and points at beta `obuild`. |
| `bunchee` | Actively maintained, but adds a tool with a narrower contributor base for no capability we need. |
| `rollup`/`esbuild` by hand | More config to maintain than the problem justifies. |

### 3.4 Package publishing shape

```jsonc
{
  "name": "lyrionix",
  "type": "module",
  "sideEffects": false,
  "main": "./dist/index.cjs",
  "module": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": {
    ".": {
      "import": { "types": "./dist/index.d.ts", "default": "./dist/index.js" },
      "require": { "types": "./dist/index.d.cts", "default": "./dist/index.cjs" }
    },
    "./openai":    { "import": { "types": "./dist/openai.d.ts",    "default": "./dist/openai.js" },
                     "require": { "types": "./dist/openai.d.cts",   "default": "./dist/openai.cjs" } },
    "./anthropic": { "import": { "types": "./dist/anthropic.d.ts", "default": "./dist/anthropic.js" },
                     "require": { "types": "./dist/anthropic.d.cts","default": "./dist/anthropic.cjs" } },
    "./google":    { "import": { "types": "./dist/google.d.ts",    "default": "./dist/google.js" },
                     "require": { "types": "./dist/google.d.cts",   "default": "./dist/google.cjs" } },
    "./testing":   { "import": { "types": "./dist/testing.d.ts",   "default": "./dist/testing.js" },
                     "require": { "types": "./dist/testing.d.cts",  "default": "./dist/testing.cjs" } },
    "./provider":  { "import": { "types": "./dist/provider.d.ts",  "default": "./dist/provider.js" },
                     "require": { "types": "./dist/provider.d.cts", "default": "./dist/provider.cjs" } },
    "./package.json": "./package.json"
  },
  "files": ["dist", "README.md", "LICENSE"],
  "engines": { "node": ">=22" }
}
```

No `./internal/*` export, no `./node` export until that post-MVP entry is implemented, no deep imports into
`dist`. Subpath exports are additive (minor); removing or renaming one is a major.
The package carries `repository`, `license`, `bugs`, `homepage`, `keywords` (npm
discoverability), and `publishConfig: { "provenance": true }`.

---

## 4. Validation and Data Structures

### 4.1 User-facing schemas: Standard Schema v1 **[Recommendation]**

**[Verified]** Standard Schema is a common interface (`~standard`) designed by the
authors of Zod, Valibot, and ArkType; implemented by Zod ≥3.24, Valibot ≥1.0,
ArkType ≥2.0, Yup, Joi, and others. `@standard-schema/spec` is types-only, so it
adds no runtime weight.

Why:

- Tool `inputSchema` and structured-output schemas are the developer's choice, not
  ours. Locking them to Zod would be the kind of "existing abstraction" coupling
  the spec warns against (§14 competitive strategy).
- No adapter layer to maintain.

Design consequences:

- Public types accept `StandardSchemaV1<Input, Output>`; type inference flows from
  `~standard.types`, so `execute(input)` is typed from the developer's schema.
- Validation does not give us the wire format. Provider tool definitions and
  structured-output APIs take **JSON Schema**, and Standard Schema v1 standardises
  validation, not introspection. Standard JSON Schema (`~standard.jsonSchema`) is the
  emerging extension and is **not** universally implemented yet.
- Therefore the API takes both explicitly: `schema` + `jsonSchema` for structured
  output, and `inputSchema` + `inputJsonSchema` for tools. The wire schema is
  optional and resolved in the order defined in `ARCHITECTURE.md` §11.1a. If neither
  an explicit JSON Schema nor a Standard JSON Schema is available, the call throws
  `INVALID_REQUEST_SCHEMA` before any network request.
- **No built-in Zod-specific converter.** Zod is our internal dependency, so using
  *our* copy's `z.toJSONSchema()` on a caller's schema would silently fail across Zod
  majors or duplicate installations. A Zod user writes
  `jsonSchema: z.toJSONSchema(Input)` with **their** Zod — explicit, correct, and
  version-safe. A first-class helper can be revisited in Q26.
- **[Verify at implementation time]** the Standard JSON Schema extension surface and
  which validator libraries expose it.

### 4.2 Runtime validation library (internal): Zod 4 **[Recommendation]**

**[Verified]** Zod 4 is stable; `4.6.x` released through Oct 2026; core bundle
~5.4 kB gzip (down from ~12.5 kB in v3); `zod/mini` ~1.9 kB; first-party
`z.toJSONSchema()`; `zod/core` available for library authors.

Used for:

- Parsing untrusted provider JSON payloads at the adapter boundary (so a provider
  returning a slightly different shape produces a normalized error rather than
  `undefined` dereferences deep in the SDK).
- Internal config validation of `new Lyrionix()` options.

Not used for: public API schemas (Standard Schema instead), so consumers never see
Zod types in our declarations.

**Alternative considered:** hand-written type guards. Cheaper in bytes, but
provider payloads are large and shifting; hand-rolled guards are where
`as unknown as` bugs breed. Zod's DX for "parse, and give me a precise path on
failure" is worth ~5 kB in a server-side SDK.

**Alternative considered:** `ajv`/`valibot`. `ajv` is JSON-Schema-first (we are
TS-first) and larger; Valibot is excellent but Zod 4's size gap has closed and Zod's
ecosystem/adapter familiarity is higher for contributors.

### 4.3 Internal data representation

- Plain JSON-compatible objects only (no classes, no `Map`, no `Date`) in the
  message/conversation model. Rationale: export/import, storage adapters, and
  cross-process boundaries all require serializability; classes would force codecs
  everywhere.
- Discriminated unions for `ContentPart` and `StreamEvent`, with `type` as the
  discriminant and a `switch` exhaustiveness helper (`assertNever`).
- Branded ID types (`type MessageId = string & { readonly __brand: 'MessageId' }`)
  for compile-time safety without runtime cost.

---

## 5. Streaming

| Concern | Choice |
| --- | --- |
| Transport | `fetch` + `response.body` (`ReadableStream<Uint8Array>`) |
| Parsing | Hand-rolled SSE / NDJSON parsers in `src/kit` |
| Canonical form | `AsyncGenerator<StreamEvent>` |
| Public projections | async iterable + `ReadableStream` |
| Cancellation | `AbortSignal` threaded end-to-end |
| HTTP framing | NDJSON default, SSE option |

**[Recommendation] No streaming library.** TextDecoderStream + a ~100-line SSE
parser is the whole need. Alternatives (`eventsource-parser`, `@microsoft/fetch-event-source`)
are extra dependencies on the critical path, and `EventSource` cannot do POST/auth
headers anyway. Node `Readable` is avoided in core to keep the browser/edge bundle
clean; a Node piping helper lives in the Node entry point post-MVP.

Backpressure: the async generator is pull-based; the `ReadableStream` projection uses
`pull()` so consumers control demand. Adapters must never accumulate the full
response before yielding.

**[Verify at implementation time]** how each provider's streaming endpoint chunks
tool-call arguments (OpenAI-style `arguments` string deltas vs Anthropic's
`input_json_delta` vs Gemini's full-object parts). The contract's
`tool-call-delta`/`tool-call-end` split is designed to absorb both, but the exact
per-provider mapping belongs in each adapter's tests, not in the contract.

---

## 6. Storage

| Layer | Choice |
| --- | --- |
| Contract | `ConversationStore` (see `ARCHITECTURE.md` §10) |
| Default | `MemoryStore` in the root entry (`durable: false`) |
| Future adapters | separate packages (`lyrionix-storage-sqlite`, …) |
| IDs | `crypto.randomUUID()` with type prefixes |
| Ordering | store-assigned `seq` |
| Concurrency | `revision` compare-and-set |

**Why memory storage lives in the root entry, not a separate package:** the MVP
acceptance criteria require that "the core experience works without a database", and
requiring a second install for the default path is friction with no benefit. It is
~150 lines and has no dependencies. If it grows (TTL, persistence, quotas),
extracting it is a non-breaking re-export.

**Why not a database dependency in MVP:** every DB driver is Node-only (breaks
edge), adds a peer dependency, and contradicts "no mandatory backend". SQL adapters
are post-MVP and must be separate packages.

**Cursor format:** opaque base64url of `{seq}`. Never expose raw offsets; that would
lock every future adapter into offset pagination.

---

## 7. Testing and Quality

### 7.1 Test runner: Vitest 5 **[Recommendation]**

**[Verified]** Vitest 5.0 shipped 3 Sep 2026; 5.1 on 2 Nov 2026, 5.1.2 on 25 Nov 2026;
4.1 receives backports. ESM-native, TypeScript without extra transform, first-class
`vi.useFakeTimers`, and projects for splitting unit, contract and integration suites.

Alternatives: `node:test` (no mocking ergonomics, weaker watch/UI, and its assertion
output is harder for contributors), Jest (ESM friction, slower, transform config).

### 7.2 The core testing strategy **[Recommendation]**

This is the design that makes "testable without live keys" (§7.10) real:

1. **Transport injection.** Every adapter takes `fetch` from `CallOptions`. Tests
   pass a fixture-backed fetch: `createFixtureFetch('openai/stream-tool-call')`
   replays recorded SSE bytes. No network, no keys, deterministic.
2. **Recorded fixtures.** Raw provider payloads are recorded once (by a maintainer,
   with a live key) into `test/fixtures/<provider>/<scenario>/{request.json,response.sse,meta.json}`.
   Fixtures are committed and reviewed, so a provider schema change shows up as a
   diff.
3. **Contract suite.** `lyrionix/testing` exports `runProviderContract({ createModel, capabilities })`
   which registers a standard set of tests per capability. Each adapter package runs
   it in its own `test/contract.test.ts` against fixtures, and additionally against
   the live API in the scheduled workflow.
4. **Mock provider.** `mockProvider()` implements `LanguageModel` with a script of
   turns (text, streaming deltas, tool calls, errors, timeouts, hangs). This is the
   *product* feature (§7.10), and the same code is used for our own engine tests.
5. **Engine tests use the mock, not adapters.** Retry, tool loop, cancellation,
   ordering, and persistence logic are tested with a mock model and a fake store, so
   they are fast and provider-independent. Adapter tests only cover wire mapping.

Test layers and their rules:

| Layer | Scope | Speed target | Network |
| --- | --- | --- | --- |
| Unit | Pure functions (mappers, cursors, redaction, schema conversion) | < 50 ms/file | no |
| Contract (fixtures) | Adapter wire mapping + capability claims | < 1 s/file | no |
| Engine integration | Loop/retry/stream/tools against mock provider + memory store | < 2 s/file | no |
| Live smoke | Real APIs, 1 request per provider | minutes | yes, scheduled |
| Runtime smoke | Bundle + execute core in Node/browser-like/edge-like envs | < 30 s total | no |

### 7.3 Coverage **[Recommendation]**

`@vitest/coverage-v8`. Line coverage is a *signal*, not a gate, with two exceptions
that are hard gates:

- `core/src/errors` and `core/src/engine` ≥ 90% branch coverage (these encode
  promises made in the docs).
- Every error `code` in the public enum must be produced by at least one test
  (enforced by iterating the enum and collecting observed codes).

Do not chase 100%: fixture-heavy adapter code and defensive branches inflate it
meaninglessly.

### 7.4 Type and package correctness

- `tsc --noEmit` across the package (the authority, independent of the bundler).
- `publint` — validates `exports`/`files`/`main`/`types` consistency.
- `@arethetypeswrong/cli` — catches ESM/CJS masquerading and type-resolution failures.
  For a dual-format package this must be checked under `node16`/`bundler` **and** both
  the `import` and `require` conditions; a green ESM check alone proves nothing.
- `size-limit` (or a simple gzip budget script) for the root entry and each adapter:
  budget ~25 kB gzip for the root entry, and a per-adapter ceiling set after the first
  measurement. "Small dependency set" is a product claim we should measure.

### 7.5 Runtime compatibility verification **[Recommendation]**

Claims must be tested (§11 quality acceptance). The realistic MVP approach:

1. **Browser-bundle guard:** bundle the root entry and each adapter subpath with
   esbuild (`platform: 'browser'`, `format: 'esm'`) using a plugin that throws on any
   `node:` specifier or Node builtin. Fast, deterministic, catches the main class of
   regressions.
2. **Node:** the full unit + engine suite runs on Node 22 and Node 24.
3. **Edge-like:** run the core engine suite in a `workerd`-based environment
   (Cloudflare's `vitest-pool-workers`) — *if* setup cost stays reasonable; otherwise
   run the suite under `vitest` with `environment: 'miniflare'`-equivalent globals and
   document that a real edge deployment smoke test is manual. Do not claim edge
   support in the README until this is green.
4. **Browser-like:** `happy-dom`/`jsdom` unit run for the message model, stream
   projections, and the per-adapter `browserAccess` guard (throws / warns / allows as
   declared). A real browser cannot be used to prove provider CORS in CI, so those
   three facts are dated manual checks recorded in the compatibility matrix — our own
   guard behaviour is what the automated suite asserts.

Honesty rule: the published runtime matrix lists only environments with a passing
automated check, and names the check.

---

## 8. Package Management, Release, CI

### 8.1 Package manager: pnpm **[Recommendation]**

One package means there is no workspace graph to manage. pnpm is still used because:

- strict `node_modules` (no phantom dependencies) — dependency hygiene is a product
  promise, and phantom deps are how a browser build silently acquires a Node package;
- `--frozen-lockfile` in CI, fast installs, predictable Windows behaviour;
- `pnpm pack` produces the exact artifact the packaging smoke test installs.

**Not adopted:** npm/pnpm workspaces, Turborepo, Nx. With one package they solve
problems that do not exist. Revisit only if ecosystem adapters move in-repo.

### 8.2 Versioning and release: Changesets **[Recommendation]**

- One package, one version. There is no cross-package compatibility matrix for a user
  to reason about and no peer-dependency range to get wrong.
- Human-written changelog entries reviewed in PRs — a trust signal for an SDK.
- `changeset version` + `changeset publish` in CI, with provenance.
- Pre-1.0, a minor may break (documented under `### Breaking`); patches never do.
- A provider-only fix ships as a patch of the whole package. That is the correct
  trade for a library: the user updates one dependency and gets the fix.

**Removed question:** the previous plan's Q13 (lockstep vs independent package
versioning) no longer applies — there is only one package.

### 8.3 CI (GitHub Actions) **[Recommendation]**

`ci.yml` (PR + main), all jobs required:

1. `install` (`pnpm install --frozen-lockfile`) with pnpm store caching.
2. `typecheck` — `pnpm typecheck` (`tsc --noEmit`).
3. `lint` — ESLint + Prettier check.
4. `test` — Vitest with coverage, matrix: `ubuntu` × Node 22/24; plus `windows` and
   `macos` on Node 22 running unit tests only (path/encoding bugs are real on Windows
   — note this repo's own `README.md` is currently UTF-16LE, a live example).
5. `build` — `pnpm build`, then `publint` + `attw` (both `import` and `require`).
6. `runtime` — browser-bundle guard + edge-like suite.
7. `dependency-rules` — import-graph script: the root entry must not reach
   `src/providers/**`, adapters must not import each other or the engine, and no
   universal entry may reach `node:`.
8. `changeset-status` — enforce a changeset on PRs that change published behavior.
9. `pack-smoke` — `pnpm pack`, then install the tarball into three consumer fixtures
   (ESM `import`, CJS `require`, and a bundled browser build) and typecheck each under
   `node16` and `bundler`. This is the job that proves "one install works", and it
   runs on every PR rather than only at release.

`live.yml` (nightly/weekly, secrets-gated, `continue-on-error: false` but not
required for PRs): live smoke per provider, then regenerate the compatibility matrix
artifact. Failures open an issue automatically.

`release.yml`: on `main`, Changesets action opens a "Version Packages" PR; merging it
publishes with provenance and creates GitHub releases.

Security hardening on workflows: `permissions: contents: read` default, OIDC only
where needed, `pull_request_target` never used, actions pinned to commit SHAs, and
`npm publish` restricted to a protected environment.

---

## 9. Documentation and Developer Experience

### 9.1 Docs platform: Astro Starlight **[Recommendation]**

- Content-first, static, no client framework required, very low maintenance — the
  right trade-off for a library whose docs are mostly prose + code.
- Built-in search (Pagefind), i18n scaffolding, versioning support, accessible by
  default.
- Markdown/MDX content lives in the repo and is reviewed like code, satisfying
  "documentation examples are executable and verified" by running doc snippets in a
  test (`examples/` are imported by the docs where possible; MDX code blocks are
  extracted and type-checked).

**Alternatives:** VitePress (also good; less batteries-included search/i18n),
Fumadocs (excellent, but ties docs to Next.js/React and adds a heavier toolchain),
Docusaurus (mature but React-heavy and slower to build).

### 9.2 API reference **[Recommendation]**

TypeDoc from `src/index.ts` entry points, emitted as Markdown into Starlight. No
hand-maintained API pages (they rot immediately). Hand-written guides carry the
narrative (getting started, providers, chat, storage, streaming, tools, structured
output, errors, security, runtime, capability matrix, migration).

Doc snippets are compiled: a CI job extracts TS code fences with a
`// @verify` marker and type-checks them against the built packages. Unmarked
fences are treated as prose and excluded, so we never publish a snippet nobody
verified.

### 9.3 Playground **[Recommendation: defer]**

A browser playground cannot safely hold provider keys, so it would need a hosted
proxy — that contradicts "no mandatory Lyrionix backend" and creates a service to
operate. MVP alternative: `examples/` runnable apps plus a "try it with the mock
provider" page in docs. Revisit as a separate, clearly-labelled hosted demo.

---

## 10. Lint and Format: ESLint (type-aware) + Prettier **[Recommendation]**

The deciding factor is **type-aware rules**, which Biome cannot provide: in an SDK,
`@typescript-eslint/no-floating-promises`, `no-misused-promises`,
`await-thenable`, and `switch-exhaustiveness-check` are correctness rules, not style.
Floating promises and non-exhaustive `switch` over `ContentPart`/`StreamEvent` are
exactly the bug classes that would break the SDK's contracts.

Config: flat config, `recommendedTypeChecked` + `strictTypeChecked`, the project
service for the single package, Prettier for formatting only (no ESLint stylistic
rules).

Trade-off acknowledged: slower than Biome and two tools. Mitigation: run ESLint with
`--cache` and only on changed packages locally; the full run is CI-only.

**Alternative:** Biome alone — 10× faster, single binary, but lint coverage for the
rules above is not equivalent as of late 2026. If the project later values speed over
those rules, switching is a config swap.

---

## 11. Dependency Budget

### Runtime dependencies (published, transitive)

| Package | Where | Size (approx) | Justification |
| --- | --- | --- | --- |
| `zod` | root entry + adapters | ~5 kB gzip | Untrusted payload parsing, internal config validation |
| *(none)* | `lyrionix/testing`, `lyrionix/provider` | — | Mock provider, fixtures and the adapter kit are pure TS |

`@standard-schema/spec` is a types-only dev dependency (imported with `import type`),
so it does not appear at runtime.

Rules:

- Any new runtime dependency requires an ADR in the PR, a bundle-size delta, a license
  check, and a maintenance review (last release < 12 months, > 1 maintainer, or a
  documented reason).
- **No peer dependencies in v0.1.** With one package there is nothing to peer
  against, and a peer range is a compatibility claim we would have to test.
- No optional dependencies. A feature that needs one is a separate install the user
  makes deliberately.
- No provider SDK packages (`openai`, `@anthropic-ai/sdk`, `@google/genai`) in
  production dependencies — see §12.
- Dependabot/Renovate groups minor+patch updates; majors are manual.

---

## 12. Why Raw `fetch` Instead of Official Provider SDKs **[Recommendation]**

| Factor | Raw `fetch` | Official SDKs |
| --- | --- | --- |
| Bundle/runtime weight | ~0 | Significant, and each SDK pulls its own deps |
| Edge compatibility | Native | Varies; some rely on Node APIs |
| Boundary control | Full: we see the exact JSON and can preserve it verbatim | SDK abstracts the wire; raw access exists but is partial |
| Streaming control | We parse the provider's own SSE | SDK stream types must be re-mapped anyway |
| Duplicate abstraction | None | We would wrap a wrapper |
| Cost | We own schema drift for 3 providers | Vendor maintains it |

The spec's central promise is *preserving provider-specific data* — that is easier
when the adapter sees the provider's actual JSON. The cost is maintenance: three wire
formats and their deprecations. Mitigation: fixture-based contract tests (§7.2) turn
schema drift into a visible diff, and each adapter is a self-contained directory with
one maintainer owner (see `ENGINEERING_STANDARDS.md` §14).

**Escape hatch:** `provider-openai-compatible` (base URL + API key) covers the large
family of OpenAI-shaped APIs and defers the need for many bespoke adapters — planned
as the first post-MVP adapter, since it is one file plus fixtures.

---

## 13. Risks Specific to the Stack

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| `tsdown` 0.x breaking change | Medium | Low | Pin exact; minimal config; `tsc` fallback build script |
| TypeScript 7/native transition churn | Medium-High | Medium | Pin exact; verify flags; CI typecheck independent of bundler |
| Zod internal API changes (we parse payloads) | Low | Low | Only public `z.object`/`safeParse`/`toJSONSchema`; no `_zod` internals |
| Standard Schema JSON-Schema gap | Medium | Medium | Explicit `jsonSchema` input + Standard JSON Schema when present; fail fast otherwise; documented per-validator recipes |
| Dual build drifts (types or `exports` wrong for CJS) | Medium | High | `attw` on both conditions + pack-smoke fixtures in CI on every PR |
| One package couples adapter releases to the core | Medium | Low | Patch releases are cheap; adapters share the engine's semantics deliberately, so lockstep is correct here |
| Per-provider browser behaviour changes without notice | Medium | Medium | `browserAccess` is metadata with a dated manual check; the automated suite asserts our guard, and the matrix is re-checked each release |
| Edge suite (`workerd`) setup cost | Medium | Low | Time-box it; don't claim edge support until green |
| ESLint type-aware slowness annoys contributors | High | Low | `--cache`, changed-files mode locally, CI-only full run |
| Vitest major churn (5.x) | Low | Low | Standard APIs only; no deep mocking of internals |
| npm provenance / release misconfiguration | Low | High (bad publish) | Manual approval environment, `pnpm pack --dry-run` check, `files` allowlist |

---

## 14. Summary of Verified vs Assumed

**Verified during this analysis (Dec 2026):**

- AI SDK 7 is current, ESM-only, Node 22+, with a `LanguageModelV4`-style
  contract split across `ai` + `@ai-sdk/*` packages; AI SDK 7.1 shipped 3 Dec 2026.
- `tsup` is declared unmaintained by its maintainer; `tsdown` 0.23.x is active and
  is the recommended successor.
- Zod 4 is stable (4.6.x), with `z.toJSONSchema`, smaller core bundle.
- Vitest 5.1.x is current.
- Standard Schema v1 exists, is implemented by Zod/Valibot/ArkType, and
  `@standard-schema/spec` is types-only.
- TanStack AI 1.0 (Oct 2026) and Mastra both occupy the "adapter + framework" space;
  both split provider adapters into separate packages — appropriate for frameworks
  with optional integrations, which is not what a single-install library is.
- Node 20 reached end of life on 2026-04-30; Node 22 and 24 are Maintenance LTS and
  Node 26 is Active LTS in December 2026 **[Verified: nodejs/Release schedule]**.
- Browser transport (checked 2026-12-08): the OpenAI API does not send
  `Access-Control-Allow-Origin` for browser origins and its docs forbid client-side
  keys; Anthropic accepts browser CORS only with
  `anthropic-dangerous-direct-browser-access: true`; the Gemini API accepts CORS and
  its docs still forbid hardcoded keys in web apps.

**Assumed and must be verified before implementation:**

- Exact provider streaming/tool-call chunk shapes for the three adapters.
- Which provider models support native JSON-schema structured output, and how
  strictly (needed for the capability registry's initial values).
- That tsdown emits `.d.cts` for the CJS format and that `attw` plus the pack-smoke
  fixtures pass under both `import` and `require` conditions.
- Standard JSON Schema adoption status across validator libraries.
- Workerd test harness feasibility within a reasonable CI budget.
