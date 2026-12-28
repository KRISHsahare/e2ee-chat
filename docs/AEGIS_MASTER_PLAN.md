# AEGIS master plan

> **28 December 2026:** The state below is from 25 December. Much has been built since. The [acceptance matrix](AEGIS_ACCEPTANCE_MATRIX.md) has the state of today, and the [completion audit](AEGIS_FINAL_COMPLETION_AUDIT.md) explains it.

Status: **phases 0, 1, 2, 3, 5 and 6 are built, and phase 4 and the groups of phase 8 for the most part.** Everything else is a proposal, and each phase needs its own
approval. Not built: padding of messages from phase 4, phase 7 (multi-device), and the lab and release parts of phase 8. The current state is in
[AEGIS_PROGRESS.md](AEGIS_PROGRESS.md).

**Changed order.** After phase 1, the owner chose to build messaging next and called it phase 2. It is most of [phase 4](#phase-4-richer-messaging-l-mostly-done) below, and
the groups of phase 8. The numbers in this document stay as they were. The owner's phase 3 is phases 3 and 6 below, and the owner's phase 5 is phase 5 and disappearing messages from phase 4. Groups
came before multi-device, against the advice in section 1: phase 7 now has to extend groups to several devices as well.

Audited commit: `38b61f9`, 23 December 2026. Sections 3 and 4 describe the code as it was then.

> AEGIS stays an educational, unaudited project until an independent review says otherwise. No phase below changes
> that, and no screen may claim it.

## 1. Summary

The code is a sound base: small, strictly typed, well tested, and honest about its limits. A rewrite is not needed.
The plan extends it in nine phases, each of which leaves a working, releasable app.

Four findings shape everything else:

1. **The next browser database upgrade would lock existing users out.** The upgrade code can only run once. It must be
   fixed before any feature that stores something new (A1).
2. **New message types are not compatible with the old app.** A reaction sent to today's app is shown as "Could not
   decrypt" (A2). Tolerance for unknown types has to ship first.
3. **"One user, one device" is built into the message format, the server tables, the client and the safety number.**
   Multi-device is therefore the largest change, and groups should come after it.
4. **A web app cannot protect its users from its own server's JavaScript.** No feature here fixes that. It has to be
   said clearly in the Security Centre.

**Main recommendation:** build phases 0 to 6 on the existing protocol. Stop before multi-device and decide whether to keep
the project's own cryptography or move to a reviewed library (section 6). That is the point where a homemade protocol
becomes much harder to get right.

### Status on 25 December 2026

This plan stays as it was written, except for the state of its phases and issues. For what is still open, the [roadmap](AEGIS_IMPLEMENTATION_ROADMAP.md) replaces the order in
section 10. Three places are out of date:

- **Phase 2** says that the HTTPS example and the jobs on GitHub have not run. The jobs run and pass. HTTPS was tried by hand on one computer.
- **Issue 35** (malicious server, prekey exhaustion, suppression) is done. It was built in the owner's phase 6.
- **Section 8** says that the server asks outdated pages to reload. This was never built, and has to come before message format 4 (SAFE-02). **Built on 25 December 2026.**

### Decisions needed

| #   | Question                                       | Recommendation                                                                                   |
| --- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| D1  | Approve phase 0 (foundations and audit fixes)? | Yes. Every later phase depends on it                                                             |
| D2  | Rename the product to AEGIS?                   | Yes, in the visible name only. Storage names and crypto labels must not change (section 8)       |
| D3  | Can private keys be backed up?                 | No. Back up history and contacts only. See "Vault and backup" in section 5                       |
| D4  | What happens to messages nobody collects?      | Delete after 30 days. The sender's app then marks them as not delivered. Today they stay forever |
| D5  | Own protocol or reviewed library?              | Decide at the gate before phase 7, after a small trial                                           |
| D6  | Is this offered to the public?                 | Not before phase 8 and an independent review. Until then: portfolio, coursework, demonstrations  |

## 2. How the audit was done

Every source file in `packages/crypto`, `apps/server` and `apps/web` was read, together with the tests, documents, build
files and CI. Suspected problems were tried against the real client and server with temporary tests, which have been
removed. Findings are marked:

- **Tested**: reproduced by running the code
- **Read**: follows from the code, not reproduced
- **Known**: already in [THREAT_MODEL.md](THREAT_MODEL.md)

State of the unchanged code: lint, type check, 150 unit and integration tests and 13 browser tests pass. `npm audit`
reports no vulnerable production dependencies.

Not covered: a formal analysis of the protocol, a penetration test, load tests, real phones, real screen readers, and
browsers other than Chrome.

## 3. What exists today

### Architecture

```mermaid
flowchart LR
  UI["apps/web/src/ui<br/>React screens"] --> S["session.ts<br/>one tab per account"]
  S --> C["client/chat-client.ts<br/>sessions, outbox, receipts"]
  C --> K["packages/crypto<br/>handshake, ratchet, AES-GCM"]
  C --> D[("client/key-store.ts<br/>IndexedDB, version 2")]
  C --> A["client/api.ts, connection.ts"]
  LAB["src/lab<br/>Security Lab"] --> K
  A -- "HTTP: public keys" --> H["server/src/http-api.ts"]
  A <-- "WebSocket: ciphertext" --> R["server/src/relay.ts"]
  H --> ST["store.ts"]
  R --> ST
  ST --> DB[("SQLite")]
```

ESLint enforces the borders (`eslint.config.js`): the server cannot import the crypto package, the crypto package cannot use
network, storage or page APIs, and the lab cannot reach accounts or the network. **These rules must survive every phase.**

### Features compared with the AEGIS brief

| Module                 | Exists today                                                                                                   | Missing                                                                                                                                  |
| ---------------------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| A. Messaging UI        | Chat list, conversation, exact-name lookup, delivery states, unread counts, light and dark theme, phone layout | Contacts, profiles, message search, reactions, replies, attachments, notifications, settings page, deleting chats, sending again         |
| B. Encrypted messaging | P-256 handshake modelled on X3DH, Double Ratchet, AES-256-GCM, encrypted receipts                              | Disappearing messages, groups, media, padding                                                                                            |
| C. Security Centre     | Safety number with QR code, verified mark, blocking on key change                                              | Session list, device list, key history, security notices. The server has `/api/logout`, but the app never calls it                       |
| D. Vault and backup    | Non-extractable private keys in IndexedDB                                                                      | Encryption of history, app lock, backup, recovery                                                                                        |
| E. Multi-device        | Nothing. A second tab takes the account over                                                                   | Everything                                                                                                                               |
| F. Security Lab        | Server view, tampering, replay, man in the middle, key ratchet. Uses the real crypto code                      | Malicious server, prekey exhaustion, message suppression                                                                                 |
| G. Production          | Strict validation, rate limits, logs without identities, CI with pinned actions, hardened Docker, 163 tests    | Limits behind a proxy, retention, quotas, metrics, server database migrations, image and code scanning, other browsers, release pipeline |

### Strengths to keep

- Ratchet functions return a new state and never change the old one, so a forged message has no effect
  (`packages/crypto/src/ratchet.ts`).
- State and message are saved in one transaction, with `durability: 'strict'` (`key-store.ts`, `#write`).
- A message is saved encrypted before it is sent, so sending again repeats the same bytes.
- Published test vectors for AES-GCM and HKDF, and tests that attack the real client.
- The server refuses unknown fields, takes the sender from the session, and stores only a hash of the session token.
- Strict Content Security Policy with Trusted Types.
- Six production dependencies in total: express, ws, zod, react (with react-dom), idb, uqr.

## 4. Audit findings

Severity describes the effect on this app's own promises. None of these lets the server read existing messages.

### Security and reliability

| ID  | Severity | Finding                                                                                                                                                                                                                                                                                                                             | Evidence             | Where                                                 | Phase |
| --- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ----------------------------------------------------- | ----- |
| A1  | High     | **The browser database cannot be upgraded again.** The upgrade creates `handledReceipts` and `owner` and ends all sessions no matter which version it starts from. Raising the version to 3 fails with `AbortError`, so existing users could not open their account. There is also no handling for an older tab blocking an upgrade | Tested               | `key-store.ts`, `KeyStore.open`                       | 0     |
| A2  | High     | **Unknown message types are lost.** They decrypt correctly, but are then shown as "Could not decrypt". The new ratchet state is not saved, and the sender still sees "Sent"                                                                                                                                                         | Tested               | `content.ts`, `chat-client.ts` `#openAndSave`         | 0     |
| A3  | High     | **The server can invent conversations with any text as the name.** The sender name from the server is not checked, and an unreadable message creates a conversation. A test produced one called "Account locked. Call +1 555 0100"                                                                                                  | Tested               | `chat-client.ts` `#receive`, `connection.ts`          | 0     |
| A4  | High     | **Used-up one-time prekeys are not replaced while the user is online.** Two accounts taking 25 bundles each emptied the supply. It stayed at 0 after a new conversation and after a reconnect, until the next login, up to 24 hours later. The client only guesses the supply                                                       | Tested               | `chat-client.ts` `#refillPrekeys`, `#prekeysOnServer` | 0     |
| A5  | High     | **Missing messages are not shown.** Of three messages, the server deleted the second. The recipient saw two normal messages, although the ratchet had recorded the gap                                                                                                                                                              | Tested, known        | `ratchet.ts` `skippedKeys`, never read by the UI      | 0     |
| A6  | High     | **History is readable on disk.** Messages, contacts and the outbox are plain in IndexedDB                                                                                                                                                                                                                                           | Tested, known        | `key-store.ts`                                        | 6     |
| A7  | High     | **The server delivers the code.** A hacked server can send a page that leaks everything                                                                                                                                                                                                                                             | Known                | Web platform limit                                    | 8     |
| A8  | Medium   | **The signed prekey is never replaced, and its signature covers neither its ID nor a date.** Changing the ID on the server made messages unreadable, while the sender saw "Sent". Once keys rotate, a server could also hand out an old, correctly signed key                                                                       | Tested, partly known | `chat-client.ts` `SIGNED_PREKEY_ID`, `signatures.ts`  | 3     |
| A9  | Medium   | **A dishonest server can always claim there are no one-time prekeys.** The client cannot tell. This weakens first messages, and is not in the threat model                                                                                                                                                                          | Read                 | `handshake.ts`, `api.ts` `fetchBundle`                | 0, 3  |
| A10 | Medium   | **Accounts and logins cannot be ended.** There is no endpoint to delete an account. "Delete account" removes local data only, and the login stays valid for up to 24 hours. Users cannot see or end other logins                                                                                                                    | Read                 | `session.ts` `deleteLocalAccount`, `http-api.ts`      | 3     |
| A11 | Medium   | **Anyone can write to anyone**, with no request, block or report                                                                                                                                                                                                                                                                    | Known                | `relay.ts`                                            | 4     |
| A12 | Medium   | **Limits per IP address fail behind a proxy.** All users share one address, so one person can block sign-up and login for everyone                                                                                                                                                                                                  | Known                | `http-api.ts` `limitByIp`, `relay.ts`                 | 2     |
| A13 | Medium   | **Storage is unlimited.** The limit is 500 messages for each pair of users, with no total and no expiry. Issued prekeys are kept forever                                                                                                                                                                                            | Known, read          | `store.ts`                                            | 2     |
| A14 | Medium   | **No server database migrations.** Tables are only created if missing, so a changed column would not reach an existing database                                                                                                                                                                                                     | Read                 | `database.ts`                                         | 0     |
| A15 | Medium   | **A locked database stops the whole server for up to 5 seconds**, because SQLite calls block the only thread                                                                                                                                                                                                                        | Read                 | `database.ts` `timeout: 5000`                         | 2     |
| A16 | Medium   | **A contact can open unlimited sessions.** Every valid handshake without a one-time prekey adds one, and none are removed                                                                                                                                                                                                           | Read                 | `key-store.ts` `saveReceived`                         | 3     |
| A17 | Low      | Messages from the server are not checked before use. Broken JSON throws inside the event handler                                                                                                                                                                                                                                    | Read                 | `connection.ts` constructor                           | 0     |
| A18 | Low      | Unsent drafts stay in memory after an account is deleted, and a new account in the same tab would see them                                                                                                                                                                                                                          | Read                 | `ui/Composer.tsx` `drafts`                            | 0     |
| A19 | Low      | Skipped keys never expire. Up to 1,000 stay for each session                                                                                                                                                                                                                                                                        | Known                | `ratchet.ts` `limit`                                  | 3     |
| A20 | Low      | Message lengths are exact, because there is no padding                                                                                                                                                                                                                                                                              | Known                | `message.ts` `sealMessage`                            | 4     |
| A21 | Low      | Usernames can be tested by sign-up, login and lookup                                                                                                                                                                                                                                                                                | Known                | `http-api.ts`                                         | 2     |
| A22 | Low      | When 10,000 active addresses are tracked, the rate limiter walks through all of them on every request                                                                                                                                                                                                                               | Read                 | `rate-limiter.ts` `allow`                             | 2     |
| A23 | Low      | The secrets check ignores commit messages, has no test, and crashes on a nested repository                                                                                                                                                                                                                                          | Read                 | `scripts/check-secrets.ts`                            | 0     |
| A24 | Info     | The second device of a user gets nothing once the first has acknowledged a message. Correct today, but it blocks multi-device                                                                                                                                                                                                       | Tested               | `store.ts` `deleteMessage`                            | 7     |

### Interface

| ID  | Severity | Finding                                                                                                                        | Where                  | Phase |
| --- | -------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------- | ----- |
| U1  | High     | "Encrypted in your browser, for ben only" is shown even if ben's keys were never compared, or an attacker's keys were accepted | `Conversation.tsx:49`  | 0     |
| U2  | High     | "Accept new keys" takes one press, with no confirmation, where the message box was                                             | `KeyChangeWarning.tsx` | 0     |
| U3  | High     | Phones: an open chat does not show that the app is offline                                                                     | `ConnectionNotice.tsx` | 1     |
| U4  | High     | Phones: Enter always sends, so a new line cannot be typed                                                                      | `Composer.tsx`         | 1     |
| U5  | Medium   | New messages in other chats are not signalled in the tab title, on phones or to screen readers                                 | `Sidebar.tsx`          | 1     |
| U6  | Medium   | A failed message cannot be sent again                                                                                          | `Message.tsx`          | 1     |
| U7  | Medium   | A message blocked by a key change is labelled "Could not decrypt"                                                              | `Message.tsx`          | 1     |
| U8  | Medium   | "Verified" hardly stands out and cannot be undone                                                                              | `Conversation.tsx`     | 1     |
| U9  | Medium   | Deleting an account is only offered when the server no longer knows it. Theme is the only setting                              | `ConnectionNotice.tsx` | 1     |
| U10 | Low      | Focus is lost when opening a chat on a phone. The lab does not announce some results. User search lacks `aria-invalid`         | Several                | 1     |
| U11 | Low      | Every change reloads the visible messages, all conversations and the safety number. Fine now, slow with long histories         | `hooks.ts`             | 1     |

Good today, and to be kept: text contrast, no sideways scrolling at 320 px, touch targets of 44 px, dialogs that work
by keyboard.

### Testing and delivery gaps

- No tests in Firefox, Safari or on phones, and no automated accessibility test.
- No random-input tests of the message parser and content decoder, although both read data from attackers.
- Upgrades are tested from version 1 only, which is why A1 went unnoticed.
- No coverage measurement, load test or container scan. The `main` branch is not protected, and Dependabot is off.
- The server has no graceful shutdown or metrics.

## 5. Target design

### Rules for every phase

1. The server never gets plaintext, private keys, or anything that decrypts them, **not even encrypted private keys**.
2. Cryptography stays in `packages/crypto`, built from Web Crypto. No new algorithms.
3. Everything from the server or another user is checked before use.
4. A control appears only when it works. Nothing is labelled "secure" or "verified" unless the app checked it.
5. New formats get a new version number and new key labels. Existing labels never change.

### Interface

Keep React and plain CSS. `apps/web/src/index.css` already has colour tokens; phase 1 adds tokens for spacing, type,
radius, elevation and motion, and splits the 697-line file by component. No component library: the needed parts are few,
and native `dialog` and form controls already work under the strict security policy.

- Dark first, with the light theme kept at equal quality.
- Up to three columns on wide screens (chats, conversation, and the details once opened), two on tablets, one on phones.
- Routes in the address hash, as today: `#/name` and `#settings`. App screens have no slash, because `#/settings` is the chat
  with a user called settings.
- Fonts of the operating system. Hosted ones would need a package and a looser security policy, for little gain.
- Motion under 200 ms, on opacity and transform only, and none with reduced motion.

### Message content

Content stays JSON inside the encryption. `decodeContent` returns a new `unsupported` case instead of throwing, which
saves the state and shows "This message needs a newer version of the app" (fixes A2).

```ts
type Content =
  | { type: 'text'; text: string; replyTo?: string; expiresIn?: number }
  | { type: 'receipt'; ids: string[] }
  | { type: 'reaction'; to: string; emoji: string | null }
  | { type: 'delete'; ids: string[] }
  | { type: 'profile'; name: string }
  | { type: 'timer'; expiresIn: number | null }
  | { type: 'file'; file: FileReference; caption?: string; expiresIn?: number }
  | { type: 'unsupported' }; // Local only, never sent
```

Rules: users may only delete their own messages; a reaction is one emoji and is stored per sender; a display name is
always shown next to the username, never instead of it, because names can be copied. Text is padded to size steps
before encryption, inside the content, so the message layout does not change.

**Disappearing messages** are a convenience between people who trust each other. The recipient can keep a copy, and
the interface has to say so. The timer starts when the message is read, or when it is sent for our own copy.

### Local data

| Version | Phase | Change                                                                                                                         |
| ------- | ----- | ------------------------------------------------------------------------------------------------------------------------------ |
| 3       | 3     | `signedPrekeys` as a store of its own, `events` for key history, `lastUsed` on sessions                                        |
| 4       | 4     | Built first, so it has version 3: `people`, `groups`, `settings`, `early` and `held`. The numbers of the others move up by one |
| 5       | 5     | `files` with encrypted blobs                                                                                                   |
| 6       | 6     | `vault` settings; message text, names and drafts replaced by ciphertext                                                        |
| 7       | 7     | `devices`; sessions and contacts keyed by user and device                                                                      |

Each step gets a test that opens a stored copy of the version before it.

### Vault and backup

An optional passphrase protects data at rest:

- A random AES-256 vault key encrypts message text, names and files. A key made from the passphrase wraps the vault key.
- Passphrase to key: **PBKDF2-SHA-256 with at least 600,000 rounds**, from Web Crypto. Argon2id resists guessing better, but
  needs WebAssembly, which would require loosening the security policy with `wasm-unsafe-eval`. It is worth revisiting if
  the gate before phase 7 brings WebAssembly in anyway.
- Unlocking with a passkey (the WebAuthn PRF extension) can come later. Support still depends on browser, system and
  password manager, so it can only be an addition.
- IndexedDB ends a transaction when code waits for Web Crypto. Text therefore has to be encrypted **before** a transaction
  starts and decrypted after it ends. `saveReceived` and `addOutgoing` need this change, without splitting
  the transaction that saves state and message together.

**What the vault cannot do:** private keys are non-extractable `CryptoKey` objects, so they cannot be wrapped by the
vault key. Someone who copies the browser's files may still be able to use them. The vault protects history, not identity.

**Backup** is a file the user downloads: history, contacts and verified marks, encrypted with a random 128-bit
recovery code shown once. It holds no private keys and no ratchet state. Restoring old ratchet state could use a message key
twice, and exporting identity keys would mean giving up non-extractable keys, a founding rule of this project.
The price: losing all devices means a new identity, and contacts see a key change. Phase 7 reduces this with more devices.

### Files

- Each file gets a random AES-256-GCM key, used once. Key, size, type, name and SHA-256 hash travel inside the encrypted
  message. The server gets a random ID and padded ciphertext.
- Up to 25 MB, encrypted whole. Larger files need a chunked format, which is left out until someone needs it.
- Only JPEG, PNG, WebP and GIF are displayed, from `blob:` addresses. The policy gains `blob:` for images only. SVG and HTML are
  never displayed, only downloaded.
- Photos are drawn again on a canvas before sending, which removes location data.
- The server stores files on disk, not in SQLite, with a quota for each user and automatic deletion.

### Security Centre

Shows only facts the app has checked:

| Section      | Source                                                                                                  |
| ------------ | ------------------------------------------------------------------------------------------------------- |
| Logins       | `GET /api/sessions`: created, last used, and which one is this. No IP address or browser name is stored |
| Devices      | Phase 7                                                                                                 |
| Verification | Contacts by state: verified, not compared, keys changed                                                 |
| Key history  | Local `events`: key changes, prekeys replaced, prekeys low, sessions started                            |
| Notices      | Missing messages, key changes, a login from another place                                               |
| Limits       | What this app cannot protect against, starting with A7                                                  |

There is deliberately no "security score". A number would suggest a certainty that the app does not have.

### Key lifecycle

- The signed prekey is replaced every 7 days. The old private key is kept for 30 days, for messages on their way.
- A new signature label covers key ID, creation time and key. Clients refuse prekeys that are too old. Because
  clocks differ, the limit is generous (45 days).
- The server tells the client its remaining prekeys on connection and when they run low, which replaces guessing (A4).
- Sessions: at most 5 for each contact, and skipped keys are removed after 30 days.

### Multi-device

**Update, 25 December 2026.** Worked out in [MULTIDEVICE_ARCHITECTURE.md](MULTIDEVICE_ARCHITECTURE.md), where it differs: the **old** device shows the code, and there is an optional recovery key.

The user's first device keeps its keys, and its signing key becomes the **account key**. It signs a numbered device
list, and each entry contains one device's own identity keys. Every device has its own prekeys and sessions.

```mermaid
sequenceDiagram
  participant N as New device
  participant P as First device
  participant S as Server
  participant C as Contact
  N->>N: Creates its own keys
  N-->>P: QR code or typed code: public keys and a random value
  Note over P: Shows both devices' code. The user confirms
  P->>P: Signs device list number n+1
  P->>S: Uploads the signed list
  P->>N: Sends history, encrypted (optional)
  C->>S: Asks for the device list
  Note over C: Checks the signature and that n did not go down
  C->>S: One encrypted copy for each device
```

- **Private keys never move between devices.**
- **The safety number stays the same**, because it is still made from the first device's keys. Verified contacts stay
  verified. Adding a device is shown to contacts, but does not block sending.
- Removing a device means a new list without it. Contacts stop encrypting for it. It keeps what it already had.
- Losing the first device means a new identity. A recovery key could avoid that, but it would be an extractable private
  key, so it needs its own decision.
- **Main risk: being tricked into linking an attacker's device.** Linking therefore starts from the first device's settings,
  needs a typed confirmation, and is announced on all devices.
- Message format 4 adds sender and recipient device IDs to the authenticated header.

### Groups

First version: up to 20 members, each message sent separately through the existing one-to-one sessions. This needs no new
cryptography and keeps the ratchet's protection. The cost grows with members times devices, which is acceptable at this
size. Group changes are signed, numbered messages from an admin; conflicting changes are settled by the seniority of the admin, then by hash.
**Built**, and described in [PROTOCOL.md](PROTOCOL.md#groups).
The server is not told about groups, but it can guess them from the timing. Sender keys or MLS (RFC 9420) would
be needed for large groups, and only from a reviewed library.

### Key transparency

The IETF work on this is still a draft
([protocol draft 06](https://datatracker.ietf.org/doc/draft-ietf-keytrans-protocol/), November 2026), and it only works if someone other
than the operator watches the log. A log checked only by its own server proves nothing. So:

- **Phase 3:** each client regularly checks that the server still offers the user's own keys. This is honest and cheap, but a
  server that lies selectively can still avoid it.
- **Phase 8:** the Security Lab demonstrates an append-only log and how split views are discovered.
- **Not planned:** a production claim of key transparency.

### Server API

All additions keep strict validation. Existing endpoints stay until every open page has been reloaded.

| Phase | Endpoint or message                                     | Purpose                                                     |
| ----- | ------------------------------------------------------- | ----------------------------------------------------------- |
| 0     | WebSocket `prekeys { remaining }`                       | Tells the client its real supply                            |
| 2     | `GET /metrics` on a separate local port                 | Monitoring                                                  |
| 3     | `PUT /api/signed-prekey`                                | Rotation                                                    |
| 3     | `GET /api/sessions`, `DELETE /api/sessions/:id`         | See and end logins                                          |
| 3     | `GET /api/users/:username/identity`                     | Checks keys without using a prekey                          |
| 3     | `DELETE /api/account`                                   | Needs a newly signed challenge. The username stays reserved |
| 4     | `PUT` and `DELETE /api/blocks/:username`                | Server refuses messages from blocked users                  |
| 5     | `POST /api/files`, `GET /api/files/:id`                 | Encrypted files, with quota                                 |
| 7     | `GET` and `PUT /api/devices`, `/bundle` for each device | Signed device list. `send` and `ack` name a device          |

The block list tells the server who blocked whom. The alternative, blocking only in the app, hides that but lets
the sender fill the queue. The recommendation is to do it on the server and document it.

### Server database

`PRAGMA user_version` with numbered steps in one transaction each (A14). Foreign keys gain `ON DELETE` rules.

```sql
-- Phase 2
CREATE INDEX messages_by_age ON messages (queued_at);

-- Phase 3
ALTER TABLE sessions ADD COLUMN public_id TEXT;
ALTER TABLE sessions ADD COLUMN created_at INTEGER;
ALTER TABLE sessions ADD COLUMN last_used_at INTEGER; -- Rounded to the hour
ALTER TABLE users ADD COLUMN signed_prekey_created_at INTEGER;
ALTER TABLE users ADD COLUMN deleted_at INTEGER;

-- Phase 4
CREATE TABLE blocks (
  user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  blocked_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, blocked_id)
) STRICT;

-- Phase 5
CREATE TABLE files (
  id          TEXT    PRIMARY KEY, -- 32 random bytes
  owner_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  size        INTEGER NOT NULL,
  uploaded_at INTEGER NOT NULL
) STRICT;

-- Phase 7
CREATE TABLE devices (
  id                      INTEGER PRIMARY KEY,
  user_id                 INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  device_number           INTEGER NOT NULL,
  identity_key            BLOB    NOT NULL,
  identity_key_signature  BLOB    NOT NULL,
  signing_key             BLOB    NOT NULL,
  signed_prekey_id        INTEGER NOT NULL,
  signed_prekey           BLOB    NOT NULL,
  signed_prekey_signature BLOB    NOT NULL,
  signed_prekey_created_at INTEGER NOT NULL,
  UNIQUE (user_id, device_number)
) STRICT;
CREATE TABLE device_lists (
  user_id   INTEGER PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  version   INTEGER NOT NULL,
  list      BLOB    NOT NULL,
  signature BLOB    NOT NULL
) STRICT;
-- one_time_prekeys, sessions and messages are rebuilt to point to a device.
-- Existing rows become device 1.
```

SQLite stays. It fits one server, and nothing here needs several. Blocking calls become a problem before size
does, so phase 2 measures them.

## 6. Reviewed protocol libraries

Checked on 23 December 2026 in the npm registry and the projects' repositories.

| Library                                                                                                           | License    | Browser               | Review                                                                                                                                                                                                                                                                         | Fit                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------- | ---------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| [libsignal](https://github.com/signalapp/libsignal) 0.110.0                                                       | AGPL-3.0   | No. Node, Java, Swift | Used by Signal                                                                                                                                                                                                                                                                 | Ruled out: no browser build, "Use outside of Signal is unsupported", and AGPL would affect this MIT project                |
| [matrix-sdk-crypto-wasm](https://github.com/matrix-org/matrix-rust-sdk-crypto-wasm) 19.3.1, with vodozemac 0.12.0 | Apache-2.0 | Yes                   | vodozemac had [one audit in 2022](https://leastauthority.com/blog/audit-of-matrix-vodozemac/). Issues were [reported and partly disputed in February 2026](https://matrix.org/blog/2026/02/analysis-of-reported-issues-in-vodozemac/). Several low and medium advisories since | **Best candidate.** Covers devices, groups and verification, but expects Matrix-style server requests. About 6 MB unpacked |
| [OpenMLS](https://github.com/openmls/openmls) 0.10.0                                                              | MIT        | Builds, not supported | An audit by SRLabs with eight findings, one high, is [reported second-hand](https://hackernews-dynamic.seasondane.workers.dev/news/48291825); the original report was not found. Advisories in October 2026, one high                                                          | Good for groups. Its WebAssembly package is not published, so this project would maintain its own build                    |
| [ts-mls](https://github.com/LukaJCB/ts-mls) 2.0.0                                                                 | MIT        | Yes                   | States that it has had no formal audit                                                                                                                                                                                                                                         | Easy to use, but no better reviewed than the present code                                                                  |
| [core-crypto](https://www.npmjs.com/package/@wireapp/core-crypto) 12.0.0                                          | GPL-3.0    | Yes                   | Not examined                                                                                                                                                                                                                                                                   | Ruled out unless the project changes its license                                                                           |

**A reviewed library does not make the app reviewed.** The way it is used, the key directory, storage and the page itself
would still need a review.

**Update, 25 December 2026.** The [decision paper](MULTIDEVICE_CRYPTO_DECISION.md) looked at these again. New since this table: five critical advisories for the Matrix SDK on 17 December,
the original announcement of the OpenMLS audit, and ten advisories for ts-mls.

### The gate before phase 7

A small trial on a separate branch, not merged: two accounts exchange messages with matrix-sdk-crypto-wasm through this server.
It answers four questions: how much server API is needed, what WebAssembly does to the security policy, what happens to
load time, and whether the lab can still show the inner workings.

- **Path A, keep the own protocol.** Best for learning and for the lab. AEGIS stays labelled as educational.
- **Path B, move the chat to the library.** The own protocol lives on in the Security Lab. Existing sessions end and
  identities change, so every contact has to be verified again.

Recommendation: **A for a portfolio or final-year project, B if real people are ever meant to rely on it.**
Running both side by side in the chat is not recommended, because it doubles what can go wrong.

## 7. Threat model changes

To be added to [THREAT_MODEL.md](THREAT_MODEL.md) in phase 0, because they are true today: A3, A4, A8 (prekey ID), A9, A10
and A16. Later phases add:

| Phase | New risk                                                 | Answer                                                               | What remains                                                |
| ----- | -------------------------------------------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------- |
| 2     | Trusting a proxy's address header lets clients lie       | Off by default, only from a configured proxy                         | A wrong setting weakens the limits                          |
| 3     | A stolen login ends the others or deletes the account    | Deleting needs a new signature                                       | Malware on the device can sign                              |
| 4     | Reactions, names and reply quotes as ways to deceive     | Strict checks, username always shown, quotes taken from our own copy | Similar-looking usernames                                   |
| 4     | Notifications show text on the lock screen               | Text hidden unless the user chooses otherwise                        |                                                             |
| 5     | Harmful files, and harmful content the server cannot see | Few displayed types, download only for the rest                      | The operator cannot check content                           |
| 5     | File size and download time are visible                  | Padding to size steps                                                | Rough size and timing                                       |
| 6     | Guessing the passphrase from a copied browser profile    | 600,000 rounds, minimum length                                       | Weak passphrases. The vault key is in memory while unlocked |
| 6     | A forgotten passphrase                                   | Clear warning, recovery code                                         | Without both, the history is gone                           |
| 7     | An attacker's device is linked by trickery               | Started on the first device, confirmed, announced to all             | A user who confirms anyway                                  |
| 7     | The server hides a new device list                       | Numbers may only go up                                               | The newest list can be held back                            |
| 8     | Groups can be recognised from timing                     | Documented                                                           | Yes                                                         |

## 8. Migration risks

| Risk                                   | Prevention                                                                                                                          |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| **Renaming to AEGIS deletes accounts** | `e2ee-chat:` in IndexedDB, `localStorage` and lock names, and `e2ee-chat/v…` in key labels stay as they are. A test pins them       |
| Upgrade of the browser database fails  | Phase 0 fixes A1. Each version has a test with stored data from the one before                                                      |
| An old tab blocks the upgrade          | Handle `blocking` and `blocked`: the old tab closes its database and asks for a reload                                              |
| New content reaches an old page        | Phase 0 ships tolerance first. Each page sends its version when connecting, and the server asks outdated ones to reload             |
| Messages in format 3 are still waiting | The app keeps **reading** format 3 for at least the retention time (30 days) after it starts **sending** format 4                   |
| The server upgrade fails half-way      | One transaction for each step, and a copy of the database file before the first                                                     |
| Going back to an older release         | Not possible once a database was upgraded. The release notes say so, and the server refuses a newer database instead of damaging it |
| Turning on the vault is interrupted    | Converts in batches and records progress. Both forms stay readable until it is done                                                 |

## 9. Dependencies

| Package                                           | Phase | Kind        | Reason                              |
| ------------------------------------------------- | ----- | ----------- | ----------------------------------- |
| `@axe-core/playwright` (MPL-2.0)                  | 1     | Development | Automatic accessibility checks      |
| `@matrix-org/matrix-sdk-crypto-wasm` (Apache-2.0) | Gate  | Trial only  | Production only if path B is chosen |

Phases 0 to 6 need **no new production dependency**. Deliberately not added: a component library, a state library, an animation
library, an ORM, Redis, a logging framework, and an Argon2 package.

## 10. Phases

Sizes are relative: S, M, L, XL. Every phase also updates the documents and tests, and passes lint, types, build and all tests.

### Phase 0: Foundations (M), done

Two things turned out simpler than planned. Missing messages are counted from the ratchet's stored keys, so there is no `gaps` store,
and the browser database stays at version 2 until phase 3. The random-input tests need no library.
Copying the server database before an upgrade waits for the first upgrade that changes existing tables. Added while building: one user
gets at most 10 one-time prekeys of another per hour, because refilling would otherwise let an attacker fill the owner's storage.

Fixes what would break or mislead later work: A1 to A5, A9 (document), A14, A17, A18, A23, U1, U2.

Done when:

- A stored version 2 database opens after an upgrade with account, sessions and history intact, also with an old tab open.
- An unknown content type is saved, shown as unsupported, and the next message still opens.
- A sender name that is not a valid username is refused and creates no conversation.
- After all prekeys are used up, an online client uploads more without logging in again.
- When a message is held back, the conversation says so, and the notice disappears if the message arrives late.
- The header claims "for ben only" only after the numbers were compared, and accepting new keys needs a second step.
- Random input never crashes the parsers.

### Phase 1: Design system and messaging UI (L), done

AEGIS name and look, tokens, three-column layout, settings page, U3 to U11, sending again, deleting a chat locally.

The name changed only where people see it. Deleting a chat keeps the keys and the verification, because the other user still has the
session. Measured in Chrome with 5,001 messages shown: drawing a new message takes about 21 ms (28 ms before), showing them all takes
5.7 s for 50 presses of "Show earlier messages" (7.8 s before), and scrolling stays at 60 frames per second, as before.

Done when: the brief's main flows work by keyboard and at 320 px, axe finds no serious problem on any screen in both themes, every
control does something, and 5,000 messages in one chat stay smooth (measured before and after).

### Phase 2: Server hardening (M), done

A12, A13, A15, A21, A22. Proxy setting, account-based limits, total quota, retention, graceful shutdown, metrics without
names, Compose example with HTTPS. CI: Dependabot, code scanning, image scan, Firefox and WebKit browser tests.

Done when: two users behind one proxy have separate limits, messages expire after the set time and the sender's own app marks them as not delivered, a load test with documented
numbers exists, and a test proves that metrics and logs contain no usernames.

All of that is met. The numbers are in the [README](../README.md#how-much-it-can-carry). The HTTPS example and the new jobs on GitHub have not run yet, and branch protection is a setting
that only the owner can change.

### Phase 3: Key lifecycle and Security Centre (L), done

A8, A10, A16, A19, own-key check.

Built together with phase 6, and described in [PHASE_3_SECURITY_PLAN.md](PHASE_3_SECURITY_PLAN.md). The own-key check came last. It also reports a swapped
signing key, which makes the login fail.

Done when: prekeys rotate, and messages made with the previous one still open; an outdated signed prekey is refused; ending another login
closes its connection at once; deleting an account removes its data from the server; every value in the Security Centre comes from real state.

### Phase 4: Richer messaging (L), mostly done

Replies, reactions, deleting, disappearing messages, display names, message requests, blocking (A11), padding (A20), local
search, notifications while a tab is open.

Built: all of this except **padding**. Disappearing messages came with phase 5. Also built, though not in this plan: editing, forwarding, pinning, read receipts, typing
signals, archiving, muting, and the groups of phase 8. Local search reads all messages of the device, without an index.

Notifications with the browser closed need a push service run by Google, Mozilla or Apple, which would learn when each user gets
messages. That is left out and would need its own decision.

Done when: every new type is tested against hostile input, expired text is gone from IndexedDB, blocked users cannot fill the queue, and
search never contacts the server.

### Phase 5: Files (L), done

Done when: tests show that the server stores no readable file, name or type; changed files are refused; SVG and HTML are never displayed; location
data is removed from photos; quotas hold.

All of that is met, see [PHASE_5_REPORT.md](PHASE_5_REPORT.md). Different from the design in section 5: sound and video are shown too, so the policy allows `blob:` for media as well.

### Phase 6: Vault and backup (L), done

A6, app lock, encrypted backup and restore.

Done when: with the vault on, a search of the raw database finds no message text or display name; a wrong passphrase reveals nothing; a crash
during conversion loses nothing; a backup contains no private key or ratchet state.

### Gate: choose the protocol path

See section 6. Needs a decision before phase 7.

### Phase 7: Multi-device (XL)

A24, device list, linking, removal, message format 4.

Done when: private keys never leave their device; an unsigned, older or changed device list is refused; a removed device can read
nothing sent afterwards; format 3 messages still open; safety numbers of existing contacts are unchanged.

### Phase 8: Groups, Security Lab and release (XL), groups and attacks done

Groups up to 20 members are built, and so are eight attacks in the lab ([report](PHASE_6_REPORT.md)). The demonstration of a key log is built, too ([more](KEY_TRANSPARENCY_LAB.md)).
Version 2.0 with software bill of materials, signed image and a published hash of the page's files.

The lab must stay isolated, so gap detection has to live in `packages/crypto`, where both the app and the lab can use it. Lab parts do
not depend on groups and can be built any time after phase 0.

Done when: a removed member cannot read later messages, conflicting changes end the same way on every device, and each lab attack runs
real project code and also shows an attack that succeeds.

**A7 stays open even then.** The realistic answer is an app that is not loaded from the server on each visit, such as a signed browser extension
or desktop app. That would be a product of its own.

## 11. Issue list

Order of work. P0 blocks everything after it, P1 is needed for the vision, P2 improves it.

| #   | Priority | Issue                                                                | Finding             | Phase | Size | Depends on    |
| --- | -------- | -------------------------------------------------------------------- | ------------------- | ----- | ---- | ------------- |
| 1   | Done     | Make browser database upgrades repeatable, and handle old tabs       | A1                  | 0     | S    |               |
| 2   | Done     | Keep unknown content types instead of failing                        | A2                  | 0     | S    | 1             |
| 3   | Done     | Check everything that arrives from the server                        | A3, A17             | 0     | S    |               |
| 4   | Done     | Server reports remaining prekeys, client refills while online        | A4                  | 0     | S    |               |
| 5   | Done     | Detect and show missing messages                                     | A5                  | 0     | M    | 1             |
| 6   | Done     | Honest header, and a second step for accepting keys                  | U1, U2              | 0     | S    |               |
| 7   | Done     | Server database migrations                                           | A14                 | 0     | S    |               |
| 8   | Done     | Random-input tests for parsers                                       |                     | 0     | S    | 2, 3          |
| 9   | Done     | Add the new findings to the threat model                             | A3, A4, A8–A10, A16 | 0     | S    |               |
| 10  | Done     | Clear drafts with the account, and repair the secrets check          | A18, A23            | 0     | S    |               |
| 11  | Done     | Design tokens and component styles, AEGIS name                       |                     | 1     | M    | 6             |
| 12  | Done     | Three-column layout and settings page                                | U9                  | 1     | M    | 11            |
| 13  | Done     | Remaining interface findings                                         | U3–U8, U10          | 1     | M    | 11            |
| 14  | Done     | Load only what changed                                               | U11                 | 1     | M    | 11            |
| 15  | Done     | Automatic accessibility tests                                        |                     | 1     | S    | 11            |
| 16  | Done     | Limits that work behind a proxy                                      | A12, A21, A22       | 2     | M    |               |
| 17  | Done     | Retention and total quotas                                           | A13                 | 2     | M    | 2, 7          |
| 18  | Done     | Shutdown, metrics, lock time and load test                           | A15                 | 2     | M    |               |
| 19  | Done     | CI: scans, Dependabot, Firefox and WebKit. Branch protection is open |                     | 2     | S    |               |
| 20  | Done     | Rotate signed prekeys with a dated signature                         | A8                  | 3     | M    | 1, 7          |
| 21  | Done     | List and end logins, delete the account                              | A10                 | 3     | M    | 7             |
| 22  | Done     | Limit sessions and skipped keys                                      | A16, A19            | 3     | S    | 1             |
| 23  | Done     | Security Centre                                                      |                     | 3     | L    | 5, 12, 20, 21 |
| 24  | Done     | Regular check of the user's own keys                                 | A9                  | 3     | S    | 20            |
| 25  | Done     | Replies, reactions, deleting                                         |                     | 4     | M    | 2, 12         |
| 26  | Done     | Message requests and blocking                                        | A11                 | 4     | M    | 7, 12         |
| 27  | Done     | Disappearing messages                                                |                     | 4     | M    | 25            |
| 28  | P2       | Padding. Search, display names and notifications are done            | A20                 | 4     | M    | 25            |
| 29  | Done     | Encrypted files                                                      |                     | 5     | L    | 2, 17         |
| 30  | Done     | Vault with passphrase and lock                                       | A6                  | 6     | L    | 1, 23         |
| 31  | Done     | Encrypted backup and restore                                         |                     | 6     | M    | 30            |
| 32  | P1       | Library trial and decision                                           |                     | Gate  | M    | 20            |
| 33  | P1       | Device list, format 4, delivery for each device                      | A24                 | 7     | XL   | 20, 21, 32    |
| 34  | P1       | Linking and removing devices                                         |                     | 7     | L    | 23, 33        |
| 35  | P1       | Lab: malicious server, prekey exhaustion, suppression                |                     | 8     | M    | 4, 5          |
| 36  | Done     | Small groups, for one device per user                                |                     | 8     | XL   | 26            |
| 37  | P2       | Lab: key log demonstration                                           |                     | 8     | M    | 35            |
| 38  | P1       | Release 2.0 with verifiable build                                    | A7 (partly)         | 8     | M    | All P1        |

Phase 0 can be done in the order from 1 to 10. These are not GitHub issues yet.

## 12. Acceptance criteria for the whole project

| Criterion from the brief          | How it is proven                                                                                              |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Existing functions keep working   | The 163 existing tests stay. A changed expectation needs a reason in the commit                               |
| No plaintext reaches the server   | A test searches the database, files, logs and all requests for known text, extended for each new content type |
| No private keys are sent          | The existing test of stored keys and requests, extended for prekey rotation, backup and devices               |
| Critical borders have tests       | ESLint rules for the module borders, plus attack tests for each row in section 7                              |
| Every control works               | Each button and input is used by at least one browser test                                                    |
| Lint, types, build and tests pass | CI, with branch protection from phase 2                                                                       |
| No serious open issue is hidden   | The threat model lists every open finding. The Security Centre links to it. A7 stays listed                   |
| Polished, responsive, deployable  | Phase 1 criteria, and a deployment behind HTTPS in phase 2                                                    |
