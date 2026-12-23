import { existsSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import express, { type ErrorRequestHandler, type Express, type Request } from 'express';
import type { z } from 'zod';
import { addressKey } from './address-key.ts';
import { type Config, LIMITS } from './config.ts';
import { isBusy } from './database.ts';
import type { FileStore, UploadProblem } from './file-store.ts';
import { type Log, errorFields } from './log.ts';
import type { Metrics } from './metrics.ts';
import {
  areValidPublicKeys,
  isValidRegistration,
  isValidSignedPrekey,
  verifySignature,
} from './public-keys.ts';
import { RateLimiter } from './rate-limiter.ts';
import type { Relay } from './relay.ts';
import { securityHeaders } from './security-headers.ts';
import { readSession, sessionCookieName, sessionCookieOptions } from './session-cookie.ts';
import {
  PrekeyRejectedError,
  type PublicKeys,
  type Session,
  type Store,
  type User,
} from './store.ts';
import { UserDirectory } from './user-directory.ts';
import {
  accountDeletionSchema,
  challengeRequestSchema,
  fileIdSchema,
  fileTokenSchema,
  loginSchema,
  prekeyUploadSchema,
  registrationSchema,
  sessionIdSchema,
  signedPrekeySchema,
  usernameSchema,
} from './validation.ts';

/** An error whose code is safe to show to the client. */
class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export interface HttpApiOptions {
  store: Store;
  config: Config;
  log: Log;
  /** Folder with the built web page, if this server should host it. */
  webRoot: string | undefined;
  /** The open connections, which have to hear about logins and used prekeys. */
  relay: Relay;
  directory: UserDirectory;
  metrics: Metrics;
  /** Left out if this server stores no files. */
  files: FileStore | undefined;
}

/** The HTTP API, documented in docs/API.md. */
export function createHttpApi(options: HttpApiOptions): Express {
  const { store, config, log, webRoot, relay, directory, metrics, files } = options;
  const app = express();
  app.disable('x-powered-by');
  // Express then takes req.ip from X-Forwarded-For, but only as far as these addresses wrote it.
  app.set('trust proxy', config.trustedProxies);

  const limiters = {
    register: new RateLimiter(config.rateLimits.register),
    login: new RateLimiter(config.rateLimits.login),
    lookup: new RateLimiter(config.rateLimits.lookup),
    bundle: new RateLimiter(config.rateLimits.bundle),
    oneTimePrekey: new RateLimiter(config.rateLimits.oneTimePrekey),
    prekeyUpload: new RateLimiter(config.rateLimits.prekeyUpload),
    sessions: new RateLimiter(config.rateLimits.sessions),
    block: new RateLimiter(config.rateLimits.block),
    upload: new RateLimiter(config.rateLimits.upload),
    download: new RateLimiter(config.rateLimits.download),
  };
  /** For those who are not logged in, and are only known by their address. */
  const directoryForStrangers = new UserDirectory(store, config.rateLimits.unknownName);
  const limit = (name: keyof typeof limiters, key: string | number) => {
    if (!limiters[name].allow(String(key))) throw new ApiError(429, 'rate_limited');
  };
  const limitByIp =
    (name: keyof typeof limiters) => (req: Request, _res: unknown, next: () => void) => {
      limit(name, addressKey(req.ip));
      next();
    };
  const findUser = (askerId: number | string, username: unknown, names = directory): User => {
    const user = names.find(askerId, parse(usernameSchema, username));
    if (typeof user !== 'string') return user;
    throw new ApiError(user === 'unknown_user' ? 404 : 429, user);
  };
  const requireSession = (req: Request): Session => {
    const session = readSession(req, store, config);
    if (!session) throw new ApiError(401, 'not_logged_in');
    return session;
  };

  const endSession = (userId: number, session: Pick<Session, 'tokenHash'>) => {
    store.deleteSession(session);
    relay.closeSession(userId, session.tokenHash);
  };

  const headers = new Headers(securityHeaders());
  app.use((req, res, next) => {
    const start = performance.now();
    res.on('finish', () => {
      metrics.countResponse(res.statusCode);
      // How long a file takes says more about the network of the user than about this server.
      if (!req.originalUrl.startsWith('/api/files')) metrics.countTime('http_request', start);
    });
    res.setHeaders(headers);
    next();
  });

  app.get('/health', (_req, res) => {
    try {
      store.checkHealth();
      res.json({ status: 'ok' });
    } catch {
      log('health_check_failed');
      res.status(503).json({ status: 'error' });
    }
  });

  app.use('/api', (req, res, next) => {
    // Browsers send Origin with every POST. Requests without it come from other programs.
    const { origin } = req.headers;
    if (origin !== undefined && !config.allowedOrigins.includes(origin)) {
      throw new ApiError(403, 'origin_not_allowed');
    }
    res.set('Cache-Control', 'no-store');
    next();
  });

  // Rate limits run before the body is read, so blocked requests cost as little as possible.
  const json = express.json({ limit: LIMITS.httpBodyBytes });

  app.post('/api/register', limitByIp('register'), json, async (req, res) => {
    const registration = parse(registrationSchema, req.body);
    if (store.isFull) throw new ApiError(503, 'server_full');
    if (!(await isValidRegistration(registration))) throw new ApiError(400, 'invalid_keys');
    if (!store.createUser(registration)) throw new ApiError(409, 'username_taken');
    log('user_registered');
    res.status(201).json({ username: registration.username });
  });

  app.post('/api/login/challenge', limitByIp('login'), json, (req, res) => {
    const { username } = parse(challengeRequestSchema, req.body);
    const user = findUser(addressKey(req.ip), username, directoryForStrangers);
    const { challenge, expiresAt } = store.createChallenge(user.id, config.challengeLifetimeMs);
    res.json({ challenge: toBase64(challenge), expiresAt });
  });

  app.post('/api/login', limitByIp('login'), json, async (req, res) => {
    const { username, challenge, signature } = parse(loginSchema, req.body);
    const user = store.findUser(username);
    // The challenge is used up before the signature is checked, so it only ever gets one try.
    if (
      !user ||
      !store.useChallenge(user.id, challenge) ||
      !(await verifySignature(user.signingKey, 'loginChallenge', signature, challenge))
    ) {
      log('login_failed');
      throw new ApiError(401, 'login_failed');
    }
    // The login before in the same browser is of no more use, except to someone who stole it.
    const before = readSession(req, store, config);
    if (before?.userId === user.id) endSession(user.id, before);
    const { sessionLifetimeMs, sessionIdleMs } = config;
    const { id, token } = store.createSession(user.id, sessionLifetimeMs, sessionIdleMs);
    relay.reportLogin(user.id, id);
    log('login_succeeded');
    res
      .cookie(sessionCookieName(config), token, {
        ...sessionCookieOptions(config),
        maxAge: sessionLifetimeMs,
      })
      .json({
        username,
        sessionId: id,
        signedPrekeyId: store.signedPrekeyId(user.id),
        oneTimePrekeysRemaining: store.countPrekeys(user.id),
      });
  });

  app.post('/api/logout', (req, res) => {
    const session = requireSession(req);
    endSession(session.userId, session);
    res.clearCookie(sessionCookieName(config), sessionCookieOptions(config)).status(204).end();
  });

  // No IP address and no browser name, because the server does not store them.
  app.get('/api/sessions', (req, res) => {
    const { userId, id: current } = requireSession(req);
    limit('sessions', userId);
    const sessions = store.sessionsOf(userId, config.sessionIdleMs).map((session) => ({
      id: session.id,
      createdAt: session.createdAt,
      lastUsedAt: session.lastUsedAt,
      isCurrent: session.id === current,
      isConnected: relay.isConnected(userId, session),
    }));
    res.json({ sessions });
  });

  /** Ends every login except the one that asks. */
  app.delete('/api/sessions', (req, res) => {
    const { userId, id: current } = requireSession(req);
    limit('sessions', userId);
    for (const session of store.sessionsOf(userId, config.sessionIdleMs)) {
      if (session.id !== current) endSession(userId, session);
    }
    log('other_sessions_ended');
    res.status(204).end();
  });

  app.delete('/api/sessions/:id', (req, res) => {
    const { userId } = requireSession(req);
    limit('sessions', userId);
    const id = parse(sessionIdSchema, req.params.id);
    // Only among the user's own, so another user's looks the same as one that does not exist.
    const session = store.sessionsOf(userId, config.sessionIdleMs).find((one) => one.id === id);
    if (!session) throw new ApiError(404, 'unknown_session');
    endSession(userId, session);
    log('session_ended');
    res.status(204).end();
  });

  // The cookie alone is not enough, because it may be stolen. The keys have to agree too.
  app.delete('/api/account', limitByIp('login'), json, async (req, res) => {
    const { username } = requireSession(req);
    const { challenge, signature } = parse(accountDeletionSchema, req.body);
    const user = store.findUser(username);
    if (
      !user ||
      !store.useChallenge(user.id, challenge) ||
      !(await verifySignature(user.signingKey, 'accountDeletion', signature, challenge))
    ) {
      log('account_deletion_refused');
      throw new ApiError(403, 'not_confirmed');
    }
    const fileIds = store.deleteUser(user);
    relay.closeSession(user.id);
    log('account_deleted');
    await files?.deleteContents(fileIds);
    res.clearCookie(sessionCookieName(config), sessionCookieOptions(config)).status(204).end();
  });

  app.put('/api/signed-prekey', json, async (req, res) => {
    const session = requireSession(req);
    limit('prekeyUpload', session.userId);
    const prekey = parse(signedPrekeySchema, req.body);
    const user = store.findUser(session.username);
    if (!user || !(await isValidSignedPrekey(user.signingKey, prekey))) {
      throw new ApiError(400, 'invalid_keys');
    }
    if (!store.replaceSignedPrekey(user.id, prekey)) throw new ApiError(409, 'prekeys_rejected');
    res.status(204).end();
  });

  app.post('/api/prekeys', json, async (req, res) => {
    const session = requireSession(req);
    limit('prekeyUpload', session.userId);
    const { oneTimePrekeys } = parse(prekeyUploadSchema, req.body);
    if (!(await areValidPublicKeys(oneTimePrekeys.map((prekey) => prekey.publicKey)))) {
      throw new ApiError(400, 'invalid_keys');
    }
    store.addPrekeys(session.userId, oneTimePrekeys);
    res.status(201).json({ oneTimePrekeysRemaining: store.countPrekeys(session.userId) });
  });

  // Only exact names, so nobody can list all users.
  app.get('/api/users/:username', (req, res) => {
    const session = requireSession(req);
    limit('lookup', session.userId);
    const user = findUser(session.userId, req.params.username);
    res.json({ username: user.username });
  });

  // Uses up no prekey. Apps ask for their own keys, to see what others are given.
  app.get('/api/users/:username/identity', (req, res) => {
    const session = requireSession(req);
    limit('lookup', session.userId);
    const keys = store.publicKeys(findUser(session.userId, req.params.username).username);
    if (!keys) throw new ApiError(404, 'unknown_user');
    if (store.isBlockedBetween(session.userId, keys.userId)) throw new ApiError(403, 'blocked');
    res.json(encodeKeys(keys));
  });

  // POST, not GET, because every call uses up a one-time prekey.
  app.post('/api/users/:username/bundle', (req, res) => {
    const session = requireSession(req);
    limit('bundle', session.userId);
    const owner = findUser(session.userId, req.params.username);
    const { username } = owner;
    if (store.isBlockedBetween(session.userId, owner.id)) throw new ApiError(403, 'blocked');
    // Beyond this limit a bundle is still useful, but one user cannot use up another's prekeys.
    const withOneTimePrekey = limiters.oneTimePrekey.allow(`${String(session.userId)}/${username}`);
    const bundle = store.takeKeyBundle(username, withOneTimePrekey);
    if (!bundle) throw new ApiError(404, 'unknown_user');
    const { oneTimePrekey } = bundle;
    if (withOneTimePrekey) relay.reportPrekeys(bundle.userId);
    res.json({
      ...encodeKeys(bundle),
      oneTimePrekey: oneTimePrekey && {
        keyId: oneTimePrekey.keyId,
        publicKey: toBase64(oneTimePrekey.publicKey),
      },
    });
  });

  const requireOtherUser = (req: Request<{ username: string }>) => {
    const { userId } = requireSession(req);
    limit('block', userId);
    const user = findUser(userId, req.params.username);
    if (user.id === userId) throw new ApiError(400, 'invalid_request');
    return { userId, otherId: user.id };
  };

  app.put('/api/blocks/:username', (req, res) => {
    const { userId, otherId } = requireOtherUser(req);
    if (!store.block(userId, otherId)) throw new ApiError(409, 'too_many_blocks');
    res.status(204).end();
  });

  app.delete('/api/blocks/:username', (req, res) => {
    const { userId, otherId } = requireOtherUser(req);
    store.unblock(userId, otherId);
    res.status(204).end();
  });

  if (files) {
    // The sender's app chooses the ID, so that repeating a request never stores a file twice.
    app.put('/api/files/:id', async (req, res) => {
      const { userId } = requireSession(req);
      limit('upload', userId);
      const id = parse(fileIdSchema, req.params.id);
      // The size has to be known before anything is written. Node.js accepts no more than that.
      const length = req.headers['content-length'];
      const size = Number(length);
      if (length === undefined) throw new ApiError(411, 'length_required');
      if (size > LIMITS.fileBytes) throw new ApiError(413, 'too_large');
      if (size === 0) throw new ApiError(400, 'invalid_request');
      const saved = await files.save(id, userId, size, req);
      if (typeof saved === 'string') throw new ApiError(UPLOAD_STATUS[saved], saved);
      log('file_stored', { bytes: size });
      res.json(saved);
    });

    app.get('/api/files/:id', async (req, res) => {
      const { userId } = requireSession(req);
      limit('download', userId);
      const id = parse(fileIdSchema, req.params.id);
      // In a header, because addresses end up in the logs of proxies.
      const token = parse(fileTokenSchema, req.headers['x-file-token']);
      const size = files.find(id, Buffer.from(token));
      // A wrong token looks the same as a file that does not exist.
      if (size === undefined) throw new ApiError(404, 'unknown_file');
      res.set({
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(size),
        'Content-Disposition': 'attachment',
        'Cross-Origin-Resource-Policy': 'same-origin',
      });
      try {
        await files.send(id, res);
      } catch {
        // The app went away, or the disk failed. The app notices that the end is missing.
        log('download_interrupted');
        res.destroy();
      }
    });

    app.delete('/api/files/:id', async (req, res) => {
      const { userId } = requireSession(req);
      limit('download', userId);
      const id = parse(fileIdSchema, req.params.id);
      if (!(await files.delete(id, userId))) throw new ApiError(404, 'unknown_file');
      res.status(204).end();
    });
  }

  if (webRoot) {
    const compressed = new Set(listCompressed(webRoot));
    app.use('/assets', (req, res, next) => {
      const file = `/assets${req.path}`;
      if (compressed.has(file)) {
        res.vary('Accept-Encoding');
        if (req.acceptsEncodings('br')) {
          res.set('Content-Encoding', 'br').type(extname(file));
          req.url += '.br';
        }
      }
      next();
    });
    // Their names change with their content, so browsers never have to ask again.
    app.use('/assets', express.static(join(webRoot, 'assets'), { immutable: true, maxAge: '1y' }));
    app.use(express.static(webRoot));
  }

  app.use((_req, res) => {
    res.status(404).json({ error: 'not_found' });
  });

  const handleError: ErrorRequestHandler = (error: unknown, _req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    const { status, code } = describeError(error);
    // Only the error's name is logged. Body parser errors carry the request body.
    if (status >= 500) log('request_failed', errorFields(error));
    res.status(status).json({ error: code });
  };
  app.use(handleError);

  return app;
}

/** The files that the build also stored in a compressed form, as "/assets/name.js". */
function listCompressed(webRoot: string): string[] {
  const folder = join(webRoot, 'assets');
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((name) => name.endsWith('.br'))
    .map((name) => `/assets/${name.slice(0, -3)}`);
}

const UPLOAD_STATUS: Record<UploadProblem, number> = {
  too_many_uploads: 429,
  quota_exceeded: 409,
  id_taken: 409,
  server_full: 503,
};

function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input);
  if (!result.success) throw new ApiError(400, 'invalid_request');
  return result.data;
}

function describeError(error: unknown): { status: number; code: string } {
  if (error instanceof ApiError) return error;
  if (error instanceof PrekeyRejectedError) return { status: 409, code: 'prekeys_rejected' };
  if (isBusy(error)) return { status: 503, code: 'busy' };
  // Errors from Express itself, such as malformed JSON or a body over the limit.
  if (error instanceof Error && 'status' in error && typeof error.status === 'number') {
    if (error.status === 413) return { status: 413, code: 'too_large' };
    if (error.status >= 400 && error.status < 500) return { status: 400, code: 'invalid_request' };
  }
  return { status: 500, code: 'internal_error' };
}

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

function encodeKeys({ username, signedPrekey, ...identity }: PublicKeys) {
  return {
    username,
    identityKey: toBase64(identity.identityKey),
    identityKeySignature: toBase64(identity.identityKeySignature),
    signingKey: toBase64(identity.signingKey),
    signedPrekey: {
      keyId: signedPrekey.keyId,
      createdAt: signedPrekey.createdAt,
      publicKey: toBase64(signedPrekey.publicKey),
      signature: toBase64(signedPrekey.signature),
    },
  };
}
