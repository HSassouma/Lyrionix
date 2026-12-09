# Lyrionix — Open Questions and Unresolved Decisions

> **Status:** Open. This document records what is **not** decided, what contradicts
> what, and where a recommendation exists but has not been accepted.
> **Revision:** 2026-12-08 (product-identity review). See `CONSISTENCY_REPORT.md`
> for what changed and why.
> Nothing here is implemented; items marked **Blocking** must be resolved before the
> phase named.

A recommendation is not a decision. Each item states the options, the reasoning, and
what would change the recommendation. When an item is accepted, it becomes an ADR in
`docs/adr/` and this entry is reduced to a pointer.

---

## 0. Summary

| ID | Question | Blocks | Recommendation |
| --- | --- | --- | --- |
| Q27 | One published package vs a multi-package ecosystem | **M0** | Single package, subpath entries |
| Q1 | ESM-only vs dual ESM+CJS | **M0** | Dual, with identity-by-`code` |
| Q9 | Node baseline | **M0** | `>=22` (20 is end-of-life) |
| Q25 | Public client shape (`new Lyrionix` vs factory) | **M0** | Class + `prompt` sugar |
| Q28 | TypeScript line to pin (5.x vs native 7.x) | **M0** | Verify in M0; default latest 5.x |
| Q5 | Name, npm availability, add-on naming | **Any publish** | Verify before M0 ends |
| Q2 | OpenAI Responses vs Chat Completions | M1 | Responses; OpenAI-compatible later |
| Q3 | Gemini API vs Vertex AI | M1 | Gemini API now, Vertex later |
| Q4 | Browser credential model | M1 | Per-adapter policy + explicit opt-in |
| Q6 | §11 checklist vs §7 P0 requirements | — | **Resolved by amendment** (confirm) |
| Q7 | Edit/regenerate: linear vs tree | M2 | Linear supersession |
| Q8 | Capability data: baked vs separate | M1 | Baked + runtime overrides |
| Q10 | Streaming HTTP framing default | M3 | NDJSON default, SSE option |
| Q16 | "Same flow" vs "no false equivalence" | M1 | Degrade with warnings + metadata |
| Q17 | Contract tests vs `unknown` capability | M1 | Attempt + report uncertainty |
| Q18 | Runtime support claims | M6 | Per-environment, per-provider matrix |
| Q19 | Live-provider acceptance in CI | Release | Fixtures on PR + scheduled live |
| Q20 | Example HTTP integration | M3 | Framework-free first, Hono second |
| Q21 | Structured output default + repair | M5 | Prefer native; repair opt-in |
| Q22 | "Official" adapter criteria | Post-MVP | Adopt the six-point gate |
| Q23 | DCO vs CLA | First PR | DCO |
| Q24 | `chat()` location | M2 | Root entry |
| Q26 | Validation schema → wire JSON Schema | **M4** | Explicit `jsonSchema` + fail fast |
| Q11 | Documentation hosting | M6 | Starlight on Cloudflare Pages |
| Q12 | Middleware timing | Post-MVP | Defer; use existing seams |
| Q29 | §10 lists middleware; architecture defers it | M1 | Defer + amend §10 wording |

**Q13 was removed** — see §F.

---

## A. Product Identity and Packaging

### Q27 — One published package vs a multi-package ecosystem

**Blocking:** M0. **Type:** product architecture, expensive to reverse.
**Status:** changed in this revision. The previous plan assumed five packages.

**What needs deciding:** the clarified product is "a library developers install",
with `npm install lyrionix` as the canonical experience. That is compatible with
several package topologies, and they differ in what users and maintainers pay.

**Options**

1. **One package `lyrionix`, with provider/testing subpath entries.**
2. One install via an umbrella package that depends on `@lyrionix/core` +
   `@lyrionix/provider-*` (five packages maintained, one installed).
3. Separate packages with no umbrella (the previous plan): users install core plus
   each adapter.
4. One package now, split later if community adapters need independent releases.

**Why this matters more than it looks:** the engine owns retry, the tool loop and
stream framing, so an adapter is only compatible with the engine version it was
tested against. Options 2 and 3 turn that into a peer-dependency/version-range
problem for every user, and make "which packages do I install?" a documentation
question. Option 1 makes compatibility true by construction and makes a
provider-only fix a normal patch release.

**Recommendation: option 1**, with option 4 as the escape hatch (splitting later is
possible but not free). Details and the enforced layering are in
`ARCHITECTURE.md` §4.1/§16. If this is rejected, Q13 must be reinstated and
`TECH_STACK.md` §8 rewritten again.

