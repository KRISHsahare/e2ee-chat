import { createHmac } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import express, { type ErrorRequestHandler, type Express, type Request } from 'express';
import type { z } from 'zod';
import { addressKey } from './address-key.ts';
import { type Config, LIMITS } from './config.ts';
import { isBusy } from './database.ts';
import { isRecovery, readDeviceList } from './device-list.ts';
import type { FileStore, UploadProblem } from './file-store.ts';
import { LinkMailbox } from './link-mailbox.ts';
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
  type DeviceKeys,
  type DeviceListProblem,
  PrekeyRejectedError,
  type Session,
  type Store,
  type User,
} from './store.ts';
import { UserDirectory } from './user-directory.ts';
import {
  accountDeletionSchema,
  challengeRequestSchema,
  deviceListSchema,
  fileIdSchema,
  fileTokenSchema,
  linkIdSchema,
  linkMessageSchema,
  linkPartSchema,
  listNumberSchema,
  loginSchema,
  newLinkSchema,
  prekeyUploadSchema,
  pushSchema,
  recoverySchema,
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
  /** Null if there are no pushes. */
  pushKey: string | null;
}

/** The HTTP API, documented in docs/API.md. */
export function createHttpApi(options: HttpApiOptions): Express {
  const { store, config, log, webRoot, relay, directory, metrics, files, pushKey } = options;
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
    deviceList: new RateLimiter(config.rateLimits.deviceList),
    link: new RateLimiter(config.rateLimits.link),
    relay: new RateLimiter(config.rateLimits.relay),
    sessions: new RateLimiter(config.rateLimits.sessions),
    push: new RateLimiter(config.rateLimits.push),
    block: new RateLimiter(config.rateLimits.block),
    upload: new RateLimiter(config.rateLimits.upload),
    download: new RateLimiter(config.rateLimits.download),
  };
  const isLinkingOn = config.devicesPerUser > 1;
  const links = new LinkMailbox(config.linkLifetimeMs);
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
    store.endSession(session);
    relay.closeSession(userId, session.tokenHash);
  };

  const headers = new Headers(
    securityHeaders(undefined, { camera: isLinkingOn || config.relay !== null }),
  );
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

  // Whoever recovers an account has no login, only a file. What they get here is public anyway.
  app.get('/api/recovery/:username', limitByIp('login'), (req, res) => {
    const user = findUser(addressKey(req.ip), req.params['username'], directoryForStrangers);
    const list = store.deviceList(user.id);
    if (!list) throw new ApiError(404, 'unknown_list');
    res.json({ number: list.number, list: list.body, signature: toBase64(list.signature) });
  });

  app.post('/api/recovery', limitByIp('login'), json, async (req, res) => {
    const { registration, signature } = parse(recoverySchema, req.body);
    const { username, signingKey, identityKey } = registration;
    const user = findUser(addressKey(req.ip), username, directoryForStrangers);
    if (!(await isValidRegistration(registration))) throw new ApiError(400, 'invalid_keys');
    // The answer to an earlier attempt was lost.
    const isDone =
      Buffer.compare(user.signingKey, signingKey) === 0 &&
      Buffer.compare(user.identityKey, identityKey) === 0;
    if (!isDone) {
      const last = store.deviceList(user.id);
      const isRight = last && (await isRecovery(last.body, registration, signature));
      // Before the old devices lose everything, also their address.
      if (isRight) relay.warn(user.id);
      if (!isRight || !store.recoverUser(user.id, registration, last, signature)) {
        log('recovery_refused');
        throw new ApiError(403, 'recovery_refused');
      }
      relay.closeSession(user.id);
      links.endOf(user.id);
      log('account_recovered');
    }
    res.json({ username });
  });

  app.post('/api/login/challenge', limitByIp('login'), json, (req, res) => {
    const { username, deviceId } = parse(challengeRequestSchema, req.body);
    const user = findUser(addressKey(req.ip), username, directoryForStrangers);
    const device = store.findDevice(user.id, deviceId);
    if (!device) throw new ApiError(404, 'unknown_device');
    const { challenge, expiresAt } = store.createChallenge(device.id, config.challengeLifetimeMs);
    res.json({ challenge: toBase64(challenge), expiresAt });
  });

  app.post('/api/login', limitByIp('login'), json, async (req, res) => {
    const { username, deviceId, challenge, signature } = parse(loginSchema, req.body);
    const user = store.findUser(username);
    const device = user && store.findDevice(user.id, deviceId);
    // The challenge is used up before the signature is checked, so it only ever gets one try.
    if (
      !device ||
      !store.useChallenge(device.id, challenge) ||
      !(await verifySignature(device.signingKey, 'loginChallenge', signature, challenge))
    ) {
      log('login_failed');
      throw new ApiError(401, 'login_failed');
    }
    const { sessionLifetimeMs, sessionIdleMs } = config;
    const created = store.createSession(device.id, sessionLifetimeMs, sessionIdleMs);
    if (!created) throw new ApiError(401, 'login_failed');
    const { id, token } = created;
    // The login before in the same browser is of no more use, except to someone who stole it.
    const before = readSession(req, store, config);
    if (before?.userId === user.id) {
      store.deleteSession(before);
      relay.closeSession(user.id, before.tokenHash);
    }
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
        deviceId: store.devicesOf(user.id).find((one) => one.id === device.id)?.publicId,
        signedPrekeyId: store.signedPrekeyId(device.id),
        oneTimePrekeysRemaining: store.countPrekeys(device.id),
        pushKey,
        largeGroups: config.largeGroups,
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
      deviceId: session.deviceId,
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
    const { username, deviceId } = requireSession(req);
    const { challenge, signature } = parse(accountDeletionSchema, req.body);
    const user = store.findUser(username);
    if (
      !user ||
      !store.useChallenge(deviceId, challenge) ||
      // The key of the account, which only the first device has.
      !(await verifySignature(user.signingKey, 'accountDeletion', signature, challenge))
    ) {
      log('account_deletion_refused');
      throw new ApiError(403, 'not_confirmed');
    }
    const fileIds = store.deleteUser(user);
    relay.closeSession(user.id);
    links.endOf(user.id);
    log('account_deleted');
    await files?.deleteContents(fileIds);
    res.clearCookie(sessionCookieName(config), sessionCookieOptions(config)).status(204).end();
  });

  app.get('/api/devices', (req, res) => {
    const { userId, deviceId } = requireSession(req);
    limit('sessions', userId);
    res.json({
      number: store.deviceList(userId)?.number ?? 0,
      limit: config.devicesPerUser,
      devices: store.devicesOf(userId).map(({ id, publicId, ...device }) => ({
        id: publicId,
        ...device,
        isCurrent: id === deviceId,
        isConnected: relay.isDeviceConnected(userId, id),
      })),
    });
  });

  // Adds and removes devices. There is no other way to do either, because it needs the signature.
  app.put('/api/devices', json, async (req, res) => {
    const { userId, username, deviceId, isFirstDevice } = requireSession(req);
    limit('deviceList', userId);
    if (!isFirstDevice) throw new ApiError(403, 'not_first_device');
    const { list: body, signature } = parse(deviceListSchema, req.body);
    const user = store.findUser(username);
    const list = user && (await readDeviceList(body, signature, user));
    if (!list) {
      log('device_list_refused', { reason: 'invalid_list' });
      throw new ApiError(400, 'invalid_list');
    }
    const saved = store.saveDeviceList(userId, list, { body, signature }, config.devicesPerUser);
    if (typeof saved === 'string') {
      log('device_list_refused', { reason: saved });
      if (saved !== 'outdated_list') throw new ApiError(DEVICE_LIST_STATUS[saved], saved);
      const number = store.deviceList(userId)?.number ?? 0;
      res.status(DEVICE_LIST_STATUS[saved]).json({ error: saved, number });
      return;
    }
    if (saved.isNew) {
      relay.closeDevices(userId, saved.removed);
      relay.reportDevices(userId, list.number);
      if (saved.added > 0 || saved.removed.length > 0) relay.warn(userId, deviceId);
      log('device_list_saved', { added: saved.added, removed: saved.removed.length });
    }
    res.json({ number: list.number });
  });

  // The new device has no account yet, so the page has to know this before anyone logs in.
  app.get('/api/links', limitByIp('link'), (_req, res) => {
    res.json({ isOn: isLinkingOn });
  });

  app.post('/api/links', limitByIp('link'), json, (req, res) => {
    const { userId, isFirstDevice } = requireSession(req);
    if (!isLinkingOn) throw new ApiError(403, 'linking_off');
    if (!isFirstDevice) throw new ApiError(403, 'not_first_device');
    const { id, offer } = parse(newLinkSchema, req.body);
    const created = links.create(userId, id, offer);
    if (typeof created === 'string') {
      throw new ApiError(created === 'server_full' ? 503 : 409, created);
    }
    log('link_started');
    res.status(201).json({ expiresAt: created });
  });

  // Whoever knows the ID may read, because it comes from the code. So does what opens the message.
  app.get('/api/links/:id/:part', limitByIp('link'), (req, res) => {
    const link = links.find(parse(linkIdSchema, req.params.id));
    const part = parse(linkPartSchema, req.params.part);
    if (!link) throw new ApiError(404, 'unknown_link');
    const message = link.messages[part];
    res.json({ message: message ? toBase64(message) : null, expiresAt: link.expiresAt });
  });

  app.put('/api/links/:id/:part', limitByIp('link'), json, (req, res) => {
    const id = parse(linkIdSchema, req.params.id);
    const part = parse(linkPartSchema.exclude(['offer']), req.params.part);
    const { message } = parse(linkMessageSchema, req.body);
    if (part === 'answer' && requireSession(req).userId !== links.find(id)?.userId) {
      throw new ApiError(404, 'unknown_link');
    }
    const result = links.put(id, part, message);
    if (result !== 'saved') throw new ApiError(result === 'unknown_link' ? 404 : 409, result);
    res.status(204).end();
  });

  app.delete('/api/links/:id', limitByIp('link'), (req, res) => {
    if (links.end(parse(linkIdSchema, req.params.id))) log('link_ended');
    res.status(204).end();
  });

  app.put('/api/push', json, (req, res) => {
    const { userId, deviceId } = requireSession(req);
    limit('push', userId);
    if (pushKey === null) throw new ApiError(403, 'push_off');
    const { endpoint, kinds } = parse(pushSchema, req.body);
    store.savePushAddress(deviceId, endpoint, kinds);
    res.status(204).end();
  });

  app.delete('/api/push', (req, res) => {
    const { userId, deviceId } = requireSession(req);
    limit('push', userId);
    store.deletePush(deviceId);
    res.status(204).end();
  });

  app.get('/api/calls', (_req, res) => {
    res.json({ isOn: config.relay !== null });
  });

  app.post('/api/calls/relay', (req, res) => {
    const { userId } = requireSession(req);
    if (!config.relay) throw new ApiError(403, 'calls_off');
    limit('relay', userId);
    const { urls, secret } = config.relay;
    // The form that coturn expects with "use-auth-secret". It limits by what comes after the time, so
    // that stays the same for an account, but not for longer than a login lasts. It names nobody.
    const end = Math.floor((Date.now() + config.relayLoginMs) / 1000);
    const period = Math.floor(Date.now() / config.relayLoginMs);
    const name = createHmac('sha256', secret).update(`name ${String(period)} ${String(userId)}`);
    const username = `${String(end)}:${name.digest('hex').slice(0, 16)}`;
    const credential = createHmac('sha1', secret).update(username).digest('base64');
    log('relay_login');
    res.json({ urls, username, credential });
  });

  app.put('/api/signed-prekey', json, async (req, res) => {
    const session = requireSession(req);
    limit('prekeyUpload', session.userId);
    const prekey = parse(signedPrekeySchema, req.body);
    const device = store
      .deviceKeys(session.userId)
      .find((one) => one.deviceId === session.deviceId);
    if (!device || !(await isValidSignedPrekey(device.signingKey, prekey))) {
      throw new ApiError(400, 'invalid_keys');
    }
    if (!store.replaceSignedPrekey(session.deviceId, prekey))
      throw new ApiError(409, 'prekeys_rejected');
    res.status(204).end();
  });

  app.post('/api/prekeys', json, async (req, res) => {
    const session = requireSession(req);
    limit('prekeyUpload', session.userId);
    const { oneTimePrekeys } = parse(prekeyUploadSchema, req.body);
    if (!(await areValidPublicKeys(oneTimePrekeys.map((prekey) => prekey.publicKey)))) {
      throw new ApiError(400, 'invalid_keys');
    }
    store.addPrekeys(session.deviceId, oneTimePrekeys);
    res.status(201).json({ oneTimePrekeysRemaining: store.countPrekeys(session.deviceId) });
  });

  // Only exact names, so nobody can list all users.
  app.get('/api/users/:username', (req, res) => {
    const session = requireSession(req);
    limit('lookup', session.userId);
    const user = findUser(session.userId, req.params.username);
    res.json({ username: user.username });
  });

  /** Another user or the asking one, unless one of them blocked the other. */
  const findContact = (req: Request<{ username: string }>, limiter: 'lookup' | 'bundle') => {
    const session = requireSession(req);
    limit(limiter, session.userId);
    const user = findUser(session.userId, req.params.username);
    if (store.isBlockedBetween(session.userId, user.id)) throw new ApiError(403, 'blocked');
    return { session, user };
  };

  /**
   * Beyond this limit keys are still useful without a one-time prekey, but one user cannot use up
   * another's.
   */
  const mayTakePrekeys = (session: Session, { username }: User) =>
    limiters.oneTimePrekey.allow(`${String(session.userId)}/${username}`);
  const takePrekey = (userId: number, { deviceId, signedPrekey }: DeviceKeys) => {
    // Of no use without a signed prekey.
    if (!signedPrekey) return null;
    const prekey = store.takePrekey(deviceId);
    relay.reportPrekeys(userId, deviceId);
    return prekey && { keyId: prekey.keyId, publicKey: toBase64(prekey.publicKey) };
  };

  // The keys of the first device, which are the identity of the account. Uses up no prekey. Apps ask
  // for their own, to see what others are given.
  app.get('/api/users/:username/identity', (req, res) => {
    const { user } = findContact(req, 'lookup');
    const [first] = store.deviceKeys(user.id);
    if (!first) throw new ApiError(404, 'unknown_user');
    res.json({ username: user.username, ...encodeKeys(first) });
  });

  // POST, not GET, because every call uses up a one-time prekey. Only the first device, for apps that
  // know no others.
  app.post('/api/users/:username/bundle', (req, res) => {
    const { session, user } = findContact(req, 'bundle');
    const [first] = store.deviceKeys(user.id);
    if (!first) throw new ApiError(404, 'unknown_user');
    const oneTimePrekey = mayTakePrekeys(session, user) ? takePrekey(user.id, first) : null;
    res.json({ username: user.username, ...encodeKeys(first), oneTimePrekey });
  });

  // The same for all devices, except the one that asks.
  app.post('/api/users/:username/bundles', (req, res) => {
    const { session, user } = findContact(req, 'bundle');
    const mayTake = mayTakePrekeys(session, user);
    res.json({
      username: user.username,
      number: store.deviceList(user.id)?.number ?? 0,
      devices: store
        .deviceKeys(user.id)
        .filter(({ deviceId }) => deviceId !== session.deviceId)
        .map((device) => ({
          id: device.publicId,
          ...encodeKeys(device),
          oneTimePrekey: mayTake ? takePrekey(user.id, device) : null,
        })),
    });
  });

  // The server cannot vouch for a list. Apps check the signature.
  app.get('/api/users/:username/devices{/:number}', (req, res) => {
    const { user } = findContact(req, 'lookup');
    const { number } = req.params;
    const wanted = number === undefined ? undefined : parse(listNumberSchema, number);
    const list = store.deviceList(user.id, wanted);
    if (!list) throw new ApiError(404, 'unknown_list');
    res.json({ number: list.number, list: list.body, signature: toBase64(list.signature) });
  });

  // For contacts who see new keys. It says that the old account had announced this way.
  app.get('/api/users/:username/recovery', (req, res) => {
    const { user } = findContact(req, 'lookup');
    const recovery = store.recovery(user.id);
    if (!recovery) throw new ApiError(404, 'not_recovered');
    const { list, listSignature, signature } = recovery;
    res.json({
      list,
      listSignature: toBase64(listSignature),
      signature: toBase64(signature),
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
          req.url = req.url.replace(/\?|$/, '.br$&');
        }
      }
      next();
    });
    // Their names change with their content, so browsers never have to ask again.
    app.use('/assets', express.static(join(webRoot, 'assets'), { immutable: true, maxAge: '1y' }));
    // It would stay in the browsers, so it has to be asked for each time. The other one removes it.
    app.get('/sw.js', (_req, res) => {
      res.set('Cache-Control', 'no-cache');
      const file = config.offlinePages ? 'sw.js' : 'sw-off.js';
      res.sendFile(file, { root: webRoot, cacheControl: false });
    });
    app.use(express.static(webRoot));
  }

  app.use((_req, res) => {
    res.set('Cache-Control', 'no-store');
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

const DEVICE_LIST_STATUS: Record<DeviceListProblem, number> = {
  outdated_list: 409,
  device_removed: 409,
  too_many_devices: 409,
  server_full: 503,
};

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

function encodeKeys({ identityKey, identityKeySignature, signingKey, signedPrekey }: DeviceKeys) {
  return {
    identityKey: toBase64(identityKey),
    identityKeySignature: toBase64(identityKeySignature),
    signingKey: toBase64(signingKey),
    signedPrekey: signedPrekey && {
      keyId: signedPrekey.keyId,
      createdAt: signedPrekey.createdAt,
      publicKey: toBase64(signedPrekey.publicKey),
      signature: toBase64(signedPrekey.signature),
    },
  };
}
