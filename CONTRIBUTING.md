# Contributing to Lyrionix

Thanks for helping. Lyrionix is a library other applications depend on, so the bar is
correctness and honesty about provider behaviour, not novelty.

## Setup

```bash
npm install
npm run verify
```

`verify` runs type checking, linting, the test suite, the build, the export-graph check
and package validation. A pull request is expected to leave all of it green.

## Ground rules

- **No false equivalence.** Do not report a capability a provider or model does not have.
  Unverified support is `"unknown"`, not `true`.
- **No mandatory infrastructure.** The library must keep working with only the
  developer's own credentials and endpoints.
- **No runtime dependencies** without a compelling, documented reason (see
  `docs/adr/0003-no-runtime-dependencies.md`).
- **No secrets in tests, fixtures or examples.** Use the deterministic mock provider and
  wire-format fixtures in `lyrionix/testing`.
- **Docs move with code.** If behaviour changes, update the matching page in `docs/` and,
  when the change is significant, add an ADR under `docs/adr/`.

## Adding or changing a provider adapter

1. Implement the `ProviderAdapter` / `LanguageModel` contract from
   `src/provider/contract.ts`.
2. Reuse the shared kit in `src/kit/` (HTTP, SSE, abort, credential policy) rather than
   copying provider-shaped helpers.
3. Map provider failures through `src/errors/normalize.ts`; preserve status codes,
   request ids and provider error bodies.
4. Declare capabilities honestly, with provenance and an `updatedAt` date.
5. Add fixture-based request/response tests, streaming lifecycle tests and contract
   checks. Live tests must be opt-in and must never run in default CI.
6. Extend `docs/providers.md` and `docs/limitations.md` with what is and is not supported.

## Tests

- `npm run test` — deterministic suite, no network.
- `npm run test:coverage` — coverage run.
- Live provider tests require real credentials and are never part of the default suite.
  If you add one, keep it skipped unless its key is present, and never record fabricated
  results.

## Commits and changesets

- Keep commits focused and describe *why* a change was made.
- For user-visible changes, add a Changeset:

  ```bash
  npx changeset
  ```

  Choose the appropriate semver bump and write the entry for consumers.

## Pull requests

- Explain the behaviour change and how it was verified.
- Call out provider differences and anything a consumer could observe.
- Do not include generated `dist/` output; CI builds it.

## Reporting security issues

Do not open a public issue. See [SECURITY.md](./SECURITY.md).