**Consequences if accepted:** one version, one changelog, one install; per-provider
code splitting preserved through separate build entries; community adapters become
separate `lyrionix-provider-*` packages.

---

### Q1 — ESM-only vs dual ESM + CJS

**Blocking:** M0. **Type:** packaging, hard to reverse.
**Status:** recommendation changed in this revision.

**What needs deciding:** whether the published package exposes a `require()`
entry point.

**Options:** ESM-only; dual output from one source; ESM plus a hand-written CJS
wrapper.

**Reasoning**

- "Support CJS consumers" and "support old Node" are different decisions. Node 20 is
  end-of-life (2026-04-30); a Node 22/26 application may still be authored in CJS.
- The classic objection to dual packages is the dual-package hazard: two copies of
  the error class break `instanceof`, and two module registries diverge. Lyrionix
  removes both causes by contract: errors are identified by `code` plus a
  `Symbol.for('lyrionix.error')` brand (`Symbol.for` is realm-global, so copies
  agree), and there is no module-level mutable state.
- The cost is packaging surface: two formats, two declaration trees, `attw` on both
  conditions, and a pack-smoke fixture for each. That is CI work, not duplicated
  logic.

**Recommendation: dual output.** Keep authoring ESM-only; emit CJS from the same
source in M0. Fall back to ESM-only only if M0 proves that `.d.cts` emission or
`attw` cannot be made clean within the phase; record that fallback as an ADR rather
than silently shipping a broken `require` condition.

---

### Q9 — Node baseline

**Blocking:** M0. **Type:** audience + support policy.
**Status:** recommendation narrowed (previously bundled with module format).

**What needs deciding:** the minimum Node version in `engines` and the versions CI
actually tests.

**Facts (verified 2026-12-08):** Node 20 reached end-of-life on 2026-04-30. Node 22
is Maintenance LTS until 2027-04-30; Node 24 is Maintenance LTS; Node 26 is Active
LTS. Node 27 is in alpha.

**Options**

1. `>=22` — supported LTS lines only.
2. `>=20` — adds an unpatched runtime for a shrinking audience.
3. `>=24` — simplest support matrix, excludes the still-supported 22.

**Recommendation: option 1**, testing Node 22 and 26 on Linux plus Node 22 on
Windows/macOS. `engines` is advisory, so the docs must state the tested matrix
rather than implying that an untested version works. Revisit annually; dropping 22
belongs to a minor release with a changelog note.

---

### Q25 — Public client shape

**Blocking:** M0 (it is the first thing a user types).
**Status:** new — the previous documents used `createLyrionix()` without deciding it.

**What needs deciding:** how a developer constructs a client and passes providers.
The specification's example (`new Lyrionix({ provider, apiKey })`) is explicitly
illustrative, not binding.

**Options**

1. `new Lyrionix({ providers: { openai: openai({ apiKey }) } })`.
2. `createLyrionix({ providers: … })` factory.
3. Module-level functions (`generate(...)`) bound to a default client.
4. Top-level `provider` + `apiKey` shortcuts on the constructor.

**Reasoning**

- Option 3 hides global state and makes two clients in one process (multi-tenant
  apps, tests) awkward; it also makes tree-shaking and mocking surprising.
- Option 4 duplicates configuration: provider options belong to the adapter, and a
  single-provider shortcut becomes a second code path to document and test.
- A class is what developers expect from an SDK and gives one obvious construction
  path. `prompt` remains sugar for a single user message; `messages` stays canonical.
- The string model reference (`'openai/<model>'`) is convenient, with the object form
  available when a model id contains `/`.

**Recommendation: option 1**, plus a `prompt` shorthand. Keep the class name
`Lyrionix` unless Q5 changes the product name. This is a naming/DX decision, so it
needs owner sign-off before M0 freezes the API surface.

---

### Q28 — TypeScript line to pin

**Blocking:** M0. **Type:** toolchain, affects declarations.
**Status:** new (previously a note inside `TECH_STACK.md`).

**What needs deciding:** pin the latest 5.x line, or the native (Go) 7.x line that
build tooling began referencing in late 2026.

**Why it matters:** the compiler determines the emitted `.d.ts`/`.d.cts`, and an
unattended compiler upgrade can change public type behavior. `isolatedDeclarations`
and Oxc-based declaration generation are also version-sensitive.

**Options:** latest 5.x; 7.x once its flags and editor support are verified; a
time-boxed evaluation of both in M0.

