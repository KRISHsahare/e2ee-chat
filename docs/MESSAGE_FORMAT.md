# Encrypted message format

Version 3. Implemented in `packages/crypto/src/message.ts`. [PROTOCOL.md](PROTOCOL.md) explains where
the key comes from.

A message is a single byte string: header, then IV, then ciphertext, then tag. Integers are unsigned
and big-endian.

| Part       | Field               | Size (bytes)   | Notes                                      |
| ---------- | ------------------- | -------------- | ------------------------------------------ |
| Header     | Version             | 1              | `0x03`                                     |
| Header     | Message ID          | 16             | Random                                     |
| Header     | Sent at             | 8              | Milliseconds since 1970, by sender's clock |
| Header     | Sender ID length    | 1              | 1 to 255                                   |
| Header     | Sender ID           | Variable       | UTF-8                                      |
| Header     | Recipient ID length | 1              | 1 to 255                                   |
| Header     | Recipient ID        | Variable       | UTF-8                                      |
| Header     | Session reference   | 17, 265 or 269 | See below                                  |
| Header     | Ratchet public key  | 65             | The sender's current one                   |
| Header     | Counter             | 4              | Position in the sending chain, from 0      |
| Header     | Previous count      | 4              | Length of the sender's previous chain      |
| IV         |                     | 12             | Random for every message                   |
| Ciphertext |                     | Variable       | Same length as the UTF-8 text              |
| Tag        |                     | 16             | AES-GCM authentication tag                 |

## Session reference

This tells the recipient which session to use. The ratchet fields then say which key. The first byte is the type.

**Type 1, handshake.** Used until the sender has received a message in this session.

| Field                                            | Size (bytes) |
| ------------------------------------------------ | ------------ |
| Type, `0x01`                                     | 1            |
| Sender's identity ECDH key                       | 65           |
| Sender's signing key                             | 65           |
| Signature of the identity ECDH key               | 64           |
| Ephemeral ECDH key                               | 65           |
| Signed prekey ID                                 | 4            |
| `1` if a one-time prekey was used, otherwise `0` | 1            |
| One-time prekey ID, only after a `1`             | 4            |

**Type 2, session.** `0x02`, then the 16-byte session ID. The session ID is the first 16 bytes of
`SHA-256("e2ee-chat/v2/session-id" || 0x00 || ephemeral key)`.

## Encryption

1. `key` = the next message key of the sending chain, used for this message only
2. `AAD = header || sender identity key || sender signing key || recipient identity key || recipient signing key`
3. `ciphertext and tag = AES-256-GCM(key, IV, text, AAD)`

The header is **readable but not changeable**: the server can see it, but changing any byte makes
decryption fail. The four keys in the AAD are not sent. If the two sides disagree about any of them,
decryption fails.

## Content

The encrypted text is JSON, in one of these forms. IDs of messages are 32 hex digits:

| Type         | Other fields                                      | Meaning                                                          |
| ------------ | ------------------------------------------------- | ---------------------------------------------------------------- |
| `text`       | `text`, `replyTo`?, `isForwarded`?                | A message to show, always as plain text                          |
| `receipt`    | `ids`                                             | The sender of this has saved these messages                      |
| `read`       | `ids`                                             | The sender of this has seen these messages                       |
| `edit`       | `id`, `text`, `version`                           | Replaces the text of an own message. The highest version counts  |
| `delete`     | `id`                                              | Removes the text of an own message                               |
| `reaction`   | `id`, `emoji`                                     | One emoji for each person and message. `null` takes it back      |
| `pin`        | `id`, `isPinned`                                  | Pins a message for everyone in the chat                          |
| `contact`    | `action`: `request` or `accept`                   | Asks to be a contact, or agrees                                  |
| `profile`    | `name`, `about`                                   | What someone calls themselves. At most 48 and 160 characters     |
| `group-log`  | `group`, `changes`: up to 100 `{body, signature}` | Signed changes to a group, see [PROTOCOL.md](PROTOCOL.md#groups) |
| `group-sync` | `group`                                           | Asks for all changes to a group                                  |

The first seven can also have `in: { group, head }`. Then they belong to that group and not to the private chat. `head` is the
hash of the newest group change that the sender knew. A `text` in a group also has an `id`, because every member gets an encrypted copy
with a different message ID. Everyone calls that message `author:id`.

A reply names a message but does not repeat its text. The app shows its own copy, so nobody can put words into someone else's mouth.
A forwarded message says that it was forwarded, and not who wrote it.

`decodeContent` checks every field. If `in` is there but not valid, the message is not shown as a private one.

Anything else is saved as a message that this version of the app cannot show, together with the new ratchet state. So a
newer app can add types without losing messages in an older one. The server cannot see the type, but it may guess it from the size
and timing.

## What a receiver must do

- Reject unknown versions and types. Never guess.
- Check that the sender and recipient are the expected ones. `openMessage` does this.
- Save the new ratchet state only together with the decrypted message. `openMessage` returns it only on
  success.
- Remember message IDs. A repeated message cannot be decrypted again, and should be ignored rather than
  reported. `ChatClient` does this.
- Treat "sent at" as a claim by the sender, not as a trusted time.

## Changing the format

Any change to the layout or algorithms needs a new version number and new key labels, so that keys are
never shared between versions. Version 1 used a single ECDH between identity keys, and
version 2 one key for the whole conversation. Both were only used in development, and are no longer
accepted.
