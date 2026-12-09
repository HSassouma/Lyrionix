/**
 * `lyrionix/testing` — deterministic fakes so application AI flows can be tested
 * without credentials, network access or live providers.
 */

import { LyrionixError, toLyrionixError } from "./errors/index.js";
import { emptyUsage, unknownCapabilities } from "./model/types.js";
import type {
  ConversionWarning,
  FinishReason,
  ModelCapabilities,
  ProviderMetadata,
  Usage,
} from "./model/types.js";
import type {
  BrowserAccess,
  CallOptions,
  LanguageModel,
  ModelRequest,
  ModelResponse,
  ModelStream,
  ModelStreamPart,
  ProviderAdapter,
} from "./provider/contract.js";
import type { StreamEvent } from "./stream/events.js";

export interface MockStreamScript {
  /** Explicit deltas; when omitted, `text` is chunked deterministically. */
  deltas?: string[];
  chunkDelayMs?: number;
  /** Emit this many deltas, then fail. */
  failAfter?: number;
  error?: LyrionixError;
}

export interface MockScript {
  text?: string;
  reasoning?: string;
  toolCalls?: Array<{ id?: string; name: string; input: unknown }>;
  finishReason?: FinishReason;
  usage?: Partial<Usage>;
  error?: LyrionixError;
  warnings?: ConversionWarning[];
  providerMetadata?: ProviderMetadata;
  raw?: unknown;
  stream?: MockStreamScript;
}

export interface MockProviderOptions {
  providerId?: string;
  modelId?: string;
  /** Consumed in order; the last script repeats. */
  scripts?: MockScript[];
  capabilities?: Partial<ModelCapabilities>;
  browserAccess?: BrowserAccess;
  models?: string[];
}

export interface MockProvider extends ProviderAdapter {
  readonly calls: ModelRequest[];
  readonly streamCalls: ModelRequest[];
  reset(): void;
}

/**
 * A provider adapter driven by a script. Deterministic, credential-free, and
 * usable anywhere a real adapter is.
 */
export function mockProvider(options: MockProviderOptions = {}): MockProvider {
  const providerId = options.providerId ?? "mock";
  const modelId = options.modelId ?? "mock-model";
  const scripts = options.scripts ?? [{ text: "Hello from the mock provider." }];
  const calls: ModelRequest[] = [];
  const streamCalls: ModelRequest[] = [];
  let index = 0;

  const capabilities: ModelCapabilities = {
    ...unknownCapabilities(),
    streaming: true,
    tools: true,
    structuredOutput: "native",
    ...options.capabilities,
  };

  const nextScript = (): MockScript => {
    const script = scripts[Math.min(index, scripts.length - 1)] ?? {};
    index += 1;
    return script;
  };

  const model: LanguageModel = {
    providerId,
    modelId,
    capabilities,
    browserAccess: options.browserAccess ?? "direct",

    async generate(request: ModelRequest, callOptions: CallOptions): Promise<ModelResponse> {
      calls.push(request);
      const script = nextScript();
      if (callOptions.signal?.aborted) {
        throw new LyrionixError({
          code: "CANCELLED",
          message: "Request was cancelled.",
          provider: providerId,
        });
      }
      if (script.error) throw script.error;

      const content: ModelResponse["content"] = [];
      if (script.reasoning) content.push({ type: "reasoning", text: script.reasoning });
      if (script.text) content.push({ type: "text", text: script.text });
      for (const [callIndex, call] of (script.toolCalls ?? []).entries()) {
        content.push({
          type: "tool-call",
          toolCallId: call.id ?? `call_${callIndex}`,
          toolName: call.name,
          input: call.input,
          inputRaw: JSON.stringify(call.input),
        });
      }

      return {
        content,
        finishReason: script.finishReason ?? (script.toolCalls?.length ? "tool-calls" : "stop"),
        usage: { ...emptyUsage(), ...script.usage, source: script.usage?.source ?? "provider" },
        ...(script.providerMetadata === undefined
          ? {}
          : { providerMetadata: script.providerMetadata }),
        ...(script.raw === undefined ? {} : { raw: script.raw }),
        ...(script.warnings === undefined ? {} : { warnings: script.warnings }),
      };
    },

    async stream(request: ModelRequest, callOptions: CallOptions): Promise<ModelStream> {
      streamCalls.push(request);
      const script = nextScript();
      if (script.error) throw script.error;
      return { parts: streamParts(script, providerId, callOptions.signal) };
    },
  };

  return {
    providerId,
    browserAccess: model.browserAccess,
    listModels: () => options.models ?? [modelId],
    model: () => model,
    calls,
    streamCalls,
    reset: () => {
      index = 0;
      calls.length = 0;
      streamCalls.length = 0;
    },
  };
}

