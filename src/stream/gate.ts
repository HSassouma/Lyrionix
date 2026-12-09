/**
 * Suspends a stream at a tool-call approval point until the application decides.
 * Not polling: the generator awaits a promise the caller resolves.
 */
export class ApprovalGate {
  readonly #pending = new Map<string, { resolve: (approved: boolean) => void }>();
  readonly #decisions = new Map<string, boolean>();
  #closed = false;

  decide(toolCallId: string, approved: boolean): boolean {
    const pending = this.#pending.get(toolCallId);
    if (pending) {
      this.#pending.delete(toolCallId);
      pending.resolve(approved);
      return true;
    }
    this.#decisions.set(toolCallId, approved);
    return false;
  }

  async wait(toolCallId: string, signal: AbortSignal): Promise<boolean> {
    const decided = this.#decisions.get(toolCallId);
    if (decided !== undefined) {
      this.#decisions.delete(toolCallId);
      return decided;
    }
    if (this.#closed || signal.aborted) return false;

    return new Promise<boolean>((resolve) => {
      const onAbort = (): void => {
        this.#pending.delete(toolCallId);
        resolve(false);
      };
      signal.addEventListener("abort", onAbort, { once: true });
      this.#pending.set(toolCallId, {
        resolve: (approved) => {
          signal.removeEventListener("abort", onAbort);
          resolve(approved);
        },
      });
    });
  }

  close(): void {
    this.#closed = true;
    for (const [, pending] of this.#pending) pending.resolve(false);
    this.#pending.clear();
  }
}
