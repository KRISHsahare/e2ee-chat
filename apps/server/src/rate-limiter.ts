export interface RateLimit {
  max: number;
  windowMs: number;
}

/** Counts attempts per key in fixed time windows. Held in memory, so a restart resets it. */
export class RateLimiter {
  readonly #limit: RateLimit;
  /** All windows have the same length, so the first one in here is always the first to end. */
  readonly #windows = new Map<string, { count: number; endsAt: number }>();

  constructor(limit: RateLimit) {
    this.#limit = limit;
  }

  /** Records an attempt and returns whether it is allowed. */
  allow(key: string, now = Date.now()): boolean {
    this.#forgetEnded(now);
    let window = this.#windows.get(key);
    if (!window || window.endsAt <= now) {
      window = { count: 0, endsAt: now + this.#limit.windowMs };
      this.#windows.delete(key);
      this.#windows.set(key, window);
    }
    window.count += 1;
    return window.count <= this.#limit.max;
  }

  /** Whether the next attempt would be refused. Records nothing. */
  isUsedUp(key: string, now = Date.now()): boolean {
    const window = this.#windows.get(key);
    return window !== undefined && window.endsAt > now && window.count >= this.#limit.max;
  }

  /** For tests and metrics. */
  get size(): number {
    return this.#windows.size;
  }

  #forgetEnded(now: number): void {
    for (const [key, window] of this.#windows) {
      if (window.endsAt > now) return;
      this.#windows.delete(key);
    }
  }
}
