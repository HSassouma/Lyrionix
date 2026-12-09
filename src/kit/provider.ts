import { InsecureCredentialError, InvalidRequestError } from "../errors/index.js";
import { emitLog, type Logger } from "../logging.js";
import { systemText } from "../model/parts.js";
import type { ProviderMetadata } from "../model/types.js";
import type { JsonSchema } from "../standard-schema.js";
import type {
  BrowserAccess,
  CallOptions,
  ModelRequest,
  OutputSpecForModel,
} from "../provider/contract.js";

export interface CredentialConfig {
  apiKey?: string;
  /** Browser-safe path: a function that returns a short-lived token. */
  authorization?: () => string | Promise<string>;
  baseURL?: string;
  headers?: Record<string, string>;
  fetch?: typeof fetch;
  timeoutMs?: number;
  allowBrowserCredentials?: boolean;
}

export function isBrowserLike(): boolean {
  const scope = globalThis as { window?: unknown; document?: unknown };
  return scope.window !== undefined && scope.document !== undefined;
}

/**
 * A library cannot make a key secret once it is in a browser bundle. This is a
 * mistake-prevention guard, not a security boundary: it blocks the provider
 * policies that cannot work (or are plainly unsafe) and explains the proxy path.
 */
export function assertBrowserCredentialPolicy(options: {
  provider: string;
  browserAccess: BrowserAccess;
  staticKey: string | undefined;
  allowBrowserCredentials: boolean | undefined;
  logger: Logger;
}): void {
  if (!isBrowserLike() || options.staticKey === undefined) return;
  if (options.browserAccess === "proxy-required") {
    throw new InsecureCredentialError({
      message: `The ${options.provider} API key cannot be used from browser code: ${options.provider} does not allow cross-origin browser requests. Call ${options.provider} from your own server route and pass \`baseURL\` plus \`authorization: async () => token\` to the client instead.`,
      provider: options.provider,
    });
  }
  if (options.allowBrowserCredentials !== true) {
    throw new InsecureCredentialError({
      message: `Refusing to embed a ${options.provider} API key in browser code: every visitor can read it. Set \`allowBrowserCredentials: true\` if you accept that, or (recommended) call your own server route with \`baseURL\` + \`authorization: async () => token\`.`,
      provider: options.provider,
    });
  }
  emitLog(options.logger, {
    level: "warn",
    message: `A static ${options.provider} API key is being used in a browser environment and is publicly visible. Prefer your own server route.`,
    provider: options.provider,
  });
}

export async function resolveAuthHeaders(
  provider: string,
  config: CredentialConfig,
  scheme: { header: string; prefix?: string },
  extra: Record<string, string> = {},
): Promise<Record<string, string>> {
  const headers: Record<string, string> = { ...extra };

  if (config.authorization) {
    const token = await config.authorization();
    if (typeof token !== "string" || token.length === 0) {
      throw new InvalidRequestError({
        message: `The ${provider} authorization callback returned an empty token.`,
        provider,
      });
    }
    headers[scheme.header] = `${scheme.prefix ?? ""}${token}`;
    return headers;
  }

  if (config.apiKey === undefined || config.apiKey.length === 0) {
    throw new InvalidRequestError({
      message: `No ${provider} credentials configured. Pass \`apiKey\` (server-side) or \`authorization\` (token function).`,
      provider,
      details: { reason: "missing_credentials" },
    });
  }
  headers[scheme.header] = `${scheme.prefix ?? ""}${config.apiKey}`;
  return headers;
}

export function resolveBaseURL(config: CredentialConfig, fallback: string): string {
  const base = config.baseURL ?? fallback;
  return base.replace(/\/+$/, "");
}

export function outputPrompt(spec: OutputSpecForModel): string | undefined {
  if (spec.mode !== "prompt" && spec.mode !== "json-mode" && !spec.jsonSchema) return undefined;
  const name = spec.name ? ` named "${spec.name}"` : "";
  const description = spec.description ? ` ${spec.description}` : "";
  const schema = spec.jsonSchema
    ? `\n\nJSON Schema:\n${JSON.stringify(spec.jsonSchema, null, 2)}`
    : "";
  return `Respond with a single JSON object${name} that conforms to the schema below.${description} Do not include prose or markdown fences.${schema}`;
}

export function jsonSchemaName(spec: OutputSpecForModel, fallback: string): string {
  const raw = spec.name ?? fallback;
  return raw.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64) || "output";
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function stringifyJson(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value) ?? "null";
  } catch {
    return String(value);
  }
}

export function parseToolArguments(raw: string): unknown {
  if (raw.trim().length === 0) return {};
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return { __unparsed: raw };
  }
}

export function isUnparsedToolInput(input: unknown, inputRaw?: string): boolean {
  if (!isRecord(input) || typeof input["__unparsed"] !== "string") return false;
  return (
    Object.keys(input).length === 1 && (inputRaw === undefined || input["__unparsed"] === inputRaw)
  );
}

export function resolveInstructions(request: ModelRequest): string | undefined {
  const parts: string[] = [];
  const hoisted = request.instructions?.filter((text) => text.length > 0).join("\n\n");
  if (hoisted) parts.push(hoisted);
  const inline = systemText(request.messages);
  if (inline) parts.push(inline);
  return parts.length > 0 ? parts.join("\n\n") : undefined;
}

export function applyProviderOptions(
  body: object,
  providerOptions: ProviderMetadata | undefined,
  provider: string,
): void {
  const extra = providerOptions?.[provider];
  if (!isRecord(extra)) return;
  const target = body as Record<string, unknown>;
  for (const [key, value] of Object.entries(extra)) {
    if (key in target) continue;
    target[key] = value;
  }
}

export function callTransportOptions(
  provider: string,
  model: string,
  options: CallOptions,
  providerFetch?: typeof fetch,
): { provider: string; model: string; signal?: AbortSignal; fetch?: typeof fetch } {
  const resolvedFetch = options.fetch ?? providerFetch;
  return {
    provider,
    model,
    ...(options.signal === undefined ? {} : { signal: options.signal }),
    ...(resolvedFetch === undefined ? {} : { fetch: resolvedFetch }),
  };
}

export type { JsonSchema };
