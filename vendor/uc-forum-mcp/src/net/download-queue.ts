import { setTimeout } from 'node:timers/promises';
import { DownloadCooldownError } from '../errors.js';

/** One transfer at a time; respect the forum's cooldown, including failed attempts. */
export class DownloadQueue {
  private pending: Promise<unknown> = Promise.resolve();
  private nextAt = 0;
  private stopped = new AbortController();
  constructor(
    private intervalMs = 21_000,
    private now = () => Date.now(),
    private sleep = (ms: number, signal: AbortSignal) => setTimeout(ms, undefined, { signal }),
  ) {}

  close() { this.stopped.abort(); }

  run<T>(transfer: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const cancelled = signal ? AbortSignal.any([this.stopped.signal, signal]) : this.stopped.signal;
    const run = this.pending.then(async () => {
      for (let attempt = 0; ; attempt++) {
        cancelled.throwIfAborted();
        const delay = this.nextAt - this.now();
        if (delay > 0) await this.sleep(delay, cancelled);
        cancelled.throwIfAborted();
        try {
          return await transfer();
        } catch (error) {
          if (!(error instanceof DownloadCooldownError)) throw error;
          this.nextAt = Math.max(this.nextAt, this.now() + error.retryAfterMs + 1000);
          // Bound automatic retries. Long account limits remain visible.
          if (attempt >= 2 || error.retryAfterMs > 120_000) throw error;
        } finally {
          this.nextAt = Math.max(this.nextAt, this.now() + this.intervalMs);
        }
      }
    });
    this.pending = run.catch(() => {});
    return run;
  }
}
