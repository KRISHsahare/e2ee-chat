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
  /** Used one-time prekeys that are remembered, so that the same key cannot be uploaded again. */
  rememberedPrekeys: 1000,
  /** Undelivered messages from one sender to one recipient. */
  queuedPerPair: 500,
  /** Undelivered messages from one sender to everyone. */
  queuedPerSender: 5000,
  queuedBytesPerSender: 20 * 1024 * 1024,
  /** Longer makes no sense, because apps delete the keys for older messages. */
  messageDays: 30,
  /** Messages sent to a connection and not yet acknowledged. */
  unacknowledged: 50,
  /** Replies waiting for a client to read them. A full set of messages needs about 2.2 MB. */
  unreadBytes: 4 * 1024 * 1024,
  /** Largest encrypted file: 25 MiB of content, and what the encryption adds. */
  fileBytes: 25 * 1024 * 1024 + 1024,
  filesPerUser: 1000,
  fileBytesPerUser: 250 * 1024 * 1024,
  uploadsAtOnce: 3,
  connectionsPerDevice: 5,
  blockedUsers: 1000,
  /** Devices in one signed list. How many are accepted is a setting, see devicesPerUser. */
  devicesInList: 10,
  /** Text of a signed list. One with 10 devices has about 5.5 KB. */
  deviceListBytes: 8 * 1024,
  /** Older lists are deleted, because apps only need the ones since they last looked. */
  rememberedDeviceLists: 100,
  /** One message while a device is being linked. The largest has a full list of devices in it. */
  linkMessageBytes: 12 * 1024,
  /** Users who are linking a device at the same moment. */
  linksAtOnce: 500,
  /** Address of a browser at its push service. */
  pushAddressBytes: 2048,
  /** Until the device is connected again. */
  pushesPerAbsence: 5,
} as const;

const MINUTE = 60_000;

export interface Config {
  /** Web origins allowed to use the API and WebSocket, such as "https://chat.example". */
  allowedOrigins: string[];
  /**
   * Addresses or ranges of proxies in front of this server, such as "10.0.0.2" or "10.0.0.0/24".
   * Only they are believed when they say who a request is from. Anyone else could lie.
   */
  trustedProxies: string[];
  /** Messages that nobody has collected by then are deleted, and all files. */
  messageLifetimeMs: number;
  /** Above this size, new messages and accounts are refused. */
  maxDatabaseBytes: number;
  /** All files together. Above it, uploads are refused. */
  maxFilesBytes: number;
  /**
   * More than one turns on linked devices. That waits for a review by someone independent, see
   * docs/MULTIDEVICE_CRYPTO_DECISION.md. The decided number is 3.
   */
  devicesPerUser: number;
  /**
   * The TURN relay for calls, and the secret that it shares with this server. Null turns calls off.
   * They wait for a review by someone independent, see docs/CALLING_PROTOCOL_DECISION.md.
   */
  relay: { urls: string[]; secret: string } | null;
  /** How long a login for the relay works. */
  relayLoginMs: number;
  /**
   * Pages with a lower version are asked to reload, and get and send nothing. 0 also serves the ones
   * from before this rule. They cannot follow it, so a higher number cuts them off until someone
   * reloads them. Never above APP_VERSION of the web app. See docs/DEPLOYMENT.md.
   */
  oldestApp: number;
  /**
   * Whether browsers with an account keep the page, to open it without this server. If the program
   * for that has a fault, off removes it from them. See docs/DEPLOYMENT.md.
   */
  offlinePages: boolean;
  /**
   * Lets users ask for a push while the app is closed. "contact" is for the push services, who may
   * have a complaint. Null turns it off, because a push service learns when somebody gets something,
   * and this server a little more. See docs/PUSH_NOTIFICATION_SECURITY.md.
   */
  push: { contact: string } | null;
  /**
   * Whether apps offer new groups of up to 50 people. Off, because their rules for people who join
   * at the same moment are new. Existing ones go on when it is turned off again. See
   * docs/GROUP_MIGRATION_REPORT.md.
   */
  largeGroups: boolean;
  /** How long a code for linking a device works. */
  linkLifetimeMs: number;
  challengeLifetimeMs: number;
  sessionLifetimeMs: number;
  /** A login that nobody uses ends earlier. An open connection counts as use. */
  sessionIdleMs: number;
  rateLimits: {
    /** Per IP address. */
    register: RateLimit;
    login: RateLimit;
    /** Per logged-in user. */
    connect: RateLimit;
    lookup: RateLimit;
    bundle: RateLimit;
    /** Different names that do not exist. */
    unknownName: RateLimit;
    /** Per logged-in user and the user they ask about. Over it, bundles have no one-time prekey. */
    oneTimePrekey: RateLimit;
    prekeyUpload: RateLimit;
    /** New signed lists of devices. */
    deviceList: RateLimit;
    /** Per IP address. Both devices ask about once a second while one is being linked. */
    link: RateLimit;
    /** Logins for the relay. */
    relay: RateLimit;
    /** Looking at logins and own devices, and ending logins. */
    sessions: RateLimit;
    /** Asking for pushes, and ending them. */
    push: RateLimit;
    socketMessage: RateLimit;
    upload: RateLimit;
    /** Fetching and deleting files. */
    download: RateLimit;
    /** Blocking and unblocking. */
    block: RateLimit;
  };
}

