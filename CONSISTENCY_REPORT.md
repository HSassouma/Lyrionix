# Lyrionix — Cross-Document Consistency Report

> **Date:** 2026-12-08
> **Trigger:** clarification that Lyrionix is a JavaScript/TypeScript **library**
> distributed on npm — not a website, SaaS product, hosted service or backend
> platform.
> **Scope of this review:** every planning document in the repository. No code was
> written, no dependency was installed, nothing was published, nothing was committed.

---

## 1. Verdict

**`READY FOR HUMAN REVIEW`**

The documents now describe one product: a single npm package that a developer
installs into an application they own. The remaining work is **approval**, not
further analysis — nine decisions in §7 are the owner's to make, and none of them
blocks this review from being read.

The one caveat is stated plainly rather than hidden: several technical claims are
still unverified (§8), and two specification passages need an owner decision
(§6). Those are recorded, not resolved by assumption.

---

## 2. What Was Misunderstood Previously

The previous plan was internally coherent but built on a category error that spread
into five documents. Naming it precisely matters, because the fix was structural,
not editorial.

| # | Previous reading | Where it showed | Why it was wrong | Correction |
| --- | --- | --- | --- | --- |
| 1 | Lyrionix is a "runtime for AI application features" delivered as a **five-package ecosystem** (`@lyrionix/core`, three provider packages, testing) | `ARCHITECTURE.md` §16; `TECH_STACK.md` §8; `ROADMAP.md` M0; Q13 | The product is *one library a developer installs*. Five packages turn "install Lyrionix" into "discover, install and keep in step five packages", and turn adapter compatibility into a peer-range problem for users | One package `lyrionix`; adapters and testing are subpath entries (`lyrionix/openai`, `lyrionix/testing`) |
| 2 | Installation and import surface were nobody's requirement | Absent from `lyrionix.md` §10; unstated in the architecture | For a library, `npm install lyrionix` and what you can `import` *is* the product surface. A spec that never states it cannot be verified against it | Spec §0 and §10 now define install, subpaths, ESM+CJS, tree-shaking and type resolution; §11 gained four delivery checks |
| 3 | Browser support was one global policy with a borrowed `dangerouslyAllowBrowser` flag | `ARCHITECTURE.md` §14.1; Q4; Q18 | The three providers differ factually (OpenAI blocked by CORS, Anthropic header-gated, Gemini CORS-enabled), and the flag implied a safety switch that cannot exist | Per-adapter `browserAccess` metadata + `allowBrowserCredentials` acknowledgement + the developer's own proxy as the documented path |
| 4 | ESM-only was the right baseline because AI SDK 7 is ESM-only | `TECH_STACK.md` §3.2; Q1; Q9 | Competitor parity is not audience analysis. "CJS consumer" and "end-of-life Node" are different populations; the dual-package hazard was cited as unavoidable when it is removable by design | Dual ESM+CJS on Node `>=22`; error identity by `code` + `Symbol.for` brand instead of `instanceof` |
| 5 | Storage and conversations read like platform features ("built-in storage", "durable application resource") | `lyrionix.md` §7.4; `ARCHITECTURE.md` §10 | Ambiguity that invites a hosted-database reading. The spec already says developer-controlled, but the architecture did not make non-durability machine-checkable | Storage is a contract + `MemoryStore` with `capabilities.durable: false`; no Lyrionix data store; export/import is a format, not a service |
| 6 | Validation schema → provider JSON Schema was treated as free | `ARCHITECTURE.md` §11/§12; `TECH_STACK.md` §4.1 | Standard Schema standardises **validation**, not introspection. Every provider tool and structured-output API needs JSON Schema, so this is a P0 tooling gap, not a P2 nicety | Separate `schema` (validation) and `jsonSchema` (wire) inputs, explicit resolution order, fail fast with a fix in the message (Q26) |
| 7 | §11 was treated as the MVP ceiling while §7 P0 listed more | Q6; `ROADMAP.md` §9.3 | Two defensible readings, so scope could silently leak or be cut | §11 amended to include the missing P0 items; §7 remains binding (pending owner confirmation) |
| 8 | The roadmap referenced "Q14" for the HTTP example | `ROADMAP.md` M3 | Q14 never existed; the decision is Q20 | Reference corrected; the ghost noted in `OPEN_QUESTIONS.md` §F |

