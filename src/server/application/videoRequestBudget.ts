/**
 * A rolling, per-process limit. The duration adapter and explicit refreshes
 * each have their own budget so one cannot starve the other. Six lookups a
 * minute leave headroom within a 10,000 unit daily YouTube quota on one server.
 */
const WINDOW_MS = 60_000;
const REQUESTS_PER_WINDOW = 6;

export class VideoRequestBudget {
  private readonly starts: number[] = [];

  /** Reserve a slot, or return the number of seconds until one is available. */
  take(now = Date.now()): number {
    while (this.starts.length && this.starts[0] <= now - WINDOW_MS) this.starts.shift();
    if (this.starts.length >= REQUESTS_PER_WINDOW) {
      return Math.ceil((this.starts[0] + WINDOW_MS - now) / 1000);
    }
    this.starts.push(now);
    return 0;
  }
}