export const DEFAULT_CONFIG: Config = {
  allowedOrigins: ['http://localhost:5173'],
  trustedProxies: [],
  messageLifetimeMs: LIMITS.messageDays * 24 * 60 * MINUTE,
  maxDatabaseBytes: 1024 * 1024 * 1024,
  maxFilesBytes: 4 * 1024 * 1024 * 1024,
  devicesPerUser: 1,
  relay: null,
  relayLoginMs: 6 * 60 * MINUTE,
  oldestApp: 0,
  offlinePages: true,
  push: null,
  largeGroups: false,
  linkLifetimeMs: 5 * MINUTE,
  challengeLifetimeMs: MINUTE,
  sessionLifetimeMs: 24 * 60 * MINUTE,
  sessionIdleMs: 2 * 60 * MINUTE,
  rateLimits: {
    register: { max: 20, windowMs: 60 * MINUTE },
    login: { max: 30, windowMs: MINUTE },
    connect: { max: 30, windowMs: MINUTE },
    lookup: { max: 60, windowMs: MINUTE },
    bundle: { max: 30, windowMs: MINUTE },
    unknownName: { max: 60, windowMs: 60 * MINUTE },
    oneTimePrekey: { max: 10, windowMs: 60 * MINUTE },
    prekeyUpload: { max: 10, windowMs: MINUTE },
    deviceList: { max: 20, windowMs: 60 * MINUTE },
    link: { max: 300, windowMs: MINUTE },
    relay: { max: 60, windowMs: 60 * MINUTE },
    sessions: { max: 60, windowMs: MINUTE },
    push: { max: 30, windowMs: MINUTE },
    // A message to a group of 20 is 19 of these.
    socketMessage: { max: 600, windowMs: MINUTE },
    upload: { max: 100, windowMs: 60 * MINUTE },
    download: { max: 120, windowMs: MINUTE },
    block: { max: 60, windowMs: MINUTE },
  },
};

/**
 * Used with large groups. What may wait is limited apart from this, by LIMITS.queuedPerSender and
 * queuedBytesPerSender.
 */
export const LARGE_GROUP_RATE_LIMITS: Config['rateLimits'] = {
  ...DEFAULT_CONFIG.rateLimits,
  // One for each device that we never wrote to. oneTimePrekey still protects each of them.
  bundle: { max: 150, windowMs: MINUTE },
  // A message to 50 people with 3 devices each is 149 of these.
  socketMessage: { max: 2000, windowMs: MINUTE },
};