async function* streamParts(
  script: MockScript,
  providerId: string,
  signal: AbortSignal | undefined,
): AsyncGenerator<ModelStreamPart> {
  const stream = script.stream ?? {};
  const deltas = stream.deltas ?? chunk(script.text ?? "");
  let emitted = 0;

  for (const delta of deltas) {
    if (signal?.aborted) {
      throw new LyrionixError({
        code: "CANCELLED",
        message: "Request was cancelled.",
        provider: providerId,
      });
    }
    if (stream.failAfter !== undefined && emitted >= stream.failAfter) {
      throw (
        stream.error ??
        new LyrionixError({ code: "PROVIDER_UNAVAILABLE", message: "Mock stream failed." })
      );
    }
    if (stream.chunkDelayMs)
      await new Promise((resolve) => setTimeout(resolve, stream.chunkDelayMs));
    emitted += 1;
    yield { type: "text-delta", delta, partIndex: 0 };
  }

  for (const [callIndex, call] of (script.toolCalls ?? []).entries()) {
    const id = call.id ?? `call_${callIndex}`;
    const args = JSON.stringify(call.input);
    yield {
      type: "tool-call-start",
      toolCallId: id,
      toolName: call.name,
      partIndex: callIndex + 1,
    };
    yield { type: "tool-call-delta", toolCallId: id, argumentsDelta: args };
    yield { type: "tool-call-end", toolCallId: id, inputRaw: args };
  }

  yield {
    type: "finish",
    finishReason: script.finishReason ?? (script.toolCalls?.length ? "tool-calls" : "stop"),
    usage: { ...emptyUsage(), ...script.usage, source: script.usage?.source ?? "provider" },
    ...(script.providerMetadata === undefined ? {} : { providerMetadata: script.providerMetadata }),
    ...(script.warnings === undefined ? {} : { warnings: script.warnings }),
  };
}

function chunk(text: string): string[] {
  if (text.length === 0) return [];
  const size = Math.max(1, Math.ceil(text.length / 4));
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out;
}

/** Verify the documented stream lifecycle invariants on a recorded event list. */
export function assertStreamInvariants(events: readonly StreamEvent[]): void {
  if (events.length === 0) throw new Error("Stream emitted no events.");
  const first = events[0];
  if (first?.type !== "stream-start") throw new Error("First stream event must be stream-start.");
  if (first.seq !== 0) throw new Error("stream-start must have seq 0.");

  for (const [index, event] of events.entries()) {
    if (event.seq !== index) {
      throw new Error(`Stream seq must be contiguous: expected ${index}, received ${event.seq}.`);
    }
  }

  const last = events[events.length - 1];
  if (last?.type !== "stream-end") throw new Error("Last stream event must be stream-end.");
  const ends = events.filter((event) => event.type === "stream-end");
  if (ends.length !== 1) throw new Error("Exactly one stream-end event is required.");

  const terminals = events.filter(
    (event) => event.type === "message-finish" || event.type === "stream-error",
  );
  if (terminals.length !== 1) {
    throw new Error("Exactly one of message-finish or stream-error must precede stream-end.");
  }
  const terminalIndex = events.indexOf(terminals[0] as StreamEvent);
  if (terminalIndex !== events.length - 2) {
    throw new Error("message-finish/stream-error must be the second-to-last event.");
  }
}

export interface ContractCheck {
  name: string;
  run(): Promise<void>;
}

export interface ContractOptions {
  /** Injected transport; the checks never touch the network. */
  fetch: typeof fetch;
  signal?: AbortSignal;
}