What was **not** wrong and was deliberately preserved: the provider-agnostic engine,
the low-level adapter contract, raw `fetch` instead of vendor SDKs, Standard Schema
for user validators, the async-generator stream with a `ReadableStream` projection,
store-assigned `seq` with revision CAS, linear edit history, the explicit
`'unknown'` capability state, and the testing toolkit. Those survive the identity
correction untouched (§4).

---

## 3. Architectural Decisions That Changed

| ADR | Before | After | Why | Where |
| --- | --- | --- | --- | --- |
| **A1** | Monorepo, 5 published packages | One package `lyrionix`, six subpath entries | One install; no version skew; per-provider code splitting preserved through separate build entries; community adapters can still be separate packages | `ARCHITECTURE.md` §16; `TECH_STACK.md` §3.4, §8 |
| **A12** (new) | ESM-only | Dual ESM + CJS | CJS consumers are not the same as EOL-Node users; the hazard is removed by non-`instanceof` error identity and zero module-level state | `ARCHITECTURE.md` §20; `TECH_STACK.md` §3.2; Q1 |
| **A13** (new) | Global browser guard + `dangerouslyAllowBrowser` | Per-adapter `browserAccess` + `allowBrowserCredentials` | Provider CORS policies differ and change; a global flag cannot be true for all three and implies safety that does not exist | `ARCHITECTURE.md` §14.1a; Q4, Q18 |
| **A14** (new) | Schema used for both validation and wire format | `schema` + optional `jsonSchema`, resolved in a defined order | Providers need JSON Schema; Standard Schema does not provide it; guessing would be dishonest | `ARCHITECTURE.md` §11.1a, §12; `TECH_STACK.md` §4.1; Q26 |
| **A15** (new) | `createLyrionix()` factory (undecided in practice) | `new Lyrionix({ providers })` + `prompt` sugar | One obvious construction path, familiar to SDK users; avoids hidden global clients | `ARCHITECTURE.md` §20; Q25 |
| **Release** | Changesets with independent versions + a fixed group + peer ranges | Changesets, one version, one tag | The machinery existed only to solve a five-package problem | `TECH_STACK.md` §8.2; `ENGINEERING_STANDARDS.md` §12 |
| **Dependencies** | Providers peer-depend on core | No peer and no optional dependencies in v0.1 | Nothing to peer against; a peer range is a claim that must be tested | `TECH_STACK.md` §11; `ENGINEERING_STANDARDS.md` §8 |

Two knock-on edits are worth calling out because they are easy to miss:

- **`StorageCapabilities.durable`** was added. Without it, "in-memory by default"
  and "conversations are durable" can both be true in the same document, and neither
  is checkable.
- **`browserAccess`** was added to adapter metadata rather than being prose in a
  guide. A claim in prose is a claim nobody tests.

---

## 4. Decisions That Remain Valid

These were re-examined against the clarified identity and kept. The reason in each
case is that the decision is about *correctness or honesty*, not about product
category.

| Decision | Why it still holds |
| --- | --- |
| **A2** Low-level `LanguageModel` contract; the engine owns retry, tools, streaming, usage | One implementation of the semantics is what makes cross-provider behaviour identical and testable. Splitting providers into packages did not affect this |
| **A3** Raw `fetch`, no vendor SDKs | Edge compatibility, full payload access, and a dependency surface a library can defend. Unaffected by packaging |
| **A4** Standard Schema for user schemas; Zod internal | No validator lock-in. The new Q26 keeps this honest instead of quietly making Zod the public contract |
| **A5** Async generator canonical; `ReadableStream` projection | Works in Node, browsers and edge; trivially testable; no `node:stream` in universal code |
| **A6** Store-assigned `seq` + revision CAS | Deterministic ordering without a database, and concurrency semantics a custom store can implement |
| **A7** Linear history with `supersedes` | Matches what the spec asks; a tree changes storage, pagination and export for a feature nobody requested |
| **A8** `'unknown'` capability ≠ unsupported | The only reading consistent with both "honest compatibility" and "same basic flow" |
| **A9** `EventStore` interface only in v0.1 | Keeps P1 resumability additive without shipping durable event storage |
| **A10** Stateless, transport-injected adapters | Fixture replay, proxies and tests fall out for free; also what makes community adapters feasible |
| **A11** No globals; multiple clients per process | Required for multi-tenant apps and tests; now also the reason duplicate package copies are safe |
| **Error taxonomy + redaction at construction** | Public, stable `code`s and planted-secret tests are a library's trust surface |
| **Stream invariants (`seq`, one terminal event)** | Consumers build UIs on it; changing it breaks every frontend |
| **Vitest, tsdown, typescript-eslint, publint/attw, Starlight** | Still appropriate; `attw` becomes *more* important with dual output, and the stack section says so |

