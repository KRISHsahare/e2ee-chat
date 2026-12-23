export { type Encrypted, decrypt, encrypt } from './aes-gcm.ts';
export {
  type AttachmentKey,
  attachmentId,
  createAttachmentToken,
  openAttachment,
  sealAttachment,
  sealedSize,
} from './attachment.ts';
export { cleanRecoveryCode, openBackup, sealBackup } from './backup.ts';
export type { Bytes } from './bytes.ts';
export {
  DecryptionError,
  InvalidMessageError,
  InvalidPublicKeyError,
  InvalidSignatureError,
} from './errors.ts';
export { openGroupChange, signGroupChange } from './group-change.ts';
export {
  type Handshake,
  type HandshakeResult,
  type OwnIdentity,
  type PrekeyDetails,
  type PrekeyBundle,
  type PublicIdentity,
  type SignedIdentity,
  type SignedPrekey,
  acceptHandshake,
  createSignedIdentity,
  sessionIdFor,
  signPrekey,
  startHandshake,
} from './handshake.ts';
export { type KeyPurpose, deriveEncryptionKey, deriveSharedSecret } from './key-derivation.ts';
export {
  exportPublicKey,
  generateEcdhKeyPair,
  generateSigningKeyPair,
  importEcdhPublicKey,
  importSigningPublicKey,
} from './keys.ts';
export {
  type MessageContext,
  type MessageHeader,
  type OpenedMessage,
  type Participants,
  PROTOCOL_VERSION,
  type SealedMessage,
  type SessionReference,
  openMessage,
  readUnverifiedHeader,
  sealMessage,
} from './message.ts';
export {
  MAX_SKIPPED_KEYS,
  type RatchetKeyPair,
  type RatchetState,
  acceptRatchet,
  expireSkippedKeys,
  nextSendingKey,
  startRatchet,
} from './ratchet.ts';
export { safetyNumber } from './safety-number.ts';
export { type SignaturePurpose, sign, verify } from './signatures.ts';
export { type WrappedVaultKey, changePassphrase, createVault, openVault } from './vault.ts';