**Recommendation:** start M0 on the latest 5.x, and run the verification checklist
from `TECH_STACK.md` §3.1 against 7.x in parallel. Adopt 7.x only if declaration
output is semantically identical and `attw` plus the pack smoke stay green on both
module conditions. Pin exactly either way.

---

### Q5 — Name, npm availability, and add-on naming

**Blocking:** any public publish. **Type:** legal/commercial.
**Status:** updated for a single unscoped package.

**What needs deciding:** whether `lyrionix` is available as an unscoped npm package,
and what naming convention community adapters use.

**Why it matters:** the canonical install is `npm install lyrionix`. A rename later
means changing the package every consumer imports — the most expensive kind of
change this project can make. Community adapter names (`lyrionix-provider-*`) also
need to be free and unambiguous.

**Checks to run before M0 ends:** npm registry availability for `lyrionix` and the
`lyrionix-provider-*` pattern; GitHub org/repo; `.dev`/`.com` domains; trademark
search in software classes. Re-run immediately before the first publish.

**Recommendation:** no recommendation on the name itself (outside what this analysis
can decide). If `lyrionix` is taken, decide between a scoped package
(`@scope/lyrionix`) and a rename **before** any code is written, because the import
specifier appears in every example and test fixture.

---

## B. Security and Runtime

### Q4 — Browser credential model

**Blocking:** M1. **Type:** security, product-defining.
**Status:** rewritten. The previous version proposed a global `dangerouslyAllowBrowser`
flag, which implied a safety switch that cannot exist.

**What needs deciding:** what a browser application may do, given that a library
cannot keep a key secret once it is in a bundle.

**Verified facts (2026-12-08)**

| Provider | Direct browser calls | Notes |
| --- | --- | --- |
| OpenAI | Blocked by CORS | No `Access-Control-Allow-Origin` for browser origins; docs forbid client-side keys |
| Anthropic | Allowed only with `anthropic-dangerous-direct-browser-access: true` | The key is visible to every visitor |
| Google Gemini | Allowed | CORS is accepted; docs still forbid hardcoded keys and require key restrictions |

**Options**

1. Declare browsers unsupported for provider calls (types/UI only).
2. Document the developer-proxy pattern as the supported path, with per-adapter
   facts and no flag.
3. One global opt-in flag (`dangerouslyAllowBrowser`) that disables all checks.
4. Per-adapter `browserAccess` metadata + an explicit, honestly named
   `allowBrowserCredentials` acknowledgement; proxy path always allowed.

**Recommendation: option 4, with option 2 as the documented default.** Concretely:
`proxy-required` adapters throw and cannot be bypassed (the request would fail
anyway); `header-gated`/`direct` adapters require an explicit acknowledgement and
emit a warning; a credential function plus `baseURL` never requires a flag because
no secret is in the bundle.

**Consequence to accept:** a per-provider browser section in the docs, a
compatibility-matrix column, and a dated manual re-check of CORS behavior each
release. Claims here decay faster than code.

---

### Q18 — Runtime support claims

**Blocking:** M6 (published claims), M0 (CI design).
**Status:** rewritten around three distinct meanings of "browser support".

**What needs deciding:** which environments are supported, and what "supported"
means for each. The spec requires automated backing for runtime claims but never
lists runtimes.

The three questions that were previously conflated:

1. Can the library be **bundled** for a browser? (Core model, client, tools,
   stream consumption — yes, and this is the common case.)
2. Can it **call a provider** from a browser? (Per provider — see Q4.)
3. Can it **persist** in a browser? (Only through a developer-supplied store.)

**Options:** Node-only; Node + edge; Node + edge + browser-bundle + per-provider
browser calls (recommended); full browser parity.

**Recommendation:** the third option, published as a matrix with one row per
capability per environment, each naming its check. Node 22/26 and an edge-like
runtime get automated suites; browser bundling gets a guard; browser network access
is a per-provider, dated manual check plus an automated test of our own guard
behavior. Nothing is claimed without a check, and "experimental" is used where the
check is manual.

---

### Q19 — Live-provider acceptance in CI

**Blocking:** release process. **Type:** process feasibility.
**Status:** unchanged; still valid.

**What needs deciding:** how "works with real providers" is verified when PR CI
cannot hold keys and live calls are nondeterministic and billable.

**Recommendation (unchanged):** fixtures on every PR; a scheduled live workflow
(nightly or weekly) with low-quota keys; a mandatory live smoke recorded on the
release PR. Results are dated and attached, never inferred. A provider outage must
not block an unrelated PR.