---

## 5. Question Register Changes

IDs are stable so old references remain traceable. Q13 is retained as a tombstone
rather than deleted silently.

### Added

| ID | Question | Why it was missing |
| --- | --- | --- |
| **Q25** | Public client shape (`new Lyrionix` vs factory vs global functions) | The docs used `createLyrionix()` everywhere without ever deciding it; the spec's example was explicitly illustrative |
| **Q26** | Validation schema → wire JSON Schema | Discovered while checking what providers actually need; affects P0 tools, not just structured output |
| **Q27** | One package vs multi-package ecosystem | The central consequence of the clarified identity; must be an explicit owner decision, not an inference |
| **Q28** | TypeScript 5.x vs native 7.x pin | Previously a note in the stack doc; it blocks M0 and changes emitted declarations |
| **Q29** | Spec §10 lists middleware; architecture defers it | Found by cross-checking the spec's advanced-path list against the deferred list |

### Removed

| ID | Item | Reason |
| --- | --- | --- |
| **Q13** | Lockstep vs independent package versioning | It existed only because there were five packages. One package makes it meaningless. Reinstatement instructions are in `OPEN_QUESTIONS.md` §F in case Q27 is rejected |
| **Q14 / Q15** | Never existed | A stale roadmap reference; the real decision is Q20. Noted so future readers do not hunt for them |

### Rewritten (same intent, corrected assumptions)

| ID | What changed |
| --- | --- |
| **Q1** | Recommendation flipped from ESM-only to dual; reasoning now about audience and a removable hazard, not competitor parity |
| **Q4** | Global flag replaced by per-provider policy with verified CORS facts; the proxy path is first-class |
| **Q9** | Node floor separated from module format; Node 20 EOL date added; CI matrix specified |
| **Q18** | "Browser support" split into bundling, provider network access, and persistence — three questions previously conflated |
| **Q20** | Example order changed: framework-free Web-standard handler first, Hono second, Next.js last |
| **Q24** | Reframed from "separate package" to "root entry vs optional subpath" |
| **Q5** | Now about the unscoped `lyrionix` name and `lyrionix-provider-*` add-on naming |
| **Q8** | Simplified: baked data + runtime overrides; release cadence, not distribution |
| **Q6** | Marked resolved by amendment, pending owner confirmation |
| **Q22** | Added `browserAccess` and JSON Schema mapping to the official-adapter gate |

### Unchanged

Q2, Q3, Q7, Q10, Q11, Q12, Q16, Q17, Q19, Q21, Q23. These were re-read against the
identity clarification and are unaffected by it.

---

## 6. Remaining Contradictions

| Item | Type | Status |
| --- | --- | --- |
| **§10 lists "middleware and custom integrations" in the advanced path, while the architecture defers middleware** | Genuine spec/plan contradiction | **Open — Q29.** Recommendation: defer middleware, amend §10 to name the provider contract, storage contract, tools, `fetch` injection and logger as the supported seams. Needs an owner decision |
| **§11 omitted P0 items (§7.3 editing/regeneration, §7.6 multi/parallel tools, §7.8 ids and logging, §7.9 provenance, §7.7 provider-vs-SDK enforcement)** | Spec internal inconsistency | **Resolved by amendment** — §11 now lists them. Needs confirmation that §7 remains binding |
| **"A conversation is a durable application resource" vs in-memory storage by default** | Apparent contradiction | **Resolved by mechanism**, not by wording: `MemoryStore.capabilities.durable === false`, and §7.4 now says plainly that the default is non-durable across restarts. Durability is what a developer's store provides |
| **"Same basic application flow" vs "no false equivalence"** | Policy tension | **Resolved by policy (Q16):** same API, degraded with warnings and explicit metadata. Documented as a guarantee, not left to interpretation |
| **"Contract tests for claimed capabilities" vs `'unknown'` state** | Policy tension | **Resolved by policy (Q17):** the suite runs against declared capabilities; `unknown` means "attempt, mark unverified, report honestly" |
| **§10 "context handling" vs §7.15 context management being P1** | Ambiguity | **Clarified by interpretation, not amended:** in v0.1 this means explicit control of messages, system instructions and params. Automatic trimming/compaction is P1. Flagged here because a reader could expect more |
| **"Google Gemini" is ambiguous between Gemini API and Vertex AI** | Spec ambiguity | **Open — Q3.** Recommendation: Gemini API for v0.1, Vertex as a later adapter |
| **"OpenAI" is ambiguous between Responses and Chat Completions** | Spec ambiguity | **Open — Q2.** Recommendation: Responses in v0.1, `openai-compatible` post-MVP |

