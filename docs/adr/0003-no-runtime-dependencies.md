# ADR 0003 — No runtime dependencies

**Status:** Accepted (2026-12-09)

## Context

`TECH_STACK.md` proposed `zod` as the only runtime dependency, used internally for validation, with Standard Schema as the public schema contract.

## Decision

Ship with **zero** runtime dependencies.

## Reasoning

- The library's own validation needs are small and explicit: tool input validation and structured-output validation both delegate to the caller's Standard Schema validator. There is no internal schema to parse.
- Provider payloads are parsed defensively by hand (optional chaining plus explicit narrowing), which is what a wire adapter needs anyway — a schema library would add a second, divergent description of the same payload.
- Every runtime dependency is a supply-chain and compatibility liability for a library whose value proposition is reliability. Removing the only one is a strict improvement.
- Standard Schema types are declared structurally in `src/standard-schema.ts`, so consumers are never forced to install a validator, and any validator (Zod, Valibot, ArkType, hand-written) works.

## Consequences

- No Zod-specific convenience path. Applications pass `jsonSchema` explicitly, which is required on the wire regardless.
- `package.json` has no `dependencies` field, and the published tarball contains only the library.