---

## C. Specification and Provider Semantics

### Q6 — §11 checklist vs §7 P0 requirements

**Blocking:** none now. **Type:** spec reconciliation.
**Status:** **resolved by amendment in this revision** — pending owner confirmation.

**What happened:** `lyrionix.md` §11 (MVP Definition of Done) omitted several P0
requirements: editing/regeneration, multiple and parallel tool calls, pagination,
request ids, logging hooks, capability provenance, and the provider-enforced vs
SDK-validated structured-output distinction.

**Resolution:** §7 is binding and §11 is the release gate; §11 was amended to list
the missing items (and four library-delivery checks) rather than §7 being trimmed.
The amendment is marked inline with "(added in the 2026-12-08 revision)" so the
change is auditable.

**Needs from the owner:** confirm the amendment. If instead §11 is intended as a
ceiling, say so explicitly and M2/M4/M5 shrink — but then the "complete lifecycle"
promise needs rewording too.

---

### Q16 — "Same basic flow" vs "no false equivalence"

**Blocking:** M1. **Type:** product semantics.
**Status:** unchanged.

**Recommendation (unchanged):** the same API, degrading with a warning and explicit
metadata (`providerEnforced: false`, `capabilityUnverified: true`). Hard-failing on
any capability gap breaks the promise for common cases; silent degradation violates
the honesty principle.

---

### Q17 — Contract tests vs `unknown` capability

**Blocking:** M1. **Type:** internal consistency.
**Status:** unchanged.

**Recommendation (unchanged):** the contract suite runs against **declared**
capabilities. `unknown` means "not verified": the runtime may attempt the operation,
must mark the request unverified, and must surface the provider's failure as such.
The published matrix labels those rows "unverified" rather than "supported".

---

### Q2 — OpenAI: Responses API or Chat Completions

**Blocking:** M1. **Type:** technical, affects the lossless promise.
**Status:** unchanged; the answer still needs re-verification against current docs.

**Recommendation (unchanged in direction):** Responses as the OpenAI adapter's
backend for v0.1, with an OpenAI-compatible Chat Completions adapter as the first
post-MVP addition (`lyrionix/openai-compatible`), because that adapter also serves
the large family of OpenAI-shaped APIs.

**Why it is still open:** the two surfaces expose different item shapes, different
reasoning metadata and different structured-output support, so "provider metadata is
preserved" means something different for each. Verify at implementation time which
features the chosen surface actually supports, and record the mapping in the adapter
docs.

---

### Q3 — Google: Gemini API or Vertex AI

**Blocking:** M1. **Type:** scope clarification.
**Status:** unchanged.

**Recommendation (unchanged):** Gemini API (API key) for v0.1; Vertex as a separate
later adapter. Vertex requires Google Cloud credentials and would pull cloud auth
into a library whose promise is a simple, explicit credential. Document the gap in
the matrix rather than implying parity.

---

### Q8 — Capability data: baked vs separately released

**Blocking:** M1. **Type:** release engineering.
**Status:** simplified. With one package, "separate package" is no longer a
distribution choice, only a release-cadence one.

**What needs deciding:** how fast a wrong capability row can be corrected without
shipping code.

**Options:** bake data into the package and correct via patch; publish a separate
machine-readable capability artifact; remote fetch (rejected: privacy, offline,
availability).

**Recommendation:** bake it, expose `registerModelCapabilities()` so an application
can correct or extend locally, and publish the generated matrix as a docs artifact.
A correction then needs a patch release, which for one package is cheap. Revisit a
separate data package only if capability fixes start dominating releases.

---

## D. Behaviour, API, and Delivery Decisions

### Q26 — Validation schema → wire JSON Schema

**Blocking:** M4 (tools), M5 (structured output). **Type:** API contract.
**Status:** new. The previous architecture assumed this conversion was free; it is
not.

**What needs deciding:** provider tool definitions and structured-output APIs take
**JSON Schema**. Standard Schema v1 standardises *validation* (`~standard.validate`),
not introspection. So a validator instance is not enough to build the request.

**Options**

1. Require an explicit `jsonSchema` next to every `schema`. Verbose, universally
   correct, zero magic.
2. Make `jsonSchema` optional, resolve it from an explicit value or the Standard
   JSON Schema extension, and fail fast otherwise.
3. Ship a built-in Zod converter using our own Zod copy. Convenient, but wrong across
   Zod majors or duplicate installs.
4. Add a public converter registry (`registerSchemaConverter`) now.

