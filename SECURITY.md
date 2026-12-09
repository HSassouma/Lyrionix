# Security policy

## Supported versions

| Version | Supported |
| --- | --- |
| 0.1.x | Yes |

Pre-1.0, only the latest published minor receives security fixes.

## Reporting a vulnerability

Please report security issues **privately**, not in a public issue or pull request. Use
the repository's private vulnerability reporting feature (GitHub → Security → Report a
vulnerability). If that is unavailable, contact a maintainer directly through a private
channel on the repository.

Include:

- the affected version and entry point,
- a minimal reproduction or description of the flaw,
- the impact you believe it has (credential exposure, request forgery, data leakage,
  denial of service, …),
- any suggested fix.

We will acknowledge the report, investigate, and coordinate a fix and disclosure with
you. Please give us reasonable time before publishing details.

## Security model

Lyrionix is a client library with no server component. It does not collect telemetry, and
it sends data only to the provider endpoints you configure.

- **Credentials are passed explicitly** in provider configuration. The library never reads
  API keys from the environment.
- **Secrets are redacted** from error details and returned provider metadata using each
  provider's known key names plus generic bearer/API-key patterns. Redaction is
  defence-in-depth, not a guarantee: do not attach raw request objects containing keys to
  your own logs.
- **Browser use is limited by provider policy.** A key embedded in browser code is visible
  to anyone using the application; no library can make it secret. Browser access is
  guarded by a best-effort credential check and documented per provider in
  `docs/runtimes-and-security.md`. Do not treat that check as a security boundary.
- **No implicit persistence.** The default store keeps conversations in memory for the
  lifetime of the process. Persisting user content requires you to supply a store.
- **Tool execution is opt-in.** Tools are validated before execution and can require
  approval; model-generated arguments are untrusted input.

## Out of scope

- Vulnerabilities in provider APIs or SDKs.
- Credentials committed to an application that uses the library.
- Attacks that require an already-compromised host or process.
- Browser-side key exposure that follows from embedding a key in client code.
