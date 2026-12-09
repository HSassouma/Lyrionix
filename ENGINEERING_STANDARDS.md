# Lyrionix — Engineering Standards

> **Status:** Proposed. Applies from the first commit of M0.
> **Audience:** maintainers, contributors, and anyone reviewing a Lyrionix PR.

These standards exist so that multiple people can change a reliability-focused SDK
without eroding the guarantees its documentation makes. Where a rule is
uncomfortable, the rule explains *which promise it protects* — so exceptions can be
argued on substance rather than taste.

---

## 1. TypeScript

### 1.1 Compiler settings (non-negotiable in published packages)

`strict: true` plus:

| Flag | Why |
| --- | --- |
| `noUncheckedIndexedAccess` | Stream chunks and message part arrays are indexed constantly; this catches the realistic off-by-one. |
| `exactOptionalPropertyTypes` | Distinguishes "absent" from "explicitly undefined" — a distinction our public options document and rely on. |
| `verbatimModuleSyntax` | Guarantees emitted imports are ESM-correct and type-only imports never leak into runtime. |
| `noImplicitOverride`, `noFallthroughCasesInSwitch` | Provider adapters and event handling are `switch`-heavy. |
| `noUnusedLocals`, `noUnusedParameters` | Dead code in an SDK is a maintenance and bundle-size liability. |
| `isolatedModules` | Required for per-file transpilation. |
| `isolatedDeclarations` (published packages) | Forces explicit types on exports; makes declarations fast and unambiguous. |

Rules:

1. **No `any` in exported types.** Use `unknown` and narrow. `any` inside an internal
   function requires a comment explaining why `unknown` doesn't work.
2. **No non-null assertion (`!`) except immediately after a guard or in tests.**
   Prefer explicit narrowing so the invariant is visible.
3. **No type assertions (`as T`) on provider payloads.** Parse with Zod at the
   boundary; the parsed value is then genuinely typed.
4. **Branded IDs** for cross-domain strings (`ConversationId`, `MessageId`,
   `StreamId`, `ToolCallId`) so arguments can't be swapped silently.
5. **Exhaustiveness:** every `switch` over a discriminated union ends with
   `default: return assertNever(value)`. Adding a `ContentPart` or `StreamEvent`
   variant must break the build in every place that must handle it.
6. **`readonly` on public data shapes.** Consumers may not mutate SDK-returned
   objects; if they need a change, there is an API for it.
7. **No enums at runtime.** Use `as const` objects + union types: enums have poor
   tree-shaking and awkward declaration output.

### 1.2 Module hygiene

- `emotion`-free, side-effect-free: `"sideEffects": false`, no top-level work beyond
  constant creation.
- No `node:*` import in the root, adapter, `testing` or `provider` entries.
- No `process.env` reads anywhere in `src/`. Configuration is passed explicitly.
- No default exports from package entry points; named exports only (better for
  re-exporting, grepping, and tree-shaking analysis).
- Circular imports are a build failure. The dependency direction is documented in
  `ARCHITECTURE.md` §4.1 and enforced by a CI check.

---

## 2. Naming Conventions

| Kind | Convention | Example |
| --- | --- | --- |
| Types/interfaces | `PascalCase`, no `I` prefix | `ModelResponse`, `ConversationStore` |
| Functions, variables | `camelCase` | `assertCapability`, `streamId` |
| Constants / error codes | `UPPER_SNAKE_CASE` | `RATE_LIMITED`, `DEFAULT_MAX_STEPS` |
| Files | `kebab-case.ts` | `tool-loop.ts`, `content-part.ts` |
| Test files | `<subject>.test.ts` next to the subject, or in `test/` for suites | `retry.test.ts` |
| Discriminants | lowercase, hyphenated string literals | `type: 'tool-call'` |
| Booleans | `is`/`has`/`can`/`should` prefix | `isError`, `hasMore`, `canStream` |
| Timestamps | `*At` suffix, ISO-8601 UTC string | `createdAt` |
| Durations | `*Ms` suffix, integer milliseconds | `timeoutMs` |
| Provider ids | lowercase, no vendor suffixes | `'openai'`, `'anthropic'`, `'google'` |

Rules that matter more than style:

- **Public API names are permanent.** Name for the concept, not the implementation:
  `stream()` not `streamViaSse()`; `capabilities` not `featureFlags`.
