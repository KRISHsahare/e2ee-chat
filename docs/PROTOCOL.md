# Protocol

How two users agree on a key and exchange messages. The handshake is based on
[Signal's X3DH](https://signal.org/docs/specifications/x3dh/), and the messages after it on
[Signal's Double Ratchet](https://signal.org/docs/specifications/doubleratchet/). Both are adapted to
P-256, because that is what the Web Crypto API supports everywhere.

> This is an educational design that has not been audited. It is **not** the Signal protocol and is
> not compatible with it.

- Handshake: `packages/crypto/src/handshake.ts`
- Double Ratchet: `packages/crypto/src/ratchet.ts`
- Client: `apps/web/src/client`
- Byte layout: [MESSAGE_FORMAT.md](MESSAGE_FORMAT.md)
- Server endpoints: [API.md](API.md)

## Keys

| Key              | Type        | Lifetime                    | Purpose                                |
| ---------------- | ----------- | --------------------------- | -------------------------------------- |
| Identity key     | P-256 ECDH  | Permanent                   | Proves who takes part in a handshake   |
| Signing key      | P-256 ECDSA | Permanent                   | Signs the other keys, and logs in      |
| Signed prekey    | P-256 ECDH  | Permanent for now           | Lets others start while we are offline |
| One-time prekeys | P-256 ECDH  | Deleted after one use       | Protects past conversations            |
| Ephemeral key    | P-256 ECDH  | One handshake, never stored | Makes every handshake different        |

All private keys are created in the browser and stored in IndexedDB as non-extractable `CryptoKey`
objects. The ephemeral private key is only ever in memory. Only public keys and signatures are
uploaded. Keys are saved **before** they are uploaded, so the server never offers a key that the device
has lost.

## Starting a conversation

Alice wants to write to Bob, who may be offline.

1. Alice fetches Bob's bundle: identity key, signing key, signed prekey, and one one-time prekey if any
   remain.
2. Alice checks that Bob's signing key signed both his identity key and his signed prekey. If she
   already knows Bob, she checks that his identity and signing keys are the same as before. If anything
   is wrong, she stops.
3. Alice creates an ephemeral key and computes:

   | Result | Alice's private key | Bob's public key        |
   | ------ | ------------------- | ----------------------- |
   | DH1    | Identity key        | Signed prekey           |
   | DH2    | Ephemeral key       | Identity key            |
   | DH3    | Ephemeral key       | Signed prekey           |
   | DH4    | Ephemeral key       | One-time prekey, if any |

4. The session secret is `DH1 || DH2 || DH3 || DH4`, used only as HKDF-SHA-256 input. The first root key
   of the Double Ratchet is derived from it.
5. Alice saves the session, then sends the message with the handshake in its header: her identity key,
   signing key and signature, the ephemeral key, and the IDs of the prekeys she used.

When Bob receives it:

1. He checks the signature on Alice's identity key, and that her keys are the ones he knows, if any.
2. He computes the same results with his private keys and decrypts the message.
3. Only if that succeeds, he saves the message, the session and Alice's identity, and deletes the
   one-time prekey. This is one database transaction, so it happens completely or not at all.
4. Then he acknowledges the message, and the server deletes its copy.

Alice includes the handshake in every message until she receives one in this session. Her first message
might be lost, and each one must be readable on its own.

## A key for every message

After the handshake, the Double Ratchet gives each message its own key. It has two parts.

### The symmetric ratchet

Each side has a **sending chain** and a **receiving chain**. One side's sending chain is the other's
receiving chain. For every message, the chain moves one step:

```text
message key    = HMAC-SHA-256(chain key, 0x01)   encrypts one message with AES-256-GCM
next chain key = HMAC-SHA-256(chain key, 0x02)   replaces the chain key
```

The used chain key and message key are then deleted. HMAC cannot be run backwards, so the current chain
key says nothing about earlier ones.

### The Diffie-Hellman ratchet

A chain alone is not enough: someone who steals a chain key could calculate every later key in it. So each
message also carries the sender's current **ratchet public key**. When a message arrives with a new one:

1. ECDH between our ratchet private key and the peer's new public key gives our new receiving chain.
2. We create a new ratchet key pair, and delete the old private key.
3. ECDH between our new private key and the peer's key gives our new sending chain.

Each ECDH result is mixed into the **root key**:

```text
root key  = HKDF-SHA-256(ECDH result, salt = old root key, info = "e2ee-chat/v3/ratchet/root-key")
chain key = HKDF-SHA-256(ECDH result, salt = old root key, info = "e2ee-chat/v3/ratchet/chain-key")
```

So there is a new key pair every time the conversation changes direction. Delivery receipts are messages
too, which means this happens even if only one person writes.

At the start, the recipient's signed prekey serves as their first ratchet key. That is why the sender can
write at once, and the recipient only after receiving something.

### Late, missing and repeated messages

The header has a counter for the message's position in its chain, and the length of the sender's previous
chain. If messages are missing, their keys are calculated and stored, so they can still be opened later.
Each is deleted once used.

- One message may skip at most **1,000** others. Beyond that it is refused, before any keys are calculated.
- At most **1,000** skipped keys are stored per session. The oldest are deleted first.
- The app shows how many keys are stored for a user as missing messages. A message at the end of a chain is noticed only
  when a later one arrives, and a missing receipt cannot be told apart from a missing text.
- Skipped keys have no time limit. One for a message that never arrives stays until it is pushed out.

A used key is gone, so a replayed message cannot be decrypted. The server may repeat a message for
harmless reasons, such as a lost acknowledgement. Therefore the client first checks whether it has already
saved a message with that ID, and if so only acknowledges it again.

### Saving the state

- **The ratchet functions never change a state.** They return a new one, and only if decryption succeeds.
  A forged message has no effect, even if it announces a new ratchet key.
- **State and message are saved together.** A received text is saved in the same database transaction as
  the state that opened it. A sent message is saved, encrypted, in the same transaction as the state after
  it, before it is sent. After a crash at any moment, no key is lost and none is used twice.
- **Only one tab can use an account.** The page holds a browser lock. In addition, opening the account
  writes a new owner ID to the database, and every change first checks that ID in the same transaction. A
  tab that lost the account in the middle of something can no longer save anything.
- **The browser database has a version.** Each version adds one step to the list in `key-store.ts`, and all missing steps
  run in one transaction. A tab with an older version closes the database when a newer one asks for it.

## Identity binding

The AAD of every message includes both users' identity keys and signing keys. If the server gives the
two sides different ideas of who is talking, decryption fails.

The first time a user is seen, their keys are accepted and remembered. This is called trust on first
use. After that, different keys are refused with an `IdentityChangedError`. Accounts cannot replace
their keys, so a change always means something is wrong. **A server that lies from the very first
contact is only caught if users compare their safety number.**

### Safety numbers

The safety number shows whether the server gave two users each other's real keys. Each user has 30 digits:

```text
hash   = SHA-512("e2ee-chat/v1/safety-number" || 0x00 || identity key || signing key || username)
digits = the first 6 groups of 5 bytes, each modulo 100,000
```

Both halves are sorted and joined into 60 digits, so both screens show the same number. The QR code contains
the same digits. If someone in the middle gave each user a key of their own, the numbers differ, and finding
a key that matches 30 given digits would take about 2^100 attempts.

**Users must compare the number in person or on a call.** Whoever controls the chat could replace a number
sent through it. The verified mark is stored only on this device. Signal uses the same idea, but
hashes 5,200 times to make guessing slower still.

### When keys change

A change is noticed when the client needs the user's keys for a new session, or receives a message that
starts one. Then:

1. The new keys are remembered next to the old ones, and the verified mark is removed.
2. Nothing more is sent to that user. Messages still waiting are marked as "Not sent", and stay so even if
   the user accepts the new keys, because they were written for the old ones.
3. The page shows a warning, with the safety number for the new keys.
4. Only if the user accepts, the new keys replace the old ones and the old sessions end. The new keys are not
   verified.

If further keys appear before the user decides, the first new ones stay, so they cannot change while being
compared. A swap on the server alone does not affect an existing session, which keeps using the real keys.

## One-time prekeys

- The client uploads 50 when signing up.
- When fewer than 10 are left, it uploads enough to return to 50. The server says how many are left at login, on
  every connection, and whenever someone asks for one.
- One user gets at most 10 of another user's one-time prekeys within an hour, and bundles without one after that.
  A dishonest server can always claim that none are left.
- IDs only increase and are never reused.
- If none are left, the handshake uses three results instead of four. It still works, with the weaker
  protection described in [THREAT_MODEL.md](THREAT_MODEL.md).
- A prekey that was given out but never used stays on the device, because the message may still arrive.

## When both users start at the same moment

Alice and Bob may each send a first message before receiving the other's. This creates two valid
sessions. Each has its own ratchet. The rules are:

1. **Both are accepted.** Every message can be decrypted with the session it names, so nothing is lost.
2. **Both users send with the session that has the lowest ID.** IDs are compared byte by byte.

Session IDs come from the ephemeral keys, so both devices see the same IDs and make the same choice
without any extra messages. The rule is the same for every message, not a special case. Until a user has
received the other's first message, they know only their own session and use that. This is safe because
those messages include the handshake.

The other session is kept, because messages that use it may still be on their way.

## Sending and delivery

A message goes through these states:

| State             | Meaning                                                            |
| ----------------- | ------------------------------------------------------------------ |
| Sending           | Saved on this device, and not yet confirmed by the server          |
| Sent              | The server has it                                                  |
| Delivered         | The recipient's device has decrypted and saved it                  |
| Not sent          | It can never be sent, for example because the user's keys changed  |
| Could not decrypt | Something arrived that this device cannot read. Shown to recipient |

**Nothing is lost.** The text is saved in an outbox before anything else happens, and leaves it only when
the server confirms. The server keeps its copy until the recipient has saved the message.

**Nothing is shown twice.** The encrypted message is saved before it is sent. If the connection breaks
before the answer, the same bytes are sent again after reconnecting. The recipient recognises the
message ID and ignores the copy.

**Delivered is confirmed by the recipient, not the server.** After saving a message, the recipient sends
an encrypted receipt through the same outbox. The server cannot forge one, but it can hold one back. A
receipt means that the message reached the device, not that someone read it. Receipts are not confirmed
themselves.

**Reconnecting** is automatic, with a wait that grows after each failure and some randomness. The client
also tries at once when the browser comes online or the page becomes visible. It sends a `ping` every 25
seconds and reconnects if no answer comes within 10. If the server no longer knows the account, it stops
trying and says so.

## Errors

- **The message can never be read** (changed, unknown session, wrong keys, too many skipped): it is acknowledged
  and shown as "Could not decrypt". Otherwise it would come back at every connection and block the queue.
  The sender is not told, so for them it stays at "Sent".
- **Anything else** (such as a full disk): it is not acknowledged, and the server sends it again later.
- **The content is of a type that this version does not know**: it was genuine, so it is saved and confirmed like any
  other message, and shown as needing a newer version of the app.
- **The server sends something that does not follow [API.md](API.md)**, such as a sender name that is not a valid username: it
  is ignored and not acknowledged.
- **The same message arrives twice**: the IDs of messages and receipts are saved, so the second is
  acknowledged and ignored.
- **Sending fails without an answer**: the same encrypted message is sent again, as described above.

## Differences from Signal's X3DH

### Different on purpose

| Topic              | Signal's X3DH                                      | This project                                                                                        |
| ------------------ | -------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Curve              | X25519 or X448                                     | P-256                                                                                               |
| Identity           | One key for both ECDH and signatures, using XEdDSA | Separate ECDH and ECDSA keys, because Web Crypto keys have one purpose                              |
| Identity signature | Not needed                                         | The signing key signs the identity key, which links the two                                         |
| HKDF input         | 32 or 57 bytes of `0xFF` before the DH results     | No such prefix. It separates X3DH from XEdDSA, which is not used here                               |
| HKDF output        | One 32-byte secret, `SK`                           | The DH results stay inside a non-extractable HKDF key, which derives the first root key             |
| Associated data    | Initiator's, then responder's identity key         | The whole header, then the sender's and recipient's identity **and** signing keys, for each message |
| Key encoding       | Curve type byte and u-coordinate                   | 65-byte uncompressed point                                                                          |
| Encryption         | Any AEAD                                           | AES-256-GCM with random IVs                                                                         |
| First message      | Identity key, ephemeral key and prekey IDs         | Also the signing key and its signature, so the recipient does not need the server to check them     |
| Session ID         | None                                               | Hash of the ephemeral key                                                                           |

### Weaker than Signal

- **The signed prekey is never replaced.** Signal replaces it regularly and deletes the old one.
- **Not post-quantum secure.** Signal has moved on to PQXDH and the Triple Ratchet, which add
  post-quantum key exchanges.
  Someone who records messages today could read them with a future quantum computer.
- **Raw ECDH results are briefly in JavaScript memory.** Web Crypto cannot join secrets internally. They
  are overwritten after use, but JavaScript cannot guarantee that no copy remains.
- **One device per user**, with no way to move or recover an account. If the browser deletes its data,
  the account is lost.

### The same

- The four DH results, their order, and leaving out the fourth when there is no one-time prekey.
- SHA-256 in HKDF, with a salt equal to 32 zero bytes. An empty salt means exactly that in HKDF.

## Differences from Signal's Double Ratchet

| Topic           | Signal's specification                                  | This project                                                                                      |
| --------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Curve           | X25519 or X448                                          | P-256                                                                                             |
| Root step       | One HKDF output, split into a root key and a chain key  | Two HKDF outputs with different labels, so the chain key is never visible to JavaScript as bytes  |
| Encryption      | Recommends AES-256-CBC with HMAC, keys and IV from HKDF | AES-256-GCM. The HMAC output is the key, and the IV is random                                     |
| Associated data | X3DH's associated data and the ratchet header           | The whole message header, including the ratchet fields, and all four identity keys                |
| Skipped keys    | A limit, and deletion after a suitable time             | A limit of 1,000 per message and per session. No time limit                                       |
| Header          | Can optionally be encrypted                             | Not encrypted. The server sees counters and ratchet keys, and so how the conversation takes turns |

**The root key is stored as bytes**, not as a non-extractable key, because Web Crypto accepts an HKDF salt
only as bytes. All other secret keys in the state are non-extractable.