/**
 * Shape-level conformance checks for any adapter. They verify the normalized
 * contract, not provider correctness — that is what live tests are for.
 */
export function providerContractChecks(
  adapter: ProviderAdapter,
  modelId: string,
  options: ContractOptions,
): ContractCheck[] {
  const model = adapter.model(modelId);
  const baseRequest: ModelRequest = {
    model: modelId,
    messages: [
      {
        id: "msg_test",
        conversationId: "",
        seq: 1,
        role: "user",
        parts: [{ type: "text", text: "ping" }],
        status: "complete",
        createdAt: new Date(0).toISOString(),
      },
    ],
  };

  return [
    {
      name: "adapter exposes providerId, modelId and capabilities",
      async run() {
        if (model.providerId !== adapter.providerId) throw new Error("providerId mismatch.");
        if (model.modelId !== modelId) throw new Error("modelId mismatch.");
        if (typeof model.capabilities !== "object") throw new Error("capabilities missing.");
      },
    },
    {
      name: "generate returns normalized content, finishReason and usage provenance",
      async run() {
        const response = await model.generate(baseRequest, { fetch: options.fetch });
        if (!Array.isArray(response.content)) throw new Error("content must be an array.");
        if (typeof response.finishReason !== "string") throw new Error("finishReason missing.");
        if (!["provider", "derived", "unavailable"].includes(response.usage.source)) {
          throw new Error("usage.source must be provider, derived or unavailable.");
        }
      },
    },
    {
      name: "stream yields a finish part",
      async run() {
        const stream = await model.stream(baseRequest, { fetch: options.fetch });
        let sawFinish = false;
        for await (const part of stream.parts) {
          if (part.type === "finish") sawFinish = true;
        }
        if (!sawFinish) throw new Error("stream did not emit a finish part.");
      },
    },
    {
      name: "a pre-aborted signal surfaces as CANCELLED",
      async run() {
        const controller = new AbortController();
        controller.abort();
        try {
          await model.generate(baseRequest, { fetch: options.fetch, signal: controller.signal });
        } catch (error) {
          const normalized = toLyrionixError(error);
          if (normalized.code !== "CANCELLED") {
            throw new Error(`expected CANCELLED, received ${normalized.code}`);
          }
          return;
        }
        throw new Error("expected the aborted request to reject.");
      },
    },
  ];
}

/** Minimal provider payload fixtures for adapter tests. */
export const fixtures = {
  openai: {
    text: {
      id: "chatcmpl_test",
      object: "chat.completion",
      created: 1_700_000_000,
      model: "gpt-4.1",
      choices: [
        { index: 0, message: { role: "assistant", content: "Hello!" }, finish_reason: "stop" },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 },
    },
    toolCall: {
      id: "chatcmpl_test",
      model: "gpt-4.1",
      choices: [
        {
          index: 0,
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "call_1",
                type: "function",
                function: { name: "get_weather", arguments: '{"city":"Paris"}' },
              },
            ],
          },
          finish_reason: "tool_calls",
        },
      ],
      usage: { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28 },
    },
  },
  anthropic: {
    text: {
      id: "msg_test",
      type: "message",
      role: "assistant",
      model: "claude-sonnet-4-5",
      content: [{ type: "text", text: "Hello!" }],
      stop_reason: "end_turn",
      usage: { input_tokens: 10, output_tokens: 3 },
    },
    toolCall: {
      id: "msg_test",
      type: "message",
      role: "assistant",
      model: "claude-sonnet-4-5",
      content: [{ type: "tool_use", id: "toolu_1", name: "get_weather", input: { city: "Paris" } }],
      stop_reason: "tool_use",
      usage: { input_tokens: 20, output_tokens: 8 },
    },
  },
  google: {
    text: {
      candidates: [
        { content: { role: "model", parts: [{ text: "Hello!" }] }, finishReason: "STOP" },
      ],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 3, totalTokenCount: 13 },
    },
    toolCall: {
      candidates: [
        {
          content: {
            role: "model",
            parts: [{ functionCall: { name: "get_weather", args: { city: "Paris" } } }],
          },
          finishReason: "STOP",
        },
      ],
      usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 8, totalTokenCount: 28 },
    },
  },
} as const;
