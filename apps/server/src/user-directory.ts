import { RateLimiter, type RateLimit } from './rate-limiter.ts';
import type { Store, User } from './store.ts';

/** Finds users by name for someone who is logged in, and stops those who try out many names. */
export class UserDirectory {
  readonly #store: Store;
  readonly #guesses: RateLimiter;
  readonly #seen: RateLimiter;

  constructor(store: Store, limit: RateLimit) {
    this.#store = store;
    this.#guesses = new RateLimiter(limit);
    this.#seen = new RateLimiter({ max: 1, windowMs: limit.windowMs });
  }

  /** Over the limit, names that exist are refused too. Otherwise the answer would tell them apart. */
  find(askerId: number, username: string): User | 'unknown_user' | 'rate_limited' {
    const asker = String(askerId);
    if (this.#guesses.isUsedUp(asker)) return 'rate_limited';
    const user = this.#store.findUser(username);
    if (user) return user;
    // Counted once for each name, because a group can have a member who deleted their account.
    if (this.#seen.allow(`${asker}/${username}`)) this.#guesses.allow(asker);
    return 'unknown_user';
  }
}
