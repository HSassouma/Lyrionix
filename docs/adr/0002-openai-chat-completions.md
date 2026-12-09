# ADR 0002 — OpenAI adapter targets Chat Completions

**Status:** Accepted (2026-12-09)

## Context

`OPEN_QUESTIONS.md` Q2 recommended the OpenAI Responses API. The implementation had to choose one wire format for 0.1.

## Decision

Use `POST /v1/chat/completions`.

## Reasoning

- It is the format every OpenAI-compatible gateway implements, so `baseURL` + `authorization` works against Azure-style gateways, proxies and local servers — the browser-safe and self-hosted paths the library explicitly supports.
- It covers every MVP capability: streaming, tools (including parallel calls), native `json_schema` structured output, usage details.
- Responses-only features (server-side conversation state, built-in tools) are not in scope for 0.1 and would not be used.

## Consequences

- `maxOutputTokens` is sent as `max_completion_tokens`, the current parameter name.
- Reasoning content cannot be replayed; it produces a `REASONING_DROPPED` warning.
- A Responses-API adapter can be added later as a separate provider id without breaking this one. The normalized model does not assume either wire format.
