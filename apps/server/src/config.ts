import type { RateLimit } from './rate-limiter.ts';

export const LIMITS = {
  /** Largest JSON request body. A full batch of prekeys is about 13 KB. */
  httpBodyBytes: 32 * 1024,
  /** Largest encrypted message, after base64 decoding. */
  payloadBytes: 32 * 1024,
  /** Largest WebSocket frame: a full payload in base64, plus the JSON around it. */
  frameBytes: 48 * 1024,
  prekeysPerUpload: 100,
  /** One-time prekeys a user can have waiting to be issued. */
  availablePrekeys: 200,
  /** Undelivered messages from one sender to one recipient. */
  queuedPerSender: 500,
  /** Messages sent to a connection and not yet acknowledged. */
  unacknowledged: 50,
  /** Replies waiting for a client to read them. A full set of messages needs about 2.2 MB. */
  unreadBytes: 4 * 1024 * 1024,
  connectionsPerUser: 5,
  blockedUsers: 1000,
} as const;

const MINUTE = 60_000;

export interface Config {
  /** Web origins allowed to use the API and WebSocket, such as "https://chat.example". */
  allowedOrigins: string[];
  challengeLifetimeMs: number;
  sessionLifetimeMs: number;
  /** A login that nobody uses ends earlier. An open connection counts as use. */
  sessionIdleMs: number;
  rateLimits: {
    /** Per IP address. */
    register: RateLimit;
    login: RateLimit;
    connect: RateLimit;
    /** Per logged-in user. */
    lookup: RateLimit;
    bundle: RateLimit;
    /** Per logged-in user and the user they ask about. Over it, bundles have no one-time prekey. */
    oneTimePrekey: RateLimit;
    prekeyUpload: RateLimit;
    /** Looking at logins, and ending them. */
    sessions: RateLimit;
    socketMessage: RateLimit;
    /** Blocking and unblocking. */
    block: RateLimit;
  };
}

export const DEFAULT_CONFIG: Config = {
  allowedOrigins: ['http://localhost:5173'],
  challengeLifetimeMs: MINUTE,
  sessionLifetimeMs: 24 * 60 * MINUTE,
  sessionIdleMs: 2 * 60 * MINUTE,
  rateLimits: {
    register: { max: 20, windowMs: 60 * MINUTE },
    login: { max: 30, windowMs: MINUTE },
    connect: { max: 30, windowMs: MINUTE },
    lookup: { max: 60, windowMs: MINUTE },
    bundle: { max: 30, windowMs: MINUTE },
    oneTimePrekey: { max: 10, windowMs: 60 * MINUTE },
    prekeyUpload: { max: 10, windowMs: MINUTE },
    sessions: { max: 60, windowMs: MINUTE },
    // A message to a group of 20 is 19 of these.
    socketMessage: { max: 600, windowMs: MINUTE },
    block: { max: 60, windowMs: MINUTE },
  },
};
