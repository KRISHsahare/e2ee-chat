/** A public key was malformed, had the wrong length, or was not a point on the P-256 curve. */
export class InvalidPublicKeyError extends Error {
  override name = 'InvalidPublicKeyError';
}

/** The bytes do not follow the encrypted message format, or use an unsupported version. */
export class InvalidMessageError extends Error {
  override name = 'InvalidMessageError';
}

/** The message has a newer format than this code knows. It is not damaged, so it should be kept. */
export class UnknownVersionError extends InvalidMessageError {
  override name = 'UnknownVersionError';
}

/**
 * Decryption failed. The cause is deliberately not given: a wrong key and a modified
 * message look the same, and callers must treat both as "do not trust this message".
 */
export class DecryptionError extends Error {
  override name = 'DecryptionError';
}

/** A signature on someone's key is wrong, so the key must not be used. */
export class InvalidSignatureError extends Error {
  override name = 'InvalidSignatureError';
}
