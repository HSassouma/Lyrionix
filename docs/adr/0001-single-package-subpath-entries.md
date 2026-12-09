# ADR 0001 — One package with subpath entries

**Status:** Accepted (2026-12-09)

## Context

The planning documents proposed both a multi-package ecosystem (`@lyrionix/core` + `@lyrionix/provider-*`) and a single package with subpath entries. The product promise is `npm install lyrionix`.

## Decision

Ship one package, `lyrionix`, with provider adapters and tooling as subpath entry points:

```
lyrionix            root: client, model, engine, conversations, storage, tools, output, errors
lyrionix/openai     adapter
lyrionix/anthropic  adapter
lyrionix/google     adapter
lyrionix/testing    mock provider, fixtures, contract checks
lyrionix/provider   adapter-authoring kit (experimental)
```

## Consequences

- One version, one changelog, one install. An adapter can never be mismatched with the engine that drives it — which matters because retry, the tool loop and stream framing live in the engine.
- Per-provider weight is preserved: each entry is a separate build output, and the root entry contains no adapter code (enforced by `scripts/check-export-graph.mjs`).
- Community adapters remain separate packages (`lyrionix-provider-<name>`), because they are not maintained in lockstep.
- Cost: six build entries × two formats, and a packaging check that must keep the root entry provider-free.
