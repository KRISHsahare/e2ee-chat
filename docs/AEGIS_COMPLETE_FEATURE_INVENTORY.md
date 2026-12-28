# AEGIS: complete feature inventory

> **28 December 2026:** The state below is from 25 December. Much has been built since. The [acceptance matrix](AEGIS_ACCEPTANCE_MATRIX.md) has the state of today, and the [completion audit](AEGIS_FINAL_COMPLETION_AUDIT.md) explains it.

The state on 25 December 2026, commit `9ad7023`. Every row was checked in the code, not only in the documents. The authors of
the code wrote this, so it is **not an independent review**, and "tested" never means "proven secure".

Requirement IDs, files and tests for each row are in the [acceptance matrix](AEGIS_ACCEPTANCE_MATRIX.md). What is missing is in the
[gap analysis](AEGIS_GAP_ANALYSIS.md), and the order of the work in the [roadmap](AEGIS_IMPLEMENTATION_ROADMAP.md).

## How it was checked

| Check                               | Result on 25 December 2026                                                                   |
| ----------------------------------- | -------------------------------------------------------------------------------------------- |
| Unit and integration tests          | 522 passed, 17 skipped, 0 failed                                                             |
| Browser tests in Chrome             | 80 passed, 0 failed, 0 repeated                                                              |
| Build                               | Passed                                                                                       |
| `npm audit`                         | 0 known vulnerabilities                                                                      |
| Secrets check                       | 273 files and 976 versions in the history, nothing found                                     |
| GitHub, for the same commit         | CI and code scanning passed, with Chrome, Firefox, WebKit, Docker, Prometheus and image scan |
| Load test, 100 pairs for 15 seconds | 351 messages a second, half within 300 ms, nothing left waiting                              |
| Measurements on a quiet server      | Half within 2.1 to 3.7 ms, 1,000 connections in 1.5 s, a file of 25 MB in 0.18 s             |
| Tried by hand with a temporary test | One privacy fault confirmed (row F6), and padding found to be compatible (row B4)            |

Of the 17 skipped tests, 16 make no sense in the second run with a passphrase, and one needs a Unix signal. Firefox and WebKit skip
some browser tests, for example those with a microphone.

Most of the code was read again for this audit. Of the interface, only the security pages, notifications, settings and motion were read
again. The rest was checked through its tests.

## What the states mean

| State                                   | Meaning                                                                  |
| --------------------------------------- | ------------------------------------------------------------------------ |
| **Fully implemented and tested**        | Built, connected, documented, and covered by automated tests that passed |
| **Implemented but incompletely tested** | Built and connected, but something important was never tried             |
| **Partially implemented**               | A useful part exists, another part is missing                            |
| **Documented but not implemented**      | A document describes it, the code does not have it                       |
| **Missing**                             | Neither code nor a design                                                |
| **Blocked by a design decision**        | Nobody may build it before the owner decides                             |

## A. Authentication and account management

| #   | Feature                                                    | State                        | Notes                                                                     |
| --- | ---------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------- |
| A1  | Sign up with a username. Keys are made in the browser      | Fully implemented and tested | Only public keys are uploaded. The server refuses private ones            |
| A2  | Login by signing a challenge that works once               | Fully implemented and tested | No password exists                                                        |
| A3  | Protected cookie, check of the origin, limits for guessing | Fully implemented and tested | `__Host-`, `Secure`, `HttpOnly` and `SameSite=Strict` over HTTPS          |
| A4  | See and end logins                                         | Fully implemented and tested | The server makes the list, so a dishonest one can hide a login            |
| A5  | Delete the account, on the server and in the browser       | Fully implemented and tested | Needs a new signature. The name stays reserved                            |
| A6  | One tab per account                                        | Fully implemented and tested |                                                                           |
| A7  | Move or recover an account                                 | Blocked by a design decision | Private keys never leave the browser. Losing its data means a new account |

## B. End-to-end encryption

| #   | Feature                                                    | State                          | Notes                                                                                                                          |
| --- | ---------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| B1  | AES-GCM with a new key for each message                    | Fully implemented and tested   | Web Crypto only, no own primitives                                                                                             |
| B2  | The server never sees text, names of files or private keys | Fully implemented and tested   | Tests search the database, files, logs and requests                                                                            |
| B3  | Versioned message format that a second program can read    | Fully implemented and tested   | Format 3. A receiver and a sender written only from the documents work with it                                                 |
| B4  | Padding of text, so that its length is hidden              | Documented but not implemented | Files are padded, text is not. Tried: this version already ignores an extra field and extra spaces, so old copies keep working |
| B5  | Protection against changed code from the server            | Blocked by a design decision   | Finding A7 of the plan. Needs an app that is not loaded from the server on each visit                                          |
| B6  | Review by someone independent                              | Missing                        | Only a person outside the project can do this                                                                                  |