No contradiction was resolved by quietly deleting a requirement. Where the answer was
a policy, it is stated in both the architecture and the question log; where it needs
the owner, it is in §7 below.

---

## 7. Decisions That Require Approval

These are recommendations, not decisions. They are ordered by how expensive they are
to reverse.

| # | Decision | Recommendation | If rejected |
| --- | --- | --- | --- |
| 1 | **Package topology (Q27)** | One package `lyrionix`, adapters as subpaths | Reinstating multi-package requires re-adding Q13, peer ranges and the release graph; do it now, not after M0 |
| 2 | **Module format (Q1)** | Dual ESM + CJS | ESM-only is simpler but excludes CJS consumers; the pack-smoke fixtures would be reduced accordingly |
| 3 | **Node floor (Q9)** | `>=22`, tested on 22 and 26 | Dropping to 20 means supporting an EOL runtime; raising to 24 shrinks the audience for little gain |
| 4 | **Public client shape (Q25)** | `new Lyrionix({ providers })` with `prompt` sugar | A factory is a mechanical rename before M0 and a breaking change after |
| 5 | **Schema contract (Q26)** | Explicit `jsonSchema`, fail fast, no Zod-specific converter | A Zod shortcut is convenient but couples the public API to one validator's version |
| 6 | **Browser policy (Q4)** | Per-provider `browserAccess` + explicit acknowledgement; proxy documented first | A single global flag would be simpler and dishonest; "browser unsupported" would be clearer but loses legitimate proxy use |
| 7 | **§11 amendment (Q6)** | §7 binding, §11 is the gate and now lists every P0 item | If §11 is the ceiling, M2/M4/M5 shrink and the "complete lifecycle" promise is reworded |
| 8 | **Name (Q5)** | Verify `lyrionix` on npm, GitHub, domains, trademark before M0 code exists | A scoped package or rename changes every import in every example and fixture |
| 9 | **TypeScript pin (Q28)** | Latest 5.x in M0; adopt 7.x only after the verification checklist | Shipping on 7.x early risks declaration drift that `attw` may not catch semantically |
| 10 | **Middleware scope (Q29)** | Defer; amend §10 to name the existing extension seams | If middleware ships in v0.1, its hook set must be specified before M3 |

The provider surfaces (Q2 Responses, Q3 Gemini API) also need confirmation, but they
are reversible behind an adapter and are therefore not in the critical list.

---

## 8. Technical Claims Still Needing Verification

Nothing in this list was verified by running code; the documents say so at the point
of the claim.

| Claim | Why it is open | When / how |
| --- | --- | --- |
| tsdown emits `.d.cts` for the CJS format and `attw` passes for both conditions | Dual output is new in this revision; tsdown is pre-1.0 | M0, with the `tsc` fallback prepared |
| TypeScript 5.x vs native 7.x flag behavior (`isolatedDeclarations`, `verbatimModuleSyntax`, declaration parity) | Ecosystem mid-transition in late 2026 | M0, both lines, checklist in `TECH_STACK.md` §3.1 |
| OpenAI Responses vs Chat Completions feature/limits mapping | Vendor surface changes; affects what "preserved metadata" means | M1, against current OpenAI docs |
| Provider stream chunk shapes (tool-argument deltas, reasoning, usage) | Not observable without implementation | M1, recorded fixtures |
| Native JSON-schema structured output per model, and its strictness | Needed to seed the capability registry | M1/M5, per model |
| Gemini API vs Vertex AI parity for the features claimed | Different products, different auth | M1, capability matrix |
| Browser CORS behavior per provider | Dated manual check (2026-12-08), decays with vendor policy | Every release; automated tests cover our guard, not their CORS |
| `workerd` test harness cost inside CI budget | Feasibility unknown | M0 (time-boxed); do not claim edge support until green |
| Standard JSON Schema (`~standard.jsonSchema`) adoption | Emerging extension, not universal | M4, before finalizing Q26 ergonomics |
| Node 22/24/26 CI matrix and `engines` behavior | Not yet executed | M0 |

