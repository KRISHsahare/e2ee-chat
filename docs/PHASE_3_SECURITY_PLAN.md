# Phase 3: security infrastructure

> **This is an educational project and has not been audited.** Nothing here makes it safe for real secrets. That needs an
> independent review, which has not happened.

Sections 1 to 4 were written before any code of phase 3. Section 5 has the results. It lists every known limitation, puts them in order, and describes each of the
ten features: the threat, the design, the tests, and what stays unsolved. The numbers A1 to A24 come from the
[audit in the master plan](AEGIS_MASTER_PLAN.md#4-audit-findings).

## 1. Limitations found, in order of priority

Priority weighs how much an attacker gains against how easy the attack is. **P1** and **P2** are fixed in this phase.

| Priority | Limitation                                                                                                                                     | Who can use it                       | Answer                                                                                    |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------- |
| **P1**   | A6. Messages, contacts, groups and the outbox are readable in the browser's files                                                              | Someone who copies or opens the disk | Feature 1                                                                                 |
| **P1**   | Anyone at an unattended browser can read and write as the user                                                                                 | A person nearby                      | Feature 10                                                                                |
| **P1**   | A8. The signed prekey is never replaced. Its signature covers neither ID nor date, so an old one, or a wrong ID, cannot be recognised          | A dishonest server, a key thief      | Features 2, 3                                                                             |
| **P1**   | A10. Accounts and logins cannot be ended, and the user cannot see them                                                                         | Someone with a stolen cookie         | Features 7, 10                                                                            |
| **P2**   | A first message sent without a one-time prekey could be replayed as a new session, once its first session is gone (X3DH specification, 4.2)    | A dishonest server                   | Feature 4                                                                                 |
| **P2**   | A16. A contact can open unlimited sessions                                                                                                     | A contact                            | Feature 2                                                                                 |
| **P2**   | A19. Keys of skipped messages never expire                                                                                                     | A key thief                          | Feature 2                                                                                 |
| **P2**   | Withheld messages are only noticed when a later one arrives. The sender is not warned at all. Late messages look as if they were written last  | A dishonest server                   | Feature 5                                                                                 |
| **P2**   | Users compare 60 digits by eye, and nothing records when. Nobody sees which contacts were never compared                                       | A dishonest server                   | Feature 6                                                                                 |
| **P2**   | A9. The app does not say when a chat starts without a one-time prekey                                                                          | A dishonest server                   | Features 3, 8                                                                             |
| **P2**   | Security events leave no trace. A key change that was accepted cannot be looked up later                                                       | Everyone above                       | Features 7, 8                                                                             |
| **P2**   | There is no backup, so losing the browser's data loses everything                                                                              | Accidents                            | Feature 9                                                                                 |
| P3       | A12, A13, A15, A21, A22. Limits per IP address behind a proxy, storage without a total, a blocking database, guessable usernames, slow limiter | Someone with many accounts           | Not in this phase. They concern availability and metadata, and belong to server hardening |
| P3       | A20. The length of messages is visible                                                                                                         | The server, the network              | Not in this phase. Padding changes the message format                                     |
| P3       | The identity key is never replaced                                                                                                             | A key thief                          | Not in this phase. A new identity is a new account until there are linked devices         |
| Accepted | A7. The server delivers the page, so a hacked server can deliver a harmful one                                                                 | A dishonest server                   | Cannot be solved by a web page alone                                                      |
| Accepted | A24. One device for each account                                                                                                               |                                      | Phase 7 of the master plan                                                                |

## 2. Established implementations that were checked

The brief asks for this before the protocol is changed. The libraries are compared in
[section 6 of the master plan](AEGIS_MASTER_PLAN.md#6-reviewed-protocol-libraries).

| Question                                 | Source                                                                                    | Result                                                                                                                                               |
| ---------------------------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Replace the protocol with a library?     | libsignal, vodozemac, OpenMLS, ts-mls                                                     | Not now. libsignal has no browser build. vodozemac is the best candidate, but needs WebAssembly, another server API, and new identities for everyone |
| How often to replace the signed prekey?  | [X3DH specification](https://signal.org/docs/specifications/x3dh/), sections 3.2 and 4.7  | Once a week to once a month. Keep the old private key for a while, then delete it                                                                    |
| How to stop replayed first messages?     | The same, section 4.2                                                                     | Remember what was seen, and replace signed prekeys                                                                                                   |
| Passphrase to key                        | [OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) | Argon2id first. PBKDF2-HMAC-SHA-256 with 600,000 rounds where it is not available. Web Crypto only has PBKDF2                                        |
| Web Crypto inside a database transaction | [Dexie's `waitFor`](https://dexie.org/docs/Dexie/Dexie.waitFor%28%29)                     | A transaction stays open while it has requests, so short encryption steps can be done inside it                                                      |

**No new algorithm and no new dependency.** Everything uses what the browser provides: AES-256-GCM, PBKDF2, HKDF, ECDSA and AES-GCM key
wrapping. Argon2id would need WebAssembly and a weaker page policy (`wasm-unsafe-eval`), which would weaken the
defence against injected scripts to improve the defence against a stolen disk.

The format of messages stays the same (version 3). Only the prekey's signature gets a new form, with a label of its own.

## 3. The ten features

### 1. Encrypted local storage

- **Threat:** someone copies the browser's profile, or finds the disk.
- **Design:** optional, because a forgotten passphrase loses the history. A random AES-256 key (the vault key) encrypts whole records with
  AES-256-GCM. A key made from the passphrase with PBKDF2-SHA-256 (600,000 rounds, random salt) wraps the vault key, so a new
  passphrase does not mean encrypting everything again. The name of the store and the record's key are authenticated, so records cannot be
  swapped. Encrypted are messages, chats, contacts, people, groups, settings, the outbox and the security log. Turning it on works in
  batches and can continue after a crash. Once it is on, a record that is not encrypted is refused.
- **Tests:** nothing readable in the raw database; wrong passphrase; changed, swapped and plain records; a crash in the middle; all old tests again with the vault on.
- **Remains:** private keys, sessions, usernames as record keys, IDs and counts are not covered. Keys are non-extractable, so nothing can
  wrap them. A copied profile may still allow someone to act as the user. Weak passphrases can be guessed. The browser or disk
  may keep old copies from before.

### 2. Key lifecycle

- **Threat:** keys that stay longer than needed help whoever steals them later.
- **Design:** each kind of key gets an end. Signed prekeys: replaced after 7 days, deleted 30 days after that. Keys of skipped messages: 30 days. Sessions: at most 5
  for each contact, and the one in use is never removed. One-time prekeys: deleted when used, as before.
- **Tests:** a message for the previous prekey opens, one for a deleted prekey does not; the sixth session; expired skipped keys.
- **Remains:** the identity key lives as long as the account. Deleted from the database does not prove erased from the disk.

### 3. Key rotation and prekey replenishment

- **Threat:** the server hands out an old, genuine prekey whose private key was stolen, or changes its ID.
- **Design:** a new signature covers ID, creation time and key, under a new label. The sender refuses a prekey older than 45 days, or with a lower ID
  than one already seen from this contact. Prekeys with the old signature are accepted only from contacts that never used the new one. Private
  keys are saved before the public ones are uploaded, and an interrupted upload is repeated at the next login. One-time prekeys are refilled as before, and starting without one is recorded.
- **Tests:** changed ID, date and key; an older prekey; a removed date; an upload that failed; an old client.
- **Remains:** for a first contact there is nothing to compare with, so the server can offer the old form or any prekey younger than 45 days. It can still claim
  that no one-time prekeys are left. Someone away for more than 45 days gets messages only after they return.

### 4. Replay protection

- **Threat:** the server delivers a genuine message again.
- **Design:** already there: a used message key is gone, and IDs of handled messages are remembered. New: IDs of removed sessions are remembered as long as a
  prekey from their time exists, so their first message cannot open them again.
- **Tests:** every recorded message again, after deleting the chat and after its session was removed.
- **Remains:** a repeated message costs a little work, and may show up as unreadable if its ID was never handled.

### 5. Order and gaps

- **Threat:** the server drops, delays or reorders messages.
- **Design:** counters in the authenticated header show gaps, as before. New: a message that arrives after later ones says so; the count of missing
  messages survives when their keys expire; the sender is told when a later message was confirmed and an earlier one was not.
- **Tests:** drop, delay, swap, drop at the end, with the real server's database changed by hand.
- **Remains:** a server that holds back **everything** looks the same as a contact who is offline. No protocol can tell these apart
  without another channel.

### 6. Contact verification

- **Threat:** the server swapped keys from the start, and nobody noticed.
- **Design:** the app compares the numbers: the user pastes or types what the contact reads out, and a mismatch gives a warning and is recorded. The date is
  kept, and the security page lists who was never compared. A changed key says whether the old one had been compared.
- **Tests:** right, wrong, incomplete and differently spaced numbers; a swapped key.
- **Remains:** it only helps users who do it over another channel. There is no camera scan: the browser's code reader does not exist on most
  computers, and a library for it would be a new dependency that sees the camera.

### 7. Device and session monitoring

- **Threat:** someone uses a stolen cookie or copied keys.
- **Design:** the server lists the account's logins (created, last used, connected) without IP address or browser name. The user can end one or all others, which
  closes their connections at once. The app compares the list with its own logins, and reports others.
- **Tests:** a foreign login appears and can be ended; nobody can see or end the logins of another user.
- **Remains:** a dishonest server can hide a login. Someone who copied the **keys** can simply log in again. Then only deleting the account helps.

### 8. Security notifications

- **Threat:** an attack goes unnoticed, or a warning is missed.
- **Design:** a log on this device, at most 500 entries, with the important ones marked until they were seen. They also appear as a
  notification in the page, which cannot be turned off. No score: a number would claim a certainty the app does not have.
- **Tests:** each event comes from the real cause and only once; the log is encrypted with the vault.
- **Remains:** only while the page is open. A script in the page, or someone with the unlocked browser, can change the log.

### 9. Backup and recovery

- **Threat:** the browser's data is lost; the backup file is stolen.
- **Design:** a file the user downloads, with messages, contacts and groups, encrypted with AES-256-GCM. The key comes from a random 160-bit
  recovery code through HKDF. The code is shown once and stored nowhere. **No private keys and no session state** are in it: old
  ratchet state could use a message key twice. It can be read into any account, and only adds chats that are not there yet.
- **Tests:** no key and no readable text in the file; a wrong code; every changed byte; a cut file; hostile content; reading it twice.
- **Remains:** losing the browser's data still means a new account with new keys and a new name. Verified marks are not restored into another account,
  because the safety number is different there. Groups come back as history only.

### 10. Protection against unauthorised access

- **Threat:** an unattended browser; a stolen cookie.
- **Design, browser:** with a passphrase, the app locks on request, after a chosen time without use, and with every reload. Locking disconnects, logs out and forgets the vault key.
  Failed attempts are counted and shown after unlocking.
- **Design, server:** each login replaces the one before in the same browser. Logins end after 24 hours, or after 2 hours without use. Deleting the account needs a new
  signature with a label of its own, so a cookie is not enough. Deleted usernames are never given out again, or somebody else could take the place of a known contact.
- **Tests:** an old cookie, an unused login, a signature made for another purpose, a used challenge.
- **Remains:** the lock protects the screen and the history. Someone with developer tools and the locked browser can still use the private keys
  to log in as the user. Malware on an unlocked device can do everything.

## 4. Order of work

1. Server: logins, prekey rotation, deleting accounts (database version 3).
2. Crypto package: new prekey signature, vault key, backup key. Test vectors where official ones exist.
3. Client: encrypted records first, because everything else is stored through them. Then lifecycle, replays, gaps, the log and the backup.
4. Pages: lock screen, security page, comparing numbers.
5. Adversarial tests, all existing tests, a look at every new screen.
6. Threat model, protocol, API and this document, with the results.

Data from before is kept: both databases get one new step, and a test opens the previous version.

## 5. Results

All ten features are built. Every test below runs the real client against the real server, unless it says otherwise. The tests of the
chat client, messaging and security run a second time with a passphrase set.

| Feature              | Where                                                                 | Tests that attack it                                                                                                                                                                                    |
| -------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Encrypted storage | `packages/crypto/src/vault.ts`, `client/sealed.ts`, `client/vault.ts` | The raw database is searched for readable text. Records are changed, swapped and slipped in. A crash in the middle of turning it on and off. The key derivation is checked with the numbers of RFC 7914 |
| 2. Key lifecycle     | `client/lifecycle.ts`, `ratchet.ts`                                   | Time is moved forward: an expired prekey and an expired skipped key open nothing. A sixth session ends another                                                                                          |
| 3. Rotation          | `handshake.ts`, `http-api.ts`                                         | The server's database gets a changed ID, date and key, an older prekey, and one without a date. An upload that fails                                                                                    |
| 4. Replay            | `client/key-store.ts`, `client/lifecycle.ts`                          | A first message is delivered again after its session ended                                                                                                                                              |
| 5. Order and gaps    | `client/chat-client.ts`                                               | Messages are taken out of the server's queue, delayed and swapped                                                                                                                                       |
| 6. Verification      | `ui/SafetyNumber.tsx`                                                 | A wrong, short, and differently written number. A swapped key                                                                                                                                           |
| 7. Logins            | `store.ts`, `ui/Security.tsx`                                         | Someone with the copied keys logs in. A user tries to see and end another user's logins                                                                                                                 |
| 8. Events            | `ui/Notices.tsx`, `ui/texts.ts`                                       | Each event comes from its real cause, and an event that was not seen is not repeated                                                                                                                    |
| 9. Backup            | `packages/crypto/src/backup.ts`, `client/backup.ts`                   | Every byte changed, a cut file, a wrong code, hostile content, private keys searched for                                                                                                                |
| 10. Access           | `client/vault.ts`, `ui/auto-lock.ts`, `store.ts`                      | Deleting an account with only a cookie, with a signature for something else, and with a used challenge. An unused login. A second tab                                                                   |

The files are [security.test.ts](../apps/web/test/security.test.ts), [account.test.ts](../apps/server/test/account.test.ts),
[security.e2e.ts](../apps/web/e2e/security.e2e.ts) in a real Chrome, and the tests beside the crypto code.

### What changed from the plan

- The recovery code has 160 random bits, not 128, because 32 characters are as easy to write in groups as 26.
- Deleting an account asks the server first. If that fails, the user can delete the browser's copy alone. Before, only the copy was ever deleted.
- The server database is at version 3, and the browser database at its next version too. Everybody is logged in again once, automatically.

### Added afterwards

The master plan had one more item for this phase: the app compares the keys that the server gives others with its own, see
[PROTOCOL.md](PROTOCOL.md#checking-our-own-keys). The tests change each of the public keys, signatures and dates in the server's database.

### What it costs

- A message needs as many writes to the disk as before.
- Unlocking takes noticeable time, because 600,000 rounds are meant to.

### Not tested

- **No independent review.** The authors wrote the attacks, so they only cover what the authors thought of.
- Firefox, Safari, real phones and screen readers.
- Behaviour over real weeks. The tests move the clock.
