// A connection that stays open only grows. The Core sends an object once and keeps a reference to it until the client
// says it's done with it or disconnects; this client never says so, and its own graph keeps everything too (Arthur's
// notes, protocol/object-lifetime). For a few questions and two quiet minutes that's nothing; a client that asks all day
// never gets the two quiet minutes. Measured 28 Dec 2026: 48 questions, 370 → 37,000 objects, 26 → 150 MB here.
//
// Disconnecting is the release those notes call verified. So once the graph is big, a new connection is opened beside the
// old one, and they change places between two questions: nobody waits for it, and both sides let go of the old one.
export const RENEW_AT = 20_000;             // objects; a new connection starts with a few hundred
export const RENEW_PAUSE_MS = 5 * 60_000;   // at most this often: a very long queue alone can be more than RENEW_AT

export interface Renewable { graph: { objects: { size: number } } }

export class Renewer<T extends Renewable> {
  private busy = false;
  private last = -Infinity;
  private stopped = 0;
  constructor(private io: {
    current: () => T | null;
    dial: () => Promise<T>;
    /** Runs `change` when no question is under way. */
    between: (change: () => void) => Promise<void>;
    use: (next: T, old: T) => void;
    drop: (c: T) => void;
    failed?: (e: Error) => void;
    now?: () => number;
  }) {}

  private now(): number { return this.io.now?.() ?? Date.now(); }

  due(): boolean {
    const c = this.io.current();
    return !!c && !this.busy && c.graph.objects.size >= RENEW_AT && this.now() - this.last >= RENEW_PAUSE_MS;
  }

  /** After a question: open the next connection when it's time. Never throws, and nothing waits for it. */
  async check(): Promise<void> {
    if (!this.due()) return;
    const old = this.io.current()!, round = this.stopped;
    this.busy = true; this.last = this.now();
    try {
      const next = await this.io.dial();
      let used = false;
      await this.io.between(() => {
        // Closed in the meantime (quiet, an error, a fresh graph, shutting down): then there's nothing left to replace.
        if (this.stopped !== round || this.io.current() !== old) return;
        used = true; this.io.use(next, old);
      });
      if (!used) this.io.drop(next);
    } catch (e) { this.io.failed?.(e as Error); }   // the old one still works; the next try is after the pause
    finally { this.busy = false; }
  }

  stop(): void { this.stopped++; }
}
