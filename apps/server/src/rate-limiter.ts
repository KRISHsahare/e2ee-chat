export interface RateLimit {
  max: number;
  windowMs: number;
}

const SWEEP_SIZE = 10_000;

/** Counts attempts per key in fixed time windows. Held in memory, so a restart resets it. */
export class RateLimiter {
  readonly #limit: RateLimit;
  readonly #windows = new Map<string, { count: number; endsAt: number }>();

  constructor(limit: RateLimit) {
    this.#limit = limit;
  }

  /** Records an attempt and returns whether it is allowed. */
  allow(key: string, now = Date.now()): boolean {
    if (this.#windows.size >= SWEEP_SIZE) this.#sweep(now);
    let window = this.#windows.get(key);
    if (!window || window.endsAt <= now) {
      window = { count: 0, endsAt: now + this.#limit.windowMs };
      this.#windows.set(key, window);
    }
    window.count += 1;
    return window.count <= this.#limit.max;
  }

  #sweep(now: number): void {
    for (const [key, window] of this.#windows) {
      if (window.endsAt <= now) this.#windows.delete(key);
    }
  }
}
