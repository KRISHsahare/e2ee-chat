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

/** The message could not be sent, or the server did not confirm it. */
export class SendError extends Error {
  override name = 'SendError';
}

/**
 * A user's identity keys are not the ones we saw before. The server may be trying to read the
 * conversation, so nothing is sent or shown.
 */
export class IdentityChangedError extends Error {
  override name = 'IdentityChangedError';
}

/** A message needs a session or prekey that this device does not have. */
export class UnknownSessionError extends Error {
  override name = 'UnknownSessionError';
}
