import express, { type ErrorRequestHandler, type Express, type Request } from 'express';
import type { z } from 'zod';
import { type Config, LIMITS } from './config.ts';
import type { Log } from './log.ts';
import { areValidPublicKeys, isValidRegistration, verifySignature } from './public-keys.ts';
import { RateLimiter } from './rate-limiter.ts';
import { securityHeaders } from './security-headers.ts';
import { readSession, sessionCookieName, sessionCookieOptions } from './session-cookie.ts';
import { PrekeyRejectedError, type Session, type Store } from './store.ts';
import {
  challengeRequestSchema,
  loginSchema,
  prekeyUploadSchema,
  registrationSchema,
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
  /** Called after logout, to close the session's open connections. */
  onLogout: (session: Session) => void;
  /** Called when someone asked for one of a user's one-time prekeys, even if none was left. */
  onPrekeyRequested: (userId: number) => void;
}

/** The HTTP API, documented in docs/API.md. */
export function createHttpApi({
  store,
  config,
  log,
  webRoot,
  onLogout,
  onPrekeyRequested,
}: HttpApiOptions): Express {
  const app = express();
  app.disable('x-powered-by');

  const limiters = {
    register: new RateLimiter(config.rateLimits.register),
    login: new RateLimiter(config.rateLimits.login),
    lookup: new RateLimiter(config.rateLimits.lookup),
    bundle: new RateLimiter(config.rateLimits.bundle),
    oneTimePrekey: new RateLimiter(config.rateLimits.oneTimePrekey),
    prekeyUpload: new RateLimiter(config.rateLimits.prekeyUpload),
  };
  const limit = (name: keyof typeof limiters, key: string | number) => {
    if (!limiters[name].allow(String(key))) throw new ApiError(429, 'rate_limited');
  };
  const limitByIp =
    (name: keyof typeof limiters) => (req: Request, _res: unknown, next: () => void) => {
      limit(name, req.ip ?? 'unknown');
      next();
    };
  const requireSession = (req: Request): Session => {
    const session = readSession(req, store, config);
    if (!session) throw new ApiError(401, 'not_logged_in');
    return session;
  };

  const headers = new Headers(securityHeaders());
  app.use((_req, res, next) => {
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
    if (!(await isValidRegistration(registration))) throw new ApiError(400, 'invalid_keys');
    if (!store.createUser(registration)) throw new ApiError(409, 'username_taken');
    log('user_registered');
    res.status(201).json({ username: registration.username });
  });

  app.post('/api/login/challenge', limitByIp('login'), json, (req, res) => {
    const { username } = parse(challengeRequestSchema, req.body);
    const user = store.findUser(username);
    if (!user) throw new ApiError(404, 'unknown_user');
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
    const token = store.createSession(user.id, config.sessionLifetimeMs);
    log('login_succeeded');
    res
      .cookie(sessionCookieName(config), token, {
        ...sessionCookieOptions(config),
        maxAge: config.sessionLifetimeMs,
      })
      .json({ username, oneTimePrekeysRemaining: store.countPrekeys(user.id) });
  });

  app.post('/api/logout', (req, res) => {
    const session = requireSession(req);
    store.deleteSession(session);
    onLogout(session);
    res.clearCookie(sessionCookieName(config), sessionCookieOptions(config)).status(204).end();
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
    const user = store.findUser(parse(usernameSchema, req.params.username));
    if (!user) throw new ApiError(404, 'unknown_user');
    res.json({ username: user.username });
  });

  // POST, not GET, because every call uses up a one-time prekey.
  app.post('/api/users/:username/bundle', (req, res) => {
    const session = requireSession(req);
    limit('bundle', session.userId);
    const username = parse(usernameSchema, req.params.username);
    // Beyond this limit a bundle is still useful, but one user cannot use up another's prekeys.
    const withOneTimePrekey = limiters.oneTimePrekey.allow(`${String(session.userId)}/${username}`);
    const bundle = store.takeKeyBundle(username, withOneTimePrekey);
    if (!bundle) throw new ApiError(404, 'unknown_user');
    const { signedPrekey, oneTimePrekey } = bundle;
    if (withOneTimePrekey) onPrekeyRequested(bundle.userId);
    res.json({
      username: bundle.username,
      identityKey: toBase64(bundle.identityKey),
      identityKeySignature: toBase64(bundle.identityKeySignature),
      signingKey: toBase64(bundle.signingKey),
      signedPrekey: {
        keyId: signedPrekey.keyId,
        publicKey: toBase64(signedPrekey.publicKey),
        signature: toBase64(signedPrekey.signature),
      },
      oneTimePrekey: oneTimePrekey && {
        keyId: oneTimePrekey.keyId,
        publicKey: toBase64(oneTimePrekey.publicKey),
      },
    });
  });

  if (webRoot) app.use(express.static(webRoot));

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
    if (status >= 500) log('request_failed', { error: error instanceof Error ? error.name : '?' });
    res.status(status).json({ error: code });
  };
  app.use(handleError);

  return app;
}

function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input);
  if (!result.success) throw new ApiError(400, 'invalid_request');
  return result.data;
}

function describeError(error: unknown): { status: number; code: string } {
  if (error instanceof ApiError) return error;
  if (error instanceof PrekeyRejectedError) return { status: 409, code: 'prekeys_rejected' };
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
