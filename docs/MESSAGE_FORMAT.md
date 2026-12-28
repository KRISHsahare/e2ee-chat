# Encrypted message format

Versions 3 and 4. Implemented in `packages/crypto/src/message.ts`. [PROTOCOL.md](PROTOCOL.md) explains where
the key comes from.

A message is a single byte string: header, then IV, then ciphertext, then tag. Integers are unsigned
and big-endian.

| Part       | Field               | Size (bytes)   | Notes                                      |
| ---------- | ------------------- | -------------- | ------------------------------------------ |
| Header     | Version             | 1              | `0x03` or `0x04`                           |
| Header     | Message ID          | 16             | Random                                     |
| Header     | Sent at             | 8              | Milliseconds since 1970, by sender's clock |
| Header     | Sender ID length    | 1              | 1 to 255                                   |
| Header     | Sender ID           | Variable       | UTF-8                                      |
| Header     | Recipient ID length | 1              | 1 to 255                                   |
| Header     | Recipient ID        | Variable       | UTF-8                                      |
| Header     | Device IDs          | 0 or 32        | Only in version 4. Sender's, recipient's   |
| Header     | Session reference   | 17, 265 or 269 | See below                                  |
| Header     | Ratchet public key  | 65             | The sender's current one                   |
| Header     | Counter             | 4              | Position in the sending chain, from 0      |
| Header     | Previous count      | 4              | Length of the sender's previous chain      |
| IV         |                     | 12             | Random for every message                   |
| Ciphertext |                     | Variable       | Same length as the UTF-8 text              |
| Tag        |                     | 16             | AES-GCM authentication tag                 |

## Which version is used

- **Version 3** is between two users. It goes to contacts that never had a [signed list of devices](MULTIDEVICE_ARCHITECTURE.md), because their app may know nothing else. This is what every account sends while linking is switched off.
- **Version 4** is between two devices. It goes to every contact with a list, and to our own other devices. A contact that had a list once never gets version 3 again.

What is different in version 4:

- The header has the IDs of both devices, 16 bytes each. An ID is the start of a hash of the device's public keys.
- The additional data is the header, then the public keys of both **accounts**, then those of both **devices**. If a device is said to belong to another account, the message does not open.
- The first root key has a label of its own (`e2ee-chat/v4/ratchet/initial-root-key`), so no key ever belongs to both versions.
- All copies of one message have the same message ID, for all devices of the recipient and of the sender. In groups, each member gets a different one, as in version 3.
- The content has a field `list: { number, hash }`: the newest list of devices that the sender knows of itself.

A version that an app does not know is **not** thrown away. The app confirms the message, keeps it encrypted, shows "needs a newer version", and tries again after an update. Apps from before part 4D do throw it away,
which is why version 4 never goes to an account without a list.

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

**Padding.** The app adds spaces after the JSON, until the content has 512, 1,024, 2,048, 4,096, 8,192, 16,384 or 32,256 bytes. They are encrypted and authenticated with it, and whoever reads JSON skips them.
Receivers must not refuse a message without padding, or with another size: older versions do not pad, and the sizes may change. Padding that is not white space would need a new version. The reasons are in
[MESSAGE_PADDING_DESIGN.md](MESSAGE_PADDING_DESIGN.md).

Anything but white space around the JSON makes the content invalid. It is shown as something that this version cannot display, and the next message can still be read. A whole message has at most 32,768 bytes, and receivers refuse larger ones.

The encrypted text is JSON, in one of these forms. IDs of messages are 32 hex digits:

| Type         | Other fields                                      | Meaning                                                                                                                                           |
| ------------ | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `text`       | `text`, `replyTo`?, `isForwarded`?, `expiresIn`?  | A message to show, always as plain text                                                                                                           |
| `file`       | `file`, and the same as `text`                    | A file, with what the sender wrote about it. See below                                                                                            |
| `timer`      | `expiresIn` or `null`, `at`                       | How long new messages in this chat stay. The newest `at` counts                                                                                   |
| `receipt`    | `ids`                                             | The sender of this has saved these messages                                                                                                       |
| `read`       | `ids`                                             | The sender of this has seen these messages                                                                                                        |
| `edit`       | `id`, `text`, `version`                           | Replaces the text of an own message. The highest version counts                                                                                   |
| `delete`     | `id`                                              | Removes the text of an own message                                                                                                                |
| `reaction`   | `id`, `emoji`                                     | One emoji for each person and message. `null` takes it back                                                                                       |
| `pin`        | `id`, `isPinned`                                  | Pins a message for everyone in the chat                                                                                                           |
| `contact`    | `action`: `request` or `accept`                   | Asks to be a contact, or agrees                                                                                                                   |
| `profile`    | `name`, `about`, `groups`?                        | What someone calls themselves, at most 48 and 160 characters, and the newest [kind of group](PROTOCOL.md#large-groups) that their app understands |
| `group-log`  | `group`, `changes`: up to 100 `{body, signature}` | Signed changes to a group, see [PROTOCOL.md](PROTOCOL.md#groups)                                                                                  |
| `group-sync` | `group`                                           | Asks for all changes to a group                                                                                                                   |
| `call`       | `call`, `do`, and more for each `do`              | About a [call](CALLING_ARCHITECTURE.md). `do` is `invite`, `ringing`, `answer`, `update`, `restart` or `end`                                      |
| `own`        | `own`, see below                                  | One device of a user tells the others. Only in version 4                                                                                          |

`text`, `file`, `timer`, `receipt`, `read`, `edit`, `delete`, `reaction` and `pin` can also have `in: { group, head }`. Then they belong to that group and not to the private chat. `head` is the
hash of the newest group change that the sender knew. A `text` or `file` in a group also has an `id`, because every member gets an encrypted copy
with a different message ID. Everyone calls that message `author:id`.

A reply names a message but does not repeat its text. The app shows its own copy, so nobody can put words into someone else's mouth.
A forwarded message says that it was forwarded, and not who wrote it.

`decodeContent` checks every field. If `in` is there but not valid, the message is not shown as a private one.

Anything else is saved as a message that this version of the app cannot show, together with the new ratchet state. So a
newer app can add types without losing messages in an older one. The server cannot see the type, but it may guess it from the size
and timing.

**Order.** A server can deliver an old message after a newer one. So the app compares the time inside the encrypted message, and ignores an older `profile`, and an older `reaction` or `pin` of the same person for the same message. A time in the future counts as now. For `person`, from the user's own devices, an older statement counts only if it blocks somebody: if in doubt, a block stays.

### What devices of one user tell each other

A message with the type `own` counts only if it comes from a device in the user's **own** signed list. From anybody else it is shown as something unknown. `own` has a field `do`:

| `do`      | Other fields                               | Meaning                                                                      |
| --------- | ------------------------------------------ | ---------------------------------------------------------------------------- |
| `sent`    | `chat`, `id`, `sentAt`, `content`          | This was sent to a chat, or changed there. It has the same ID as the message |
| `passed`  | `from`, `id`, `sentAt`, `content`          | A contact with an old app wrote this to the first device                     |
| `seen`    | `chat`, `ids`                              | These messages were read here                                                |
| `person`  | name, relation, blocked or not             | What a contact is to the user                                                |
| `keys`    | `username`, `keys`                         | The keys that were seen first for a contact. Never replaces known ones       |
| `timer`   | `chat`, `by`, `expiresIn`, `at`            | How long new messages in a chat stay                                         |
| `history` | `files`: `token`, `secret`, `hash`, `size` | Earlier chats, encrypted like a file. Only after the user chose it           |

### Files

A file does not fit into a message. The app encrypts it, uploads the result, and sends a `file` message that says how to get and open it. The field
`file` has:

| Field              | Meaning                                                                                 |
| ------------------ | --------------------------------------------------------------------------------------- |
| `token`            | 32 random bytes. Whoever has it may fetch the file. Its SHA-256 is the ID on the server |
| `secret`           | 32 random bytes, from which the key is derived                                          |
| `hash`             | SHA-256 of the encrypted file                                                           |
| `size`, `name`     | Size of the content in bytes, at most 25 MiB, and a name of at most 120 characters      |
| `kind`             | `image`, `video`, `audio`, `voice` or `document`                                        |
| `width`, `height`? | In pixels                                                                               |
| `duration`?        | In milliseconds                                                                         |
| `waveform`?        | Up to 64 numbers from 0 to 31, for voice messages                                       |
| `preview`?         | A small JPEG or WebP, up to 15,000 characters of base64                                 |

```text
padded = content || zeros, up to the next size of the Padmé scheme (at most 12 % more)
key    = HKDF-SHA-256(secret, info = "e2ee-chat/v2/key/attachment-encryption")
file   = IV || AES-256-GCM(key, random IV, padded, AAD = "e2ee-chat/v1/attachment" || 0x00 || size as 4 bytes)
```

Every upload has a new secret, IV and token, also when the same file is forwarded, so the server cannot tell
that two files are the same. [Padmé](https://www.petsymposium.org/popets/2019/popets-2019-0056.pdf) hides the exact size, not the rough one.

A receiver checks the size and hash before decrypting. `kind` and `name` are only claims: what the app shows is decided by the first bytes of the
decrypted file, and only for known types of pictures, sound and video. Everything else, HTML and SVG among it, can only be saved.

### Messages that disappear

`expiresIn` is in seconds, from 5 seconds to 365 days. Each message says it for itself, so a lost `timer` never makes a message stay longer. A message with a
value that makes no sense is not shown. The time starts when the message is sent on the author's device, and when it is read on every other.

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
