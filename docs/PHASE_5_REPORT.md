# Phase 5: files, voice messages, timers, privacy and groups

23 December 2026. It covers the owner's phase 5 and is based on the code after server hardening.

> AEGIS is an educational project. Nobody independent has reviewed it, and this report does not replace that.

## 1. Before the work

Two documents that the request names did not exist: a report on phase 4, and `AEGIS_PROGRESS.md`. The second one was created now. The work is based on the
[master plan](AEGIS_MASTER_PLAN.md), the [protocol](PROTOCOL.md) and the code. The step before this one was server hardening, which files need because of its limits and its automatic deletion.

**An account still works in one browser only.** Linking several devices is phase 7 of the plan and needs its own decision. "Synchronization across authorized devices" and "test
multiple devices" therefore mean the devices of the different people in a chat.

## 2. What was built

| Module                     | Built                                                                                                                                                                                                          | Not built, or different                |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| 1. Encrypted media         | Photos, videos, sound and documents up to 25 MB, encrypted before the upload. Previews made on the device. Uploads that continue after a break. Limits, expiry and deletion                                    | Larger files. They need another format |
| 2. Voice messages          | Recording with pause, continue and throw away. Playback with a picture of the sound, seeking and speeds of 1, 1.5 and 2. A clear message without permission. 10 minutes at most                                |                                        |
| 3. Messages that disappear | A timer for each chat, with fixed and own times. A sign on each message. Deletion on every device, also after being offline                                                                                    | Several devices of one user            |
| 4. Privacy                 | Hidden names and texts in notifications, hidden previews in the list of chats, being online (off at first), a lock after 1 minute. Read receipts, typing, the lock and the list of logins existed before       |                                        |
| 5. Groups                  | Timers for groups, set by administrators and told to new members. Files for groups. The list of members shows whose keys were compared. Invitations, administrators, removal and signed changes existed before | A new group protocol. See below        |

No new package was added. Pictures, sound and encryption use what browsers already have.

## 3. Decisions

- **Existing cryptography only.** Files use AES-256-GCM and HKDF from Web Crypto, with a new random key and IV each time. Their size is padded with the published Padmé scheme.
- **The token is not in the address.** The server knows only its hash, and a wrong token looks like a missing file.
- **The key travels in the message.** So files have the same protection as text: the ratchet, the check of keys, and the rules for groups.
- **Each member of a group still gets an own encrypted message.** MLS and sender keys were compared in [PROTOCOL.md](PROTOCOL.md#why-not-a-group-protocol). We found no
  audited implementation of MLS for browsers.
- **Nothing is trusted by name.** The first bytes decide what is shown. HTML and SVG can only be saved.
- **Being online is off at first,** because the server learns whose chat is open.

## 4. Changes to stored data

- The server got tables for files, and a folder beside its database. The browser database went from version 4 to 5 with five new stores. Both upgrades only add, and a test opens an
  older browser database with the new version.
- An older app shows files and timers as messages it does not support. It does **not** delete disappearing messages.

## 5. The security rules of the request

| Rule                                                  | How it is met and tested                                                                     |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 1, 2. Encrypt files first, no plaintext at the server | A test searches the server's folder, database and logs for the content, name, type and token |
| 3. Protect access tokens                              | Only the hash is stored. Tests with wrong tokens, without a login and from another website   |
| 4. Random nonces, vetted encryption                   | Tests for new keys and IVs, and for every kind of change to a file                           |
| 5, 6. No own group protocol, evaluate others          | The protocol is unchanged. The comparison is documented                                      |
| 7. Removed members and changed keys                   | Tests: a removed member gets no later file, nor one whose upload was still running           |
| 8. No promise about screenshots                       | The timer dialog and the README say that people can copy or photograph a message             |
| 9. Offline devices and expiry                         | Tests with a closed app and a user who was away for longer than the timer                    |
| 10. No claim that copies are erased                   | The same dialog, and the [threat model](THREAT_MODEL.md)                                     |

## 6. Checks

All on the finished code, on Windows with Chrome:

| Check                                                                      | Result                 |
| -------------------------------------------------------------------------- | ---------------------- |
| Unit and integration tests, with the real client and server                | 448 passed, 16 skipped |
| Browser tests, with accessibility rules for the new screens in both themes | 52 passed              |
| Types, ESLint, Prettier and build                                          | No problem             |
| `npm audit`                                                                | No known weakness      |
| Search for secrets and databases in files and history                      | Nothing found          |

The 16 skipped tests write directly into the browser database, and only make sense without a passphrase. They run in the round without one.

Problems that the tests found, and that were fixed:

- The dialog for sending files was a form inside another form, so the browser tried to leave the page. The security policy stopped it.
- The player was wider than its message on phones.
- The header of a chat took five lines on a phone. The text is shorter now.
- Three tests had to change: one expected the old number of database steps, one was too slow while everything else ran, and the test video was sometimes empty, so it is a file now.

## 7. What was not tested

- Firefox and Safari, real phones, real microphones and screen readers. The tests use Chrome with a simulated microphone.
- HTTPS, Docker with the folder for files, and the new jobs on GitHub. Docker was not running, and nothing was pushed.
- Many large uploads at the same time. The load test only measures text messages.

## 8. What remains open

- Hidden details in videos, GIFs, sound and documents are sent along. The app says so.
- The server learns the rough size of files, and who sends and fetches them.
- The length of text messages is still not padded (A20 in the plan).
- A harmful picture or video can use a weakness of the browser itself.
- Timers depend on the other app and on its clock.

The full list is in the [threat model](THREAT_MODEL.md). Phase 6 of the owner was not started.
