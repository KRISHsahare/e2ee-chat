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
  type DeviceList,
  type ListOwner,
  type ListedDevice,
  type SignedDeviceList,
  checkDevice,
  accountInList,
  deviceIdOf,
  deviceListHash,
  openDeviceList,
  proveDevice,
  signDeviceList,
} from './device-list.ts';
export {
  DecryptionError,
  InvalidMessageError,
  InvalidPublicKeyError,
  InvalidSignatureError,
  UnknownVersionError,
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
  type Link,
  type LinkMessage,
  comparisonNumber,
  createLinkCode,
  openLink,
  openLinkMessage,
  sealLinkMessage,
} from './linking.ts';
export {
  type MessageContext,
  type MessageHeader,
  type MessageVersion,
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
export {
  type RecoveryClaim,
  checkRecovery,
  createRecovery,
  openRecovery,
  signRecovery,
} from './recovery.ts';
export { safetyNumber } from './safety-number.ts';
export { type SignaturePurpose, sign, verify } from './signatures.ts';
export { type WrappedVaultKey, changePassphrase, createVault, openVault } from './vault.ts';