**Recommendation: option 2 now, option 4 later if demand is real.** A Zod user writes
`jsonSchema: z.toJSONSchema(Input)` with *their* Zod — one line, version-safe, and it
keeps the public contract validator-agnostic. Option 3 is the trap: our Zod is an
internal detail and must not become a compatibility constraint on the caller.

**Consequence to accept:** a required error path with a genuinely helpful message,
and per-validator recipes in the docs (Zod, Valibot, ArkType). This must be decided
before M4, because tool definitions bake the shape into the public API.

---

### Q7 — Editing and regeneration: linear supersession vs message tree

**Blocking:** M2. **Type:** product + data model.
**Status:** unchanged; still the right question.

**Recommendation (unchanged):** linear history with `supersedes`/`supersededBy`,
nothing deleted implicitly. A tree changes the storage contract, pagination and
export format, and the spec asks only for "editing and regeneration support".
Revisit if branching becomes an explicit product requirement.

---

### Q10 — Default streaming HTTP framing

**Blocking:** M3. **Type:** DX vs interoperability.
**Status:** unchanged.

**Recommendation (unchanged):** NDJSON default, SSE as an option, both tested
through a real proxy. SSE is what `EventSource` and many proxies expect; NDJSON
avoids SSE's string-only payload and escaping edge cases. Flipping the default
before 1.0 is cheap if user research says otherwise.

---

### Q20 — Example HTTP integration

**Blocking:** M3 (example scope only). **Type:** docs/DX.
**Status:** recommendation revised. The previous version led with Hono.

**What needs deciding:** which example proves the library is framework-independent
without making "run the example" heavy.

**Options:** a framework-free Web-standard handler (`Request` → `ReadableStream`);
plain `node:http`; Hono; Next.js route handler.

**Recommendation:** lead with the **framework-free Web-standard handler** plus a
`node:http` variant, because the product principle is "no framework dependency" and
the example is the first place a reader checks whether that is true. Add Hono as a
secondary example and Next.js last (it is popular, but its dev server makes the
example heavier than the feature). Never let an example imply that Lyrionix provides
the server.

---

### Q21 — Structured output default mode and repair

**Blocking:** M5. **Type:** behaviour default.
**Status:** unchanged.

**Recommendation (unchanged):** `mode: 'auto'` prefers provider enforcement; repair
is opt-in and capped at one attempt, surfaced as an extra step. Silent extra model
calls are a cost and latency surprise, and the spec requires repair to be bounded
and opt-in.

---

### Q24 — `chat()` location

**Blocking:** M2. **Type:** package/API boundary.
**Status:** rewritten. With one package, "separate package" is no longer the
trade-off; root entry vs optional subpath is.

**What needs deciding:** whether the high-convenience orchestration
(load history → generate → persist) is exported from the root or from an opt-in
subpath such as `lyrionix/chat`.

**Options:** root entry; opt-in subpath; not provided (users compose primitives).

**Recommendation:** root entry. The product promise is the complete lifecycle, and
tree-shaking already prevents unused code from shipping. If `chat()` later
accumulates policy (routing, context management), move it to a subpath — that is a
minor, additive change — rather than splitting it now on speculation.

---

### Q12 — Middleware timing

**Blocking:** post-MVP. **Type:** architecture timing.
**Status:** unchanged.

**Recommendation (unchanged):** defer. `fetch` injection, logger, storage and the
provider contract already cover proxies, tracing, persistence and custom providers.
Designing hooks before the tool loop and retry semantics are stable would lock in
the wrong hook set.

---

### Q29 — Middleware in §10 vs a deferred implementation

**Blocking:** M1 (it is a public-API decision). **Type:** spec gap.
**Status:** new — found while cross-checking the specification against the plan.

**What needs deciding:** `lyrionix.md` §10's advanced path says developers should be
able to control "middleware and custom integrations", but `ARCHITECTURE.md` §18
defers a middleware pipeline to post-MVP. Those two statements cannot both stand
unexamined.

**Options**

1. Implement a general middleware pipeline in v0.1.
2. Implement a minimal, stable interceptor seam in v0.1 (request/response only).
3. Defer middleware and amend §10 to say "extension points" — naming the provider
   contract, storage contract, tool definitions, `fetch` injection and the logger as
   the supported seams.

**Reasoning:** option 1 contradicts the spec's own top risk (scope). Option 2 is
cheap to build but expensive to get right: a request/response interceptor cannot
express the cases people actually want (per-step retries, tool-result rewriting,
stream event filtering), so it would be replaced within two releases anyway. Option 3
is honest and keeps the MVP focused; the seams it names already cover proxies,
tracing, storage, custom providers and test injection.

