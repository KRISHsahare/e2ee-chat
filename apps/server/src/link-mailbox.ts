/**
 * Where a first device and a new one leave their messages while they are being linked. Everything in
 * it is encrypted with a code that the server never sees. Held in memory only, so a restart ends it.
 */
import { LIMITS } from './config.ts';

type Bytes = Uint8Array<ArrayBuffer>;
/** In their order. The first and the third are from the first device. */
export const LINK_PARTS = ['offer', 'request', 'answer', 'done'] as const;
export type LinkPart = (typeof LINK_PARTS)[number];

interface Box {
  userId: number;
  expiresAt: number;
  messages: Partial<Record<LinkPart, Bytes>>;
}

export class LinkMailbox {
  readonly #lifetimeMs: number;
  readonly #maxBoxes: number;
  readonly #boxes = new Map<string, Box>();

  constructor(lifetimeMs: number, maxBoxes: number = LIMITS.linksAtOnce) {
    this.#lifetimeMs = lifetimeMs;
    this.#maxBoxes = maxBoxes;
  }

  /** Starts linking for a user, which ends what they had started before. Returns when it ends. */
  create(
    userId: number,
    id: string,
    offer: Bytes,
    now = Date.now(),
  ): number | 'link_used' | 'server_full' {
    for (const [key, box] of this.#boxes) if (box.expiresAt <= now) this.#boxes.delete(key);
    if (this.#boxes.has(id)) return 'link_used';
    this.endOf(userId);
    if (this.#boxes.size >= this.#maxBoxes) return 'server_full';
    const expiresAt = now + this.#lifetimeMs;
    this.#boxes.set(id, { userId, expiresAt, messages: { offer } });
    return expiresAt;
  }

  find(id: string, now = Date.now()): Readonly<Box> | undefined {
    const box = this.#boxes.get(id);
    return box && box.expiresAt > now ? box : undefined;
  }

  /** Each message only once and in order. The same one again is a repeated request. */
  put(
    id: string,
    part: LinkPart,
    message: Bytes,
    now = Date.now(),
  ): 'saved' | 'unknown_link' | 'link_used' | 'link_order' {
    const box = this.#boxes.get(id);
    if (!box || box.expiresAt <= now) return 'unknown_link';
    const existing = box.messages[part];
    if (existing) return Buffer.compare(existing, message) === 0 ? 'saved' : 'link_used';
    const before = LINK_PARTS[LINK_PARTS.indexOf(part) - 1];
    if (before && !box.messages[before]) return 'link_order';
    box.messages[part] = message;
    // The user has agreed by now, so the new device gets the time to finish.
    if (part === 'answer') box.expiresAt = now + this.#lifetimeMs;
    return 'saved';
  }

  /** Returns whether there was one. */
  end(id: string): boolean {
    return this.#boxes.delete(id);
  }

  endOf(userId: number): void {
    for (const [id, box] of this.#boxes) if (box.userId === userId) this.#boxes.delete(id);
  }
}