- **Don't encode provider quirks in core names.** `maxOutputTokens` (concept), not
  `maxTokens` (one vendor's spelling). Vendor spelling stays in `providerOptions`.
- **Status values are past participles** (`complete`, `cancelled`, `failed`) because
  they describe a state that has been reached.
- **No abbreviations except `id`, `url`, `ms`, `sdk`.** `conv`/`msg` prefixes are
  allowed only inside generated ID strings (`conv_...`), never as identifiers.

---

## 3. Code Organization

### 3.1 Layer rules

```
model        (pure types + codecs)        — imports nothing but zod/types
provider     (contracts, registry, caps)  — imports model
storage      (contract + memory impl)     — imports model
errors       (base, codes, redact)        — imports nothing (except redactor)
logging      (Logger interface)           — imports errors for redaction
kit          (transport helpers)          — imports errors, model
engine       (orchestration)              — imports model, provider, errors, tools, output, logging
conversation (service)                    — imports model, storage, errors
client       (wiring)                     — imports everything above
```

An import that points "upward" (e.g. `storage` importing `conversation`) is a design
error, not a style nit. CI checks the direction for the relationships listed in
`ARCHITECTURE.md` §4.1.

### 3.2 File size and cohesion

- Target < 300 lines per file; > 500 requires a reason in the PR.
- One exported concept per file, unless the file is a deliberate barrel for a
  documented subpath.
- No barrel files inside `src` except the documented entry files (`index.ts`,
  `openai.ts`, `anthropic.ts`, `google.ts`, `testing.ts`, `provider.ts`) — barrels
  hide cycles and defeat tree-shaking.
- Collocate tests with the module they test, except cross-cutting suites
  (`test/contract/`, `test/integration/`).

### 3.3 Purity and testability

- Pure functions for all mapping (`toProviderMessages`, `fromProviderResponse`,
  `encodeCursor`) — no I/O, no logging, no time reads. Time and IDs are injected or
  passed in.
- Anything with a side effect takes its dependency as a parameter (`fetch`, `clock`,
  `idFactory`, `storage`). No module-level singletons.
- Randomness and clock access go through `Clock`/`IdFactory` interfaces in `internal`
  so tests are deterministic (`new Date()` inside a mapper is a review rejection).

---

## 4. Public API Stability

### 4.1 What is public

Only what is reachable from the package's `exports` map:

- `lyrionix` → root entry (client, model, engine, conversations, storage, tools,
  output, errors, logging, `MemoryStore`)
- `lyrionix/openai`, `lyrionix/anthropic`, `lyrionix/google` → official adapters
- `lyrionix/testing` → mock provider, fixtures, contract suite
- `lyrionix/provider` → **experimental** adapter kit, may change in a minor within 0.x
- `lyrionix/node` → Node-only helpers (post-MVP; not published until it exists)

Everything else is private, including `src/internal/**`, `src/kit/**` and any symbol
not exported from an entry file. Deep imports are unsupported and may break without
a major. Adding a subpath is a minor; removing or renaming one is a major.

### 4.2 Rules

1. **Additive by default.** Adding an optional property, a new event `type`, a new
   error code, or a new exported function is a minor change.
2. **Removing or narrowing is a major change.** Renaming, changing a return type,
   making an optional option required, tightening a schema.
3. **Adding a required property is a major change.** Even on an input object.
4. **Union expansion is technically breaking** for exhaustive consumer `switch`
   statements. Mitigation: consumers are told to handle the `default` case; new part
   types are only added in minors, documented in the changelog under "New union
   members".
5. **No `@experimental` API may be used by core itself**, so experimenting cannot
   destabilize the stable path.
6. **Every public export appears in exactly one docs page.** The docs build fails if
   an export is undocumented (TypeDoc + a coverage check).
7. **Semver is about behavior too.** Changing retry counts, default timeouts, or
   ordering semantics in a patch is forbidden.

### 4.3 Packaging contract

These rules exist because a dual-format, subpath-exported library fails in ways that
unit tests do not catch.

1. **`exports` is the API.** Every entry is listed explicitly; no wildcard subpaths,
   no `./internal/*`, no `main`-only consumers left to guess.
2. **Both conditions carry types.** `import` → `.d.ts`, `require` → `.d.cts`. A
   single `types` field at the top level is not sufficient for `node16` resolution.
3. **The root entry never reaches an adapter.** Enforced by the import-graph check
   and a bundle assertion, not by convention.
4. **`instanceof` is never part of the public contract.** Errors are identified by
   `code` and a `Symbol.for('lyrionix.error')` brand via `isLyrionixError()`. This is
   what makes two installed copies (a real scenario in monorepos and plugin hosts)
   interoperable. Tests assert that a *duplicated* module copy still satisfies
   `isLyrionixError`.
5. **No module-level mutable state.** Client configuration, registries and caches
   live on the instance. This removes the second dual-package hazard and makes
   multiple clients per process safe.
6. **`sideEffects: false` is a promise.** No top-level I/O, no polyfills, no global
   patching, no environment detection with side effects.
7. **`files` is an allowlist**, and the pack smoke installs the produced tarball —
   testing the source tree proves nothing about what npm publishes.
8. **A new runtime import from the root must be justified** against the dependency
   policy (§8) *and* measured against the root size budget.

### 4.4 Compatibility matrix policy

- Published claims must name the automated check behind them.
- A claim with no check is removed from the README, not softened with a disclaimer.
- When a provider changes behavior, the fixture diff in CI is the trigger to update
  the capability matrix in the same PR.

---

## 5. Error Conventions

1. **Every thrown error is a `LyrionixError` subclass** (or a DOMException from
   `AbortSignal` that the SDK has already normalized). Raw provider errors,
   `TypeError`, and string throws never escape an SDK boundary.
2. **Codes are stable API.** Once published, a code is never reused for a different
   meaning and never removed without a major. Codes are added, not repurposed.
3. **`message` is for humans; `code`/`category` are for programs.** Error messages
   never contain credentials, request bodies, or user content.
4. **`retryable` is advisory but accurate** for the SDK's own policy.
5. **`cause` is preserved** for debugging, but is passed through the redactor.
6. **No control flow via exceptions for expected outcomes.** A tool that returns
   `{ denied: true }` is a result, not an exception. Model-requested invalid tool
   input is a result (`isError: true`); *application* misuse (e.g. calling
   `generate` with an unsupported capability) throws.
7. **Error tests are mandatory** for each new code: at least one test producing it
   and asserting `code`, `category`, `retryable`, and redaction.
8. **Never swallow.** A `catch` either handles, rethrows as a typed error, or is
   annotated with why ignoring is correct.

---

## 6. Documentation Standards

### 6.1 Required for every public API change

- TSDoc on the export with: purpose, `@param` semantics, `@throws` codes,
  `@example` (compilable), and `@remarks` for semantic guarantees.
- A guide page update if behavior is user-visible.
- A changeset entry written for a human ("what changed and what to do"), not a
  commit-message restatement.

### 6.2 Writing rules

- Lead with the developer's task, not the module's internals.
- Every claim about compatibility, guarantees, or limitations must cite how it is
  verified.
- Distinguish **stable**, **experimental**, and **provider-dependent** explicitly on
  the page (not in a footnote).
- Documented limitations are a feature. A limitations page that is empty in v0.1.0
  means we have not looked hard enough.
- Code snippets in `// @verify` fences are type-checked in CI. Unmarked fences are
  prose and must not contain invented API.

### 6.3 Security documentation

`SECURITY.md` must cover: credential handling, browser exposure, logging defaults,
data flow to providers, tool authorization boundaries, and how to report a
vulnerability privately. It is reviewed at every minor release.

---

## 7. Testing Standards

### 7.1 Requirements per change

| Change type | Required tests |
| --- | --- |
| Bug fix | A regression test that fails before the fix |
| New public API | Unit + at least one integration test through the engine |
| Provider adapter change | Fixture contract tests for the affected capability |
| Error code change | Test asserting code/category/retryable/redaction |
| Stream behavior change | Invariant harness (`assertStreamInvariants`) |
| Storage contract change | Contract suite run against memory store + the reference file store |
| Docs example change | Snippet type-check |

### 7.2 Rules

1. **No network in unit/contract/engine tests.** `fetch` is injected; a test that
   would hit the network fails when `fetch` is `undefined`.
2. **Determinism is mandatory.** No real timers, no `Date.now()`, no random IDs in
   assertions. Use fake timers and injected clock/ID factories.
3. **Fixtures are real bytes.** Provider fixtures are recorded from real responses
   and committed; hand-written "looks plausible" payloads are not acceptable for
   adapters (they are fine for engine tests).
4. **Assert behavior, not implementation.** Don't assert private call order unless the
   order is a documented guarantee.
5. **Test names describe the guarantee**: `"emits exactly one terminal event when the
   provider fails mid-stream"`, not `"works"`.
6. **One assertion concept per test.** Multiple `expect`s are fine if they assert one
   behavior (e.g. event count + event type).
7. **Flaky tests are deleted or fixed within one working day.** No retries on CI to
   mask flakiness.
8. **Live tests never run in PR CI.** They run in the scheduled workflow with
   dedicated low-quota keys, and their results are recorded.

### 7.3 Coverage policy

- Hard gates: `core/engine` and `core/errors` ≥ 90% branch coverage.
- Every public error code produced by at least one test (enforced mechanically).
- No coverage gate on adapters' defensive branches; fixture breadth is the measure.
- Coverage may not decrease on a PR by more than 0.5% without a stated reason.

---

## 8. Dependency Policy

1. **Runtime dependencies need justification.** A PR adding one must state: what it
   does, why the platform cannot, size delta, license, maintenance signal, and the
   alternative considered.
2. **No peer dependencies and no optional dependencies in v0.1.** With one package
   there is nothing to peer against, and a peer range is a compatibility claim that
   must be tested rather than asserted.
3. **No provider SDKs as dependencies** (`openai`, `@anthropic-ai/sdk`,
   `@google/genai`). Adapters use `fetch`. (See `TECH_STACK.md` §12.)
4. **No dependency may break browser/edge bundling** of the root or any adapter
   entry. The bundle guard runs on every PR.
5. **Dev dependencies are grouped** and updated by automation (minor/patch); majors
   are manual with a changelog read.
6. **Licenses:** MIT/Apache-2.0/BSD/ISC only for runtime deps. Anything else needs a
   maintainer decision recorded in an ADR.
7. **No postinstall scripts** in any dependency we ship.
8. **Lockfile is committed**; CI uses `--frozen-lockfile`.

---

## 9. Security Review Requirements

Before any release that changes credentials, logging, error serialization, tool
execution, or storage:

- [ ] Planted-secret test passes across error, log, and diagnostic paths.
- [ ] Browser bundle guard confirms no secret-bearing code path is bundled into a
  client entry (and the browser guard throws as designed).
- [ ] New public objects verified not to leak credentials via `JSON.stringify`,
  `console.log`, or `util.inspect`.
- [ ] New logging statements reviewed for content leakage; message content only at
  `debug` with explicit opt-in.
- [ ] Tool execution paths reviewed for: validation-before-execution, timeout,
  output size limit, approval support, and no automatic retry of non-idempotent work.
- [ ] Dependency diff reviewed for new transitive packages and postinstall scripts.
- [ ] `SECURITY.md` updated if boundaries changed.

Security-relevant changes require review from a maintainer with write access, and
must not be merged by the author alone.

---

## 10. Git Workflow

- **Trunk-based.** `main` is always releasable; short-lived branches
  (`feat/tool-approval`, `fix/stream-seq-gap`).
- **Conventional Commits** for subject lines: `feat:`, `fix:`, `docs:`, `test:`,
  `refactor:`, `perf:`, `chore:`, `build:`, `ci:`. Scope optional
  (`feat(core): add tool approval events`).
- **One logical change per PR.** Refactors that touch unrelated files are split.
- **No force-push to `main`.** Branch protection: required checks, required review,
  linear history (squash merge).
- **Squash merge** with a message that follows Conventional Commits; the PR title
  becomes the commit subject.
- **Releases are tagged** `v0.1.0` (one package, one tag), and the GitHub release
  notes are generated from the changeset.
- **Never commit** secrets, `.env` files, recorded live payloads containing personal
  data, or `dist/`.

---

## 11. Pull Request Expectations

A PR is reviewable when it contains:

1. **What and why** — one paragraph a maintainer can understand without reading the
   diff.
2. **Behavior change** — including defaults, and whether it is breaking.
3. **Tests** — and an honest statement of what is *not* covered.
4. **Docs/changeset** — or an explicit reason neither is needed.
5. **Risk note** — anything a reviewer should be suspicious of.

Reviewer checklist (the things most likely to be wrong):

- Does this add a provider-specific branch to the root entry or engine?
- Does this introduce `any`, `as`, or `!` without justification?
- Is a new error path typed and redacted?
- Does a new `switch` handle every union member?
- Are new promises awaited or explicitly detached with a reason?
- Does a new option have a default, documented, and tested?
- If packaging changed, does the pack smoke still pass for ESM, CJS and bundled
  consumers?
- Does this introduce an `instanceof` check across a module boundary (which breaks
  when two copies exist)? Use `isLyrionixError()` and `code` instead.
- Does a new test depend on time, randomness, or ordering that isn't guaranteed?
- If a public type changed, is the semver impact stated?

Review SLAs: first response within 3 working days; a stale PR (> 30 days) is closed
with an invitation to reopen. Reviews are about the code, and "this is how the
upstream project does it" is not by itself an argument.

---

## 12. Release and Versioning Policy

- **Changesets** for every user-visible change to a published package.
- Pre-1.0 (`0.x`): minor versions may contain breaking changes, but every one is
  called out under a `### Breaking` heading with a migration note. Patch versions
  never break.
- At `1.0.0`: full semver. Breaking changes only in majors, with a codemod or a
  migration guide.
- **Version targets:** one package, one version. Pre-1.0 a minor may break; a patch
  never does. There is no cross-package compatibility story to maintain.
- **Release checklist:**
  1. All CI green on `main`.
  2. `pnpm build && pnpm test` clean locally on a fresh clone.
  3. `publint` + `attw` green for both module conditions; `pnpm pack` inspected and
     installed by the pack-smoke fixtures.
  4. Changesets reviewed; no empty entries.
  5. Live smoke run recorded for provider changes.
  6. Publish via the protected environment with provenance.
  7. Install verification: a throwaway project installs the published versions and
     runs the getting-started snippet.
  8. GitHub release notes generated from changesets.
- **Yank policy:** a broken publish is deprecated on npm with a pointer to the fixed
  version; never unpublished (consumers may already depend on it).

---

## 13. Backward Compatibility and Deprecation

- **Data compatibility:** `formatVersion` on persisted/exported data. A new SDK must
  read the previous `formatVersion`; migrations are explicit, tested, and documented.
  Dropping support for a format version is a major change.
- **Wire compatibility:** SDK upgrades must not require users to migrate their stored
  conversations.
- **Deprecation process:**
  1. Mark with `@deprecated` TSDoc including the replacement and the removal version.
  2. Emit a one-time runtime warning (via the logger, at `warn`, deduplicated) for
     runtime-visible deprecations.
  3. Document in the changelog under `### Deprecated`.
  4. Keep for at least one minor (pre-1.0) or one major (post-1.0) before removal.
- **No silent behavior changes.** If a default changes (retry count, timeout,
  ordering), it is a documented breaking change even if the type signature is
  identical.
- **Escape hatches are permanent.** `providerOptions`, `raw`, `metadata`, and
  `fetch` injection exist so users are never blocked by our abstractions; they may
  not be removed for convenience.

---

## 14. Maintainership and Ownership

- Each area has at least one **code owner** in `CODEOWNERS`
  (`src/engine`, `src/providers/*`, `src/model`, `src/testing`, `docs`).
- A provider adapter's owner is responsible for: fixture refresh, capability data
  accuracy, deprecation tracking, and responding to provider-change issues.
- **Two-reviewer rule** for: security-relevant changes, public API changes, data
  format changes, and releases.
- Maintainers document decisions as ADRs in `docs/adr/NNNN-title.md`; an ADR is
  required for anything in `ARCHITECTURE.md` §20 or `TECH_STACK.md` §2.
- Contribution guide (`CONTRIBUTING.md`) must state: how to run tests, how to record
  fixtures, how to add an adapter, and the code of conduct reference.

---

## 15. Definition of "Done" for Any Ticket

A ticket is done when:

1. Behavior matches the acceptance criteria written in the issue (not just the
   author's intent).
2. Tests cover the new behavior and the failure modes named in the criteria.
3. `tsc --noEmit`, lint, and the affected test suites are green.
4. Public API changes have TSDoc, a docs update, and a changeset.
5. No new `TODO` without a linked issue.
6. A reviewer has approved, and the PR's risk note has been addressed.