One limitation of this review should be stated: the Mermaid diagrams were edited as
text and **not rendered**. Their syntax was kept to the same patterns as before, but a
render check belongs to the first documentation build.

---

## 9. Cross-Document Checks Performed

| Check | Result |
| --- | --- |
| Stale package references (`@lyrionix/*`, `packages/`, `createLyrionix`, `MemoryStorage`, `provider-kit`) | None remaining, except deliberate mentions of the rejected alternative in `ARCHITECTURE.md` §16.1 and the history in `OPEN_QUESTIONS.md` |
| Monorepo/workspace assumptions outside historical notes | None remaining |
| Question IDs referenced anywhere vs defined in `OPEN_QUESTIONS.md` | Consistent; Q13 is a labelled tombstone, Q14/Q15 are explained as never existing |
| Package/entry names across documents | `lyrionix`, `lyrionix/openai`, `/anthropic`, `/google`, `/testing`, `/provider`, `/node` — identical in spec, architecture, stack, roadmap, standards |
| Code-fence parity per document | Even in every file (ARCHITECTURE 54, TECH_STACK 4, ROADMAP 0, ENGINEERING_STANDARDS 2, OPEN_QUESTIONS 0, `lyrionix.md` 4) |
| Repository state | Only Markdown planning files are new; no source files, no dependency install, no commit, `README.md` untouched (still UTF-16LE, deferred to M6) |
| Public API naming | `new Lyrionix`, `ai.generate`, `prompt` sugar consistent across all five documents and the spec examples |

---

## 10. What Changed, Document by Document

| Document | Change | Size |
| --- | --- | --- |
| `lyrionix.md` | Added normative §0 identity; library wording throughout; install/package surface in §10; storage clarified in §7.4; per-provider browser requirement in §9; §11 amended; §17 decisions updated; §19 revision log | 1,399 lines |
| `ARCHITECTURE.md` | Single-package topology and directory tree; subpath entry points; import-graph rules; dual-format packaging; per-adapter browser policy; schema/wire separation; ADR log updated (A1, A12–A15) | 1,300 lines |
| `TECH_STACK.md` | Dual ESM+CJS; Node floor with verified schedule; single-package repo/release; pack-smoke CI job; dependency and risk updates; verified/assumed split extended | 676 lines |
| `ROADMAP.md` | M0 delivers an installable package with pack smoke; component paths; dependencies on Q20/Q27; gate criteria include packaging | 627 lines |
| `ENGINEERING_STANDARDS.md` | Packaging contract (§4.3); no-`instanceof` rule; subpath API list; no peer/optional deps; single-package release/tagging | 463 lines |
| `OPEN_QUESTIONS.md` | Rewritten: Q25–Q29 added, Q13 removed with reasoning, Q1/Q4/Q9/Q18/Q20/Q24/Q5/Q8 rewritten, approval list added | 648 lines |
| `CONSISTENCY_REPORT.md` | This document | new |

---

## 11. Bottom Line

The product described by these documents is:

> **Lyrionix is an independent, reusable JavaScript/TypeScript library that developers
> install in their own projects to simplify and unify interactions with AI providers.**

It is a developer tool, not a platform. It ships no service, holds no data, requires
no account and imposes no framework. Its value is the API, the abstractions, the
provider coverage, the reliability semantics, the honest capability reporting, the
documentation and the testing toolkit.

Every document now reflects that identity, and the places where the evidence is not
yet in are labelled as such rather than asserted.

**Verdict: `READY FOR HUMAN REVIEW`**
