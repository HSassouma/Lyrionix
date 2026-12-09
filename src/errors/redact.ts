const SENSITIVE_KEY =
  /^(authorization|api[-_]?key|x[-_](?:goog[-_])?api[-_]?key|key|token|access[-_]?token|secret|password|credential|session[-_]?token)$/i;
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/g;
const SECRET_LIKE = /\b(sk-[A-Za-z0-9_-]{8,}|sk-ant-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{10,})\b/g;

export const REDACTED = "[REDACTED]";

/** Strip credentials from any string. Best-effort by design; see SECURITY.md. */
export function redactString(value: string): string {
  return value.replace(BEARER, `$1 ${REDACTED}`).replace(SECRET_LIKE, REDACTED);
}

/**
 * Deep-redact an arbitrary value: known sensitive keys (case-insensitive) and
 * secret-shaped strings are replaced. Cyclic and exotic values degrade safely.
 */
export function redact(value: unknown, seen = new WeakSet<object>()): unknown {
  if (typeof value === "string") return redactString(value);
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return "[Circular]";
  seen.add(value);

  if (Array.isArray(value)) return value.map((item) => redact(item, seen));
  if (value instanceof Error) {
    return { name: value.name, message: redactString(value.message) };
  }

  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    out[key] = SENSITIVE_KEY.test(key) ? REDACTED : redact(entry, seen);
  }
  return out;
}

export function redactRecord(
  value: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (value === undefined) return undefined;
  return redact(value) as Record<string, unknown>;
}
