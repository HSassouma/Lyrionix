export type LogLevel = "debug" | "info" | "warn" | "error";

export interface LogEntry {
  level: LogLevel;
  message: string;
  code?: string;
  provider?: string;
  model?: string;
  requestId?: string;
  stepIndex?: number;
  attempt?: number;
  durationMs?: number;
  attemptCount?: number;
  /** Present only when the logger opted into content logging (`logContent: true`). */
  data?: unknown;
}

export interface Logger {
  debug?(entry: LogEntry): void;
  info?(entry: LogEntry): void;
  warn?(entry: LogEntry): void;
  error?(entry: LogEntry): void;
  /** Opt-in: include message content and provider payloads in log entries. */
  logContent?: boolean;
}

export const noopLogger: Logger = {};

export function emitLog(logger: Logger | undefined, entry: LogEntry): void {
  if (!logger) return;
  const sink = logger[entry.level];
  if (!sink) return;
  try {
    sink.call(logger, entry);
  } catch {
    // A logging hook must never break a request.
  }
}

/** A logger that only counts, for diagnostics-free default wiring. */
export const silentLogger: Logger = {};
