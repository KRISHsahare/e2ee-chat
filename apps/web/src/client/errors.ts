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

/** Something cannot be sent as it is, or not to this chat. The message says why. */
export class SendError extends Error {
  override name = 'SendError';
}

/** A file could not be fetched or opened. */
export class FileError extends Error {
  override name = 'FileError';
  readonly reason: 'gone' | 'interrupted' | 'damaged';

  constructor(reason: 'gone' | 'interrupted' | 'damaged', options?: ErrorOptions) {
    super(`The file cannot be opened: ${reason}`, options);
    this.reason = reason;
  }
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

/** The other user's app knows no linked devices, so only the first one can write to them. */
export class OldAppError extends Error {
  override name = 'OldAppError';
}

/** The keys we know for a member of a group are not the ones that the group knows. */
export class MemberKeysError extends Error {
  override name = 'MemberKeysError';
}

/** The passphrase was not entered yet, so nothing can be read or written. */
export class LockedError extends Error {
  override name = 'LockedError';
}

/** A file was encrypted correctly, but what is in it is not a backup of this app. */
export class InvalidBackupError extends Error {
  override name = 'InvalidBackupError';
}

export class WrongPassphraseError extends Error {
  override name = 'WrongPassphraseError';
}

/**
 * The server offers a genuine prekey that is too old, or older than one we have seen. Someone may
 * have its private key by now, so nothing is sent until there is a newer one.
 */
export class OldPrekeyError extends Error {
  override name = 'OldPrekeyError';
}

/** Another tab has opened this account, so this one must not change its data any more. */
export class TakenOverError extends Error {
  override name = 'TakenOverError';
}

/** The first message of a session that has already ended came again. */
export class ReplayError extends Error {
  override name = 'ReplayError';
}

/** A message needs a session or prekey that this device does not have. */
export class UnknownSessionError extends Error {
  override name = 'UnknownSessionError';
}
