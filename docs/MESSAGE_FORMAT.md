# Encrypted message format

Version 1. Implemented in `packages/crypto/src/message.ts`.

A message is a single byte string: header, then IV, then ciphertext, then tag. Integers are
unsigned and big-endian.

| Part       | Field               | Size (bytes) | Notes                                      |
| ---------- | ------------------- | ------------ | ------------------------------------------ |
| Header     | Version             | 1            | `0x01`                                     |
| Header     | Message ID          | 16           | Random                                     |
| Header     | Sent at             | 8            | Milliseconds since 1970, by sender's clock |
| Header     | Sender ID length    | 1            | 1 to 255                                   |
| Header     | Sender ID           | Variable     | UTF-8                                      |
| Header     | Recipient ID length | 1            | 1 to 255                                   |
| Header     | Recipient ID        | Variable     | UTF-8                                      |
| IV         |                     | 12           | Random for every message                   |
| Ciphertext |                     | Variable     | Same length as the UTF-8 text              |
| Tag        |                     | 16           | AES-GCM authentication tag                 |

## Encryption

1. `secret = ECDH-P256(own private key, peer public key)`
2. `key = HKDF-SHA-256(secret, salt = empty, info = "e2ee-chat/v1/key/message-encryption", 32 bytes)`
3. `ciphertext and tag = AES-256-GCM(key, IV, text, AAD = all header bytes)`

The header is **readable but not changeable**: the server can see it, but changing any byte makes
decryption fail.

## What a receiver must do

- Reject unknown versions. Never guess.
- Check that the sender and recipient are the expected ones. Both people share one key, so the
  server could otherwise return your own message to you as if the other person had written it.
  `openMessage` does this.
- Remember message IDs and drop repeats. A replayed message is genuine, so decryption succeeds.
  **`openMessage` does not do this.**
- Treat "sent at" as a claim by the sender, not as a trusted time.

## Changing the format

Any change to the layout, algorithms or labels needs a new version number and new `v2` labels, so
that keys are never shared between versions.