## C. Initial key agreement

| #   | Feature                                            | State                        | Notes                                                                                  |
| --- | -------------------------------------------------- | ---------------------------- | -------------------------------------------------------------------------------------- |
| C1  | Handshake after X3DH, with P-256                   | Fully implemented and tested | It differs from Signal's, see [PROTOCOL.md](PROTOCOL.md#differences-from-signals-x3dh) |
| C2  | One-time prekeys, refilled while online            | Fully implemented and tested | A server can claim that none are left. The app says so                                 |
| C3  | A new signed prekey every week, with a signed date | Fully implemented and tested |                                                                                        |
| C4  | Both users start at the same moment                | Fully implemented and tested |                                                                                        |
| C5  | A reviewed library instead of the own protocol     | Blocked by a design decision | The [gate](AEGIS_MASTER_PLAN.md#the-gate-before-phase-7) before several devices        |

## D. Double Ratchet

| #   | Feature                                                        | State                        | Notes                                                          |
| --- | -------------------------------------------------------------- | ---------------------------- | -------------------------------------------------------------- |
| D1  | A new key for each message, and new key pairs with each answer | Fully implemented and tested |                                                                |
| D2  | Messages in the wrong order, with a limit on kept keys         | Fully implemented and tested | 1,000 for each session                                         |
| D3  | A forged message cannot break a chat                           | Fully implemented and tested | The new state is saved only after decryption, with the message |
| D4  | Missing messages are noticed on both sides                     | Fully implemented and tested | Only once a later message arrives                              |

## E. Contact verification

| #   | Feature                                           | State                        | Notes                                                                                                             |
| --- | ------------------------------------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| E1  | Safety number of 60 digits, as text and QR code   | Fully implemented and tested |                                                                                                                   |
| E2  | Compare by pasting, mark and unmark as verified   | Fully implemented and tested |                                                                                                                   |
| E3  | Sending stops when keys change                    | Fully implemented and tested | Needs a second step to accept                                                                                     |
| E4  | Regular check that the server offers our own keys | Fully implemented and tested | A server that lies only to others is not noticed                                                                  |
| E5  | Scan the code of the other person inside the app  | Missing                      | The camera of the phone reads the digits, but the app cannot compare them. `Permissions-Policy` blocks the camera |

## F. Contact requests and blocking

| #   | Feature                                      | State                        | Notes                                                                                                    |
| --- | -------------------------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------- |
| F1  | Ask, accept, decline                         | Fully implemented and tested | Strangers get no profile and no read receipt                                                             |
| F2  | Block and unblock, also while offline        | Fully implemented and tested | "Blocked" is shown before the server knows. It is told as soon as there is a connection                  |
| F3  | Profile with name and a short text           | Fully implemented and tested | Travels encrypted. The username is always shown                                                          |
| F4  | Report someone to the operator               | Missing                      | The operator cannot read messages, so it would need its own design                                       |
| F5  | Notifications in the page, and of the system | Fully implemented and tested | Only while the page is open                                                                              |
| F6  | "Show who wrote" switched off                | Partially implemented        | **Fault, confirmed:** a security warning of the system still says "The keys for … changed" with the name |

## G. Conversations and messaging

| #   | Feature                                                 | State                        | Notes                                                 |
| --- | ------------------------------------------------------- | ---------------------------- | ----------------------------------------------------- |
| G1  | Send, receive, offline delivery without loss or repeats | Fully implemented and tested | Also with connections that keep breaking              |
| G2  | Sent, delivered, read, failed, send again               | Fully implemented and tested |                                                       |
| G3  | Search, archive, mute, pin, forward, drafts             | Fully implemented and tested | All on the device. Drafts are kept in memory only     |
| G4  | Typing and being online                                 | Fully implemented and tested | Only between contacts who both allow it               |
| G5  | Long chats load in steps of 100                         | Fully implemented and tested | Not measured with thousands of messages on the screen |

## H. Group messaging

| #   | Feature                                                 | State                               | Notes                                                                                               |
| --- | ------------------------------------------------------- | ----------------------------------- | --------------------------------------------------------------------------------------------------- |
| H1  | Groups of up to 20, each copy encrypted for one member  | Fully implemented and tested        | No shared group key                                                                                 |
| H2  | Signed changes, administrators, the same result for all | Fully implemented and tested        |                                                                                                     |
| H3  | A removed member gets nothing more                      | Fully implemented and tested        | Also not files whose upload was still running                                                       |
| H4  | Groups of up to 50                                      | Implemented but incompletely tested | Switched off. No new cryptography ([report](GROUP_PROTOCOL_REPORT.md)). More than 50 would need MLS |

## I. Reactions and replies

| #   | Feature                             | State                               | Notes                                                            |
| --- | ----------------------------------- | ----------------------------------- | ---------------------------------------------------------------- |
| I1  | Replies with a quote from our copy  | Fully implemented and tested        |                                                                  |
| I2  | Reactions with one emoji per person | Fully implemented and tested        |                                                                  |
| I3  | Swipe to reply on touch screens     | Implemented but incompletely tested | Real touches only in a pretended phone in Chrome, not on a phone |

## J. Message editing and deletion

| #   | Feature                       | State                        | Notes                                                            |
| --- | ----------------------------- | ---------------------------- | ---------------------------------------------------------------- |
| J1  | Edit own messages             | Fully implemented and tested | A request to the other app. A changed app can keep every version |
| J2  | Delete for me, delete for all | Fully implemented and tested | The same limit applies, and the app says so                      |

## K. File attachments

| #   | Feature                                                         | State                        | Notes                                                |
| --- | --------------------------------------------------------------- | ---------------------------- | ---------------------------------------------------- |
| K1  | Encrypted before upload, new key for each file, padded size     | Fully implemented and tested | Up to 25 MB                                          |
| K2  | Upload and download continue after a lost connection or restart | Fully implemented and tested | From the beginning, not from the middle              |
| K3  | Photos lose hidden data such as the place                       | Fully implemented and tested | Other files stay as they are, with their hidden data |
| K4  | Type decided by content. SVG, HTML and PDF are never opened     | Fully implemented and tested |                                                      |
| K5  | Limits for each user and for everyone, deletion after a time    | Fully implemented and tested |                                                      |

## L. Voice messages

| #   | Feature                                      | State                               | Notes                                                                                |
| --- | -------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------ |
| L1  | Record, pause, throw away, send, play, speed | Implemented but incompletely tested | Only with Chrome's pretended microphone. Never with a real one, in Firefox or Safari |

## M. Disappearing messages

| #   | Feature                                  | State                        | Notes                                                           |
| --- | ---------------------------------------- | ---------------------------- | --------------------------------------------------------------- |
| M1  | A timer per chat, counted on each device | Fully implemented and tested | Files go too, and backups leave these messages out              |
| M2  | In groups, only administrators set it    | Fully implemented and tested | Copies and screenshots cannot be prevented, and the app says so |

## N. Local encrypted vault

| #   | Feature                                         | State                          | Notes                                                    |
| --- | ----------------------------------------------- | ------------------------------ | -------------------------------------------------------- |
| N1  | Passphrase that encrypts texts, names and files | Fully implemented and tested   | 600,000 rounds of PBKDF2. Survives a crash in the middle |
| N2  | Lock by hand and after a time                   | Fully implemented and tested   |                                                          |
| N3  | Upgrade of older browser data                   | Fully implemented and tested   | The tests start from three earlier versions              |
| N4  | Unlock with a passkey                           | Documented but not implemented | Named in the plan as a later addition                    |

The vault protects the history, not the identity: private keys cannot be exported, so the passphrase does not wrap them.

## O. Backup and restoration

| #   | Feature                                        | State                               | Notes                                                                                                             |
| --- | ---------------------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| O1  | Encrypted backup of chats with a recovery code | Fully implemented and tested        | No private keys and no sessions in it                                                                             |
| O2  | Restore into a new account                     | Fully implemented and tested        | Contacts still see a key change                                                                                   |
| O3  | Backup, check and restore of the server        | Implemented but incompletely tested | A file with the right size but damaged content passes the check. CI only checks that the server starts afterwards |

## P. Security Center

| #   | Feature                                                  | State                        | Notes                                                  |
| --- | -------------------------------------------------------- | ---------------------------- | ------------------------------------------------------ |
| P1  | Open warnings that follow from the state, worst first    | Fully implemented and tested |                                                        |
| P2  | Overview, logins, keys, backup, verification, privacy    | Fully implemented and tested |                                                        |
| P3  | Timeline of real events with filters                     | Fully implemented and tested | At most the newest events. It never leaves the browser |
| P4  | Report without messages, and without names unless wanted | Fully implemented and tested | No score, and it says what it cannot know              |

## Q. Security Lab

| #   | Feature                                                      | State                          | Notes                                                           |
| --- | ------------------------------------------------------------ | ------------------------------ | --------------------------------------------------------------- |
| Q1  | Five experiments with the real crypto code                   | Fully implemented and tested   |                                                                 |
| Q2  | Eight attacks, each with and without protection              | Fully implemented and tested   |                                                                 |
| Q3  | Eight explanations of the protocol                           | Fully implemented and tested   | "Device linking" shows a plan with made-up samples, and says so |
| Q4  | Apart from real accounts: no requests, nothing stored        | Fully implemented and tested   |                                                                 |
| Q5  | Several messages in one step, and a step for forward secrecy | Fully implemented and tested   | In "Device compromise", since 25 December 2026                  |
| Q6  | A key log that shows how a lying server is found             | Documented but not implemented | Issue 37 of the plan                                            |

## R. Animations

| #   | Feature                                         | State                        | Notes                                                               |
| --- | ----------------------------------------------- | ---------------------------- | ------------------------------------------------------------------- |
| R1  | One motion system with shared times and curves  | Fully implemented and tested | CSS and the browser's own functions, no library                     |
| R2  | Reduced motion, and no motion after a key press | Fully implemented and tested | One exception: notices still leave with motion after a key press    |
| R3  | Strict review                                   | Partially implemented        | Four optional points are open ([review](AEGIS_ANIMATION_REVIEW.md)) |

## S. Accessibility

| #   | Feature                                                  | State                               | Notes                                                                     |
| --- | -------------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------- |
| S1  | Automatic checks with axe on the screens, light and dark | Fully implemented and tested        | One rule is off: on narrow screens the list of chats is not the main part |
| S2  | Everything works with the keyboard alone                 | Fully implemented and tested        |                                                                           |
| S3  | Screen readers and real phones                           | Implemented but incompletely tested | No person has tried them                                                  |

## T. Docker and deployment

| #   | Feature                                   | State                               | Notes                                                                               |
| --- | ----------------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------- |
| T1  | Docker image and a setup for one computer | Fully implemented and tested        | Built and used in CI                                                                |
| T2  | HTTPS with Caddy                          | Implemented but incompletely tested | Tried by hand on one computer with its own certificate. CI only checks the settings |
| T3  | Database migrations                       | Fully implemented and tested        | A newer database is refused, not damaged                                            |
| T4  | A public server with a real domain        | Implemented but incompletely tested | Never tried                                                                         |

## U. Monitoring

| #   | Feature                                                | State                        | Notes                                                     |
| --- | ------------------------------------------------------ | ---------------------------- | --------------------------------------------------------- |
| U1  | Health check, metrics without names, logs without text | Fully implemented and tested | `/health` was seen to miss a database that is only locked |
| U2  | Prometheus with alert rules                            | Fully implemented and tested | CI checks the rules and that it reaches the server        |
| U3  | Alerts that reach someone                              | Missing                      | They are only shown in Prometheus                         |

## V. CI/CD

| #   | Feature                                                        | State                          | Notes                                                            |
| --- | -------------------------------------------------------------- | ------------------------------ | ---------------------------------------------------------------- |
| V1  | Lint, types, all tests, three browsers, Docker, audit, secrets | Fully implemented and tested   | GitHub Actions are pinned to a commit                            |
| V2  | Code scanning, image scan, Dependabot                          | Fully implemented and tested   | No open alert. Three update requests wait, based on an old state |
| V3  | Protection of `main`                                           | Missing                        | Only the owner can turn it on                                    |
| V4  | Bill of materials, signed image, build that can be repeated    | Documented but not implemented | Phase 8 of the plan. Base images are pinned by name only         |

## W. Performance

| #   | Feature                    | State                               | Notes                                                                                                     |
| --- | -------------------------- | ----------------------------------- | --------------------------------------------------------------------------------------------------------- |
| W1  | Load test and measurements | Implemented but incompletely tested | Repeated today with similar results, but only by hand, on one computer. No test fails when it gets slower |
| W2  | Small first visit          | Fully implemented and tested        | The Lab loads its own part only when opened                                                               |

## In short

- **Complete:** a person can use AEGIS with one browser per account, and everything promised for that works.
- **One real fault** was found and confirmed: the name in system notifications (F6).
- **The biggest missing part** is several devices. It waits for a decision, not for code.
- **What no program can check** is still open: real phones, real microphones, screen readers, a public server and an independent review.