**Recommendation: option 3**, with the §10 amendment reviewed by the owner. If the
owner wants middleware in the first release, option 2 is the smallest defensible
version — but then its hook set must be specified before M3, not improvised.

---

### Q11 — Documentation hosting

**Blocking:** M6. **Type:** infrastructure, low risk.
**Status:** unchanged, with one clarification: the docs site is **static** and is
not part of the library's runtime. It does not make Lyrionix a hosted product.

**Recommendation (unchanged):** Astro Starlight on Cloudflare Pages; GitHub Pages as
a fallback. Reversible and not worth extended deliberation.

---

### Q22 — Criteria for an "official" provider integration

**Blocking:** post-MVP (first community adapters). **Type:** governance.
**Status:** updated names and one added criterion.

**Proposed gate (for adoption):**

- Fixture-based contract suite green for every declared capability.
- A dated live smoke result recorded with the SDK version in the matrix.
- Credential handling passes the security checklist (no key in logs or errors).
- `browserAccess` declared and matching a dated manual CORS check.
- Complete `providerOptions` mapping documented, including unsupported parameters.
- Complete JSON Schema mapping for every declared tool/structured-output capability.
- A named code owner active within the last 90 days.
- No new runtime dependency without an ADR.

**Recommendation:** adopt as the gate, publish it in
`CONTRIBUTING.md#official-providers`, and demote an adapter to "community" after two
consecutive quarters without an active owner.

---

### Q23 — Contribution licensing: DCO or CLA

**Blocking:** first external PR. **Type:** legal.
**Status:** unchanged.

**Recommendation (unchanged):** DCO. It suits an MIT project, adds no signature
transfer and needs no CLA bot. A CLA would only make sense with a dual-license or
commercial plan, which the specification does not propose.

---

## E. Decisions That Need the Owner, Not Engineering

These are collected here so nothing is silently decided on the owner's behalf:

1. **Q27** — accept the single-package topology (and retire Q13 permanently).
2. **Q1 / Q9** — accept dual ESM+CJS on Node `>=22`.
3. **Q25** — accept `new Lyrionix({ providers })` as the public construction surface.
4. **Q26** — accept explicit `jsonSchema` instead of a Zod-only shortcut.
5. **Q4** — accept the per-provider browser policy and the
   `allowBrowserCredentials` acknowledgement.
6. **Q6** — confirm the §11 amendment in `lyrionix.md`.
7. **Q5** — resolve the name before M0 code exists.
8. **Q28** — approve the TypeScript pinning approach.
9. **Q2 / Q3** — confirm the provider surfaces (Responses; Gemini API).
10. **Q29** — confirm that middleware is post-MVP and §10 is amended accordingly.

---

## F. Questions Removed in This Revision

### Q13 — Lockstep vs independent package versioning — **removed**

**Why:** it existed only because the plan had five packages. With one published
package (`Q27`) there is nothing to version independently, no peer range to
maintain, and no fixed group to configure. Keeping it would preserve an assumption
that no longer matches the product.

**If Q27 is rejected:** reinstate Q13 verbatim, together with the peer-dependency
rules and the release-graph section that were removed from `TECH_STACK.md` §8.

### Q14 / Q15 — never existed — **noted**

`ROADMAP.md` previously referenced "Q14" for the HTTP example decision. The correct
reference is **Q20**; the roadmap has been corrected. No Q15 was ever created.

---

## G. Questions Deliberately Not Asked (and why)

| Topic | Why it is not an open question |
| --- | --- |
| Hosting a Lyrionix proxy/API for browsers | Would make the library a service; §0 of the spec forbids it. The developer's own route is the answer. |
| A Lyrionix-operated conversation database | Out of scope; storage is a contract plus an in-memory default. |
| An account system, dashboard or admin UI | Out of scope by product identity. |
| A CLI | Not requested, and not needed to install or use a library. Revisit only as a separate tool. |
| Which providers beyond the initial three | P2; Q22 sets the quality bar. |
| Embeddings in v0.1 | P2 in §7.19; adding it would repeat the scope failure the spec warns about. |
| Building an agent framework | Explicitly an optional layer (§7.21). |
| Whether token counts are exact | Answered by §7.15: never imply exactness; `Usage.source` records provenance. |
| Telemetry | Answered by §9: no hidden data collection; the library sends nothing except the provider request. |
