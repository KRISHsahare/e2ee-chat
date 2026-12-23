# Protocol

How two users agree on a key and exchange messages. The handshake is based on
[Signal's X3DH](https://signal.org/docs/specifications/x3dh/), adapted to P-256 because that is what
the Web Crypto API supports everywhere.

> This is an educational design that has not been audited. It is **not** the Signal protocol and is
> not compatible with it.

- Handshake: `packages/crypto/src/handshake.ts`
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

4. The session secret is `DH1 || DH2 || DH3 || DH4`, used only as HKDF-SHA-256 input. The message key
   is derived from it.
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

## Identity binding

The AAD of every message includes both users' identity keys and signing keys. If the server gives the
two sides different ideas of who is talking, decryption fails.

The first time a user is seen, their keys are accepted and remembered. This is called trust on first
use. After that, different keys are refused with an `IdentityChangedError`. Accounts cannot replace
their keys, so a change always means something is wrong. **A server that lies from the very first
contact is only caught if users compare signing keys outside the app.**

## One-time prekeys

- The client uploads 50 when signing up.
- When it believes that fewer than 10 are left, it uploads enough to return to 50. It checks after login
  and after each new conversation that used one.
- IDs only increase and are never reused.
- If none are left, the handshake uses three results instead of four. It still works, with the weaker
  protection described in [THREAT_MODEL.md](THREAT_MODEL.md).
- A prekey that was given out but never used stays on the device, because the message may still arrive.

## When both users start at the same moment

Alice and Bob may each send a first message before receiving the other's. This creates two valid
sessions. The rules are:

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

Only one browser tab can use an account at a time. Two would both answer the same messages.

## Errors

- **The message can never be read** (changed, unknown session, wrong keys): it is acknowledged
  and shown as "Could not decrypt". Otherwise it would come back at every connection and block the queue.
  The sender is not told, so for them it stays at "Sent".
- **Anything else** (such as a full disk): it is not acknowledged, and the server sends it again later.
- **The same message arrives twice**: message IDs are saved with the messages, so the second is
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
| HKDF output        | One 32-byte secret, `SK`                           | The DH results stay inside a non-extractable HKDF key, which derives one key per labelled purpose   |
| Associated data    | Initiator's, then responder's identity key         | The whole header, then the sender's and recipient's identity **and** signing keys, for each message |
| Key encoding       | Curve type byte and u-coordinate                   | 65-byte uncompressed point                                                                          |
| Encryption         | Any AEAD                                           | AES-256-GCM with random IVs                                                                         |
| First message      | Identity key, ephemeral key and prekey IDs         | Also the signing key and its signature, so the recipient does not need the server to check them     |
| Session ID         | None                                               | Hash of the ephemeral key                                                                           |

### Weaker than Signal

- **No Double Ratchet.** Signal uses X3DH only to start, and then changes the key with every message.
  Here one key is used for the whole conversation.
- **The signed prekey is never replaced.** Signal replaces it regularly and deletes the old one.
- **Not post-quantum secure.** Signal has moved on to PQXDH, which adds a post-quantum key exchange.
  Someone who records messages today could read them with a future quantum computer.
- **Raw ECDH results are briefly in JavaScript memory.** Web Crypto cannot join secrets internally. They
  are overwritten after use, but JavaScript cannot guarantee that no copy remains.
- **One device per user**, with no way to move or recover an account. If the browser deletes its data,
  the account is lost.

### The same

- The four DH results, their order, and leaving out the fourth when there is no one-time prekey.
- SHA-256 in HKDF, with a salt equal to 32 zero bytes. An empty salt means exactly that in HKDF.
