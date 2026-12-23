import type { PublicIdentity } from '@e2ee-chat/crypto';

/** The server refused a request. The codes are listed in docs/API.md. */
export class ApiError extends Error {
  override name = 'ApiError';
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(`The server refused the request: ${code}`);
    this.status = status;
    this.code = code;
  }
}

/** The text cannot be sent as it is. */
export class SendError extends Error {
  override name = 'SendError';
}

/** The connection closed before the server answered. */
export class ConnectionLostError extends Error {
  override name = 'ConnectionLostError';
}

/** The server refused a WebSocket message. The codes are listed in docs/API.md. */
export class RefusedError extends Error {
  override name = 'RefusedError';
  readonly code: string;

  constructor(code: string) {
    super(`The server refused a message: ${code}`);
    this.code = code;
  }
}

/**
 * A user's identity keys are not the ones we saw before. The server may be trying to read the
 * conversation, so nothing is sent or shown.
 */
export class IdentityChangedError extends Error {
  override name = 'IdentityChangedError';
  readonly newIdentity: PublicIdentity;

  constructor(username: string, newIdentity: PublicIdentity) {
    super(`The identity keys of ${username} have changed`);
    this.newIdentity = newIdentity;
  }
}

/** Another tab has opened this account, so this one must not change its data any more. */
export class TakenOverError extends Error {
  override name = 'TakenOverError';
}

/** A message needs a session or prekey that this device does not have. */
export class UnknownSessionError extends Error {
  override name = 'UnknownSessionError';
}
