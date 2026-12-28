# AEGIS: completion audit

Part 13, 28 December 2026. Candidate `2.0.0-rc.1`, commit `f200d82` with the uncommitted work of parts 12D and 13.

**Result: AEGIS is not fully complete, and 2.0 must not be published yet.** 66 of 95 requirements are complete. No fault that loses data or shows messages to others is known in the parts that are switched on. What is left needs, for the most part, a person, a device, a server or a decision that this project does not have.

**This is our own check, with an AI. It is not an independent audit.** Nobody outside the project has reviewed AEGIS.

## In numbers

| Status         | Requirements |
| -------------- | ------------ |
| COMPLETE       | 66           |
| PARTIAL        | 2            |
| FAILED         | 1            |
| BLOCKED        | 23           |
| NOT STARTED    | 3            |
| NOT APPLICABLE | 0            |
| **All**        | **95**       |

The [acceptance matrix](AEGIS_ACCEPTANCE_MATRIX.md) has every requirement with its code, test, document, acceptance test and one status. A script checked that each file and each test title in it exists.

**Three things are not the same:**

- **Built and switched on:** what a user gets today. Nearly everything here is COMPLETE.
- **Built, tested and switched off:** several devices, recovery, calls, groups of up to 50, and pushes. They are BLOCKED, because their review or their test on real phones is missing. The tests pass, but that is not enough.
- **Not built:** unlocking with a passkey, scanning a safety number, and alerts that reach a person.

## Mandatory for 2.0 and not done

The [release checklist](V2_RELEASE_CHECKLIST.md) names what 2.0 must have. These are open:

| ID      | What is missing                                                   | Who can do it    |
| ------- | ----------------------------------------------------------------- | ---------------- |
| SAFE-04 | The better restore check has to pass on GitHub. By hand it passed | We, after a push |
| SAFE-05 | `main` is not protected                                           | Only the owner   |
| SUP-01  | Three update requests of Dependabot wait for a decision           | The owner        |
| SUP-02  | A second computer has to get the same hashes                      | Anybody else     |
| REL-02  | Signing, and some days of use                                     | The owner        |

**One requirement fails:** OPS-02. A backup of 1 GB stops new messages for about 5 seconds. Nothing is lost ([measured](AEGIS_FINAL_TEST_REPORT.md#a-large-backup)). It is not mandatory for 2.0.

## 1. Features

"Works" means that automatic tests did it with the real app and the real server on this day.

| Feature                                                    | Result                                                                                                                        | Where it is tested                                       | Open                                          |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | --------------------------------------------- |
| Sign up, log in, end logins                                | Works                                                                                                                         | `chat-client`, `server`, `security`, `e2e/chat`          |                                               |
| Deleting the account                                       | Works                                                                                                                         | `e2e/interface`, `stest/security`                        | The name stays reserved                       |
| Contact requests, blocking                                 | Works                                                                                                                         | `messaging`, `e2e/messaging`                             |                                               |
| Messages between two people                                | Works                                                                                                                         | `messaging`, `e2e/chat`                                  |                                               |
| Groups of up to 20                                         | Works                                                                                                                         | `messaging`, `e2e/messaging`                             |                                               |
| Groups of up to 50                                         | Works in tests, **switched off**                                                                                              | `large-groups`, `e2e/large-groups`                       | Review, 50 real phones                        |
| Replies, reactions, editing, deleting, forwarding, pinning | Works. **An old pin could come back (F-02), fixed**                                                                           | `messaging`, `order`, `e2e/messaging`                    |                                               |
| Search                                                     | Works, also for people, kinds and times                                                                                       | `search`, `e2e/workspace`                                |                                               |
| Files                                                      | Works                                                                                                                         | `files`, `e2e/media`                                     |                                               |
| Voice messages                                             | Works with Chrome's pretended microphone, and once with a real one                                                            | `e2e/media`                                              | Safari, a real microphone in Firefox          |
| Disappearing messages                                      | Works                                                                                                                         | `disappearing`, `e2e/media`                              | The other person can keep a copy              |
| Encrypted storage in the browser                           | Works                                                                                                                         | `vault`, `e2e/security`                                  | Keys are not covered by the passphrase (W-04) |
| Backup and restore of chats                                | Works                                                                                                                         | `backup`, `e2e/security`                                 |                                               |
| Delivery, also after being offline                         | Works. **The app gave no reason when the server was full (OPS-07), fixed**                                                    | `delivery`, `e2e/journeys`, `e2e/offline`                |                                               |
| Several devices: linking, removing, keeping in step        | Works in tests, **switched off**                                                                                              | `linking`, `multidevice-*`, `e2e/devices`, `e2e/linking` | Review. **F-03 was real, fixed**              |
| Security center                                            | Works, real events only                                                                                                       | `security-log`, `e2e/security`                           |                                               |
| Key transparency                                           | **A simulation in the Lab.** The chat has none                                                                                | `key-log`, `e2e/lab`                                     |                                               |
| Security Lab                                               | Works                                                                                                                         | `simulations`, `e2e/lab`                                 |                                               |
| Notifications while open                                   | Works. **One warning showed a name although names were off (SAFE-01), fixed**                                                 | `media`, `e2e/chat`, `e2e/messaging`                     |                                               |
| Notifications while closed                                 | Works in tests, **switched off**                                                                                              | `push`, `e2e/push`                                       | Real phones, no real push was ever delivered  |
| Installing, and use without a connection                   | Works in Chrome and Firefox                                                                                                   | `offline`, `e2e/offline`                                 | Nobody installed it on a phone                |
| Calls                                                      | Works in tests, **switched off**                                                                                              | `calls`, `e2e/calls`                                     | Review, real phones, Safari, a public relay   |
| AI on the device                                           | **Not implemented.** The [measured model](LOCAL_AI_MEASUREMENTS.md) was too weak. A search with fixed rules was built instead | `search`                                                 |                                               |

## 2. Interface

Every screen is opened by the browser tests with real accounts, at eight widths from 320 to 1,920 pixels, in the light and the dark theme. Automatic checks (axe) and a check for sideways scrolling ran at about 100 places.

| Point                                  | Result                                                                                                                                                                                                                                                                                                      |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Screens, routes, dialogs, menus, forms | Opened and used in Chrome and Firefox. Each has states for empty, loading and error where they can happen                                                                                                                                                                                                   |
| Buttons and fields                     | A script noted every control that was shown and every one that was used in the whole suite. **About 25 had never been pressed by a browser test,** for example "Leave group", "Unpin", "Change passphrase" and most switches in the settings. New tests press them and check the effect. All of them worked |
| Still not pressed by a test            | "Call back" and "Accept without my camera" (calls are off), "It is different" and "Start again" (linking is off), "Go to logins", "Previous picture" with the mouse, and some small ones in the Lab                                                                                                         |
| Keyboard                               | Sign up, find someone, write and use dialogs without a mouse                                                                                                                                                                                                                                                |
| Less motion                            | Only fades are left                                                                                                                                                                                                                                                                                         |
| Screen reader                          | Names, roles and announcements are checked by a program. **Nobody has listened**                                                                                                                                                                                                                            |

**Not checked, because it needs people:** what a screen reader really says, real touch, and whether motion feels right. axe finds only a part of all accessibility problems.

## 3. Security

| Point                                    | Result                                                                                                       | How it was checked                                                                                                                                                                      |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Private keys stay on their device        | Holds                                                                                                        | `chat-client.test.ts`: "stores every private key as non-extractable and uploads public keys only", `linking.test.ts`: "gives the new device its own private keys, which never leave it" |
| No plaintext reaches the server          | Holds                                                                                                        | `messaging.test.ts`: "the server never sees any of the new content". It searches the database, files, logs and requests                                                                 |
| Files stay encrypted                     | Holds                                                                                                        | `files.test.ts`: "are refused when the server changed, swapped or shortened them"                                                                                                       |
| Changed messages are refused             | Holds                                                                                                        | `ratchet.test.ts`: "a forged message leaves the state unchanged, and the real one still opens", and the [test vectors](../packages/crypto/vectors.json)                                 |
| Repeated messages are refused            | Holds. **But old statements in the right encryption, held back by the server, could undo newer ones. Fixed** | The Lab, `ratchet.test.ts`, and new: `order.test.ts`                                                                                                                                    |
| Nobody links a device without approval   | Holds, part switched off                                                                                     | `linking.test.ts`: "alone links nothing: without the number there is no list and no login"                                                                                              |
| Removed devices get nothing new          | Holds, part switched off                                                                                     | `devices.test.ts`: "a removed device loses its logins, connection, prekeys and waiting messages at once"                                                                                |
| Old device lists are refused             | Holds, part switched off                                                                                     | `linking.test.ts`: "a linked device never goes back to an older list, even a genuine one"                                                                                               |
| Database updates keep the data           | Holds                                                                                                        | `database.test.ts`: "gives the same tables from every earlier version, and keeps the user"                                                                                              |
| Message versions work together           | Holds                                                                                                        | `multidevice-versions.test.ts`, `e2e/interoperability`. The real client of version 1.0.0 also ran against the new server: 9 tests passed                                                |
| Logs have no secrets and no text         | Holds                                                                                                        | `hardening.test.ts`: "metrics and logs contain numbers, but no names, keys or tokens"                                                                                                   |
| The lock of the browser's data           | Holds, with the known limit W-04                                                                             | `vault.test.ts`: "leaves nothing readable, and opens again only with the passphrase"                                                                                                    |
| Recovery                                 | Holds, part switched off                                                                                     | `multidevice-recovery.test.ts`, `e2e/devices`: "a lost account comes back with its recovery file"                                                                                       |
| Simulations are apart from real accounts | Holds                                                                                                        | ESLint forbids the import, and `e2e/lab` watches requests and storage                                                                                                                   |

**The largest open risks have not changed** ([all of them](OPEN_SECURITY_FINDINGS.md)): whoever controls the server can deliver a changed page (W-01). Without compared safety numbers, a dishonest server can be in the middle (W-02). The protocol is our own adaptation without a proof (W-03).

## 4. What this part fixed

How each was tested is in the [test report](AEGIS_FINAL_TEST_REPORT.md).

| Priority | What             | Effect for users                                                                                   |
| -------- | ---------------- | -------------------------------------------------------------------------------------------------- |
| P1       | F-01, F-02, F-03 | A dishonest server cannot bring back an old profile, an old pin, or lift a block on another device |
| P1       | SAFE-01          | With names off, no notification outside the app has a name                                         |
| P1       | SAFE-03          | A backup with one changed byte is refused before anything is replaced                              |
| P1       | SAFE-04          | The job on GitHub proves that an account came back, and that a later one is gone                   |
| P2       | SAFE-06          | The next backup removes what an interrupted one left                                               |
| P2       | OPS-01, OPS-06   | The health check notices a locked database and a full disk                                         |
| P2       | OPS-07           | The app says that the server cannot take a message now, and tries again                            |
| P3       | OPS-03, UX-04    | Compressed scripts with "?", and the keyboard after signing up                                     |

**P0: none was found.** All other open points are in the [list of remaining issues](AEGIS_REMAINING_ISSUES.md).

## 5. Wrong statements that were found

| Where                                                           | It said                                        | True                                            |
| --------------------------------------------------------------- | ---------------------------------------------- | ----------------------------------------------- |
| Acceptance matrix, head                                         | 92 requirements                                | There were 95                                   |
| Matrix, PWA-01 and PWA-02                                       | "Missing"                                      | Built in part 10B. Only real phones are missing |
| Matrix, MOT-01                                                  | Partly done                                    | All four points were closed in part 3B          |
| Matrix, LAB-01 and LAB-02                                       | Three columns were missing                     | Filled in                                       |
| Matrix, AI-01                                                   | Waits for a decision                           | Decided and measured in part 9A                 |
| Matrix, PUSH-01                                                 | Three paths that do not exist                  | Corrected                                       |
| Matrix, LAB-02                                                  | It named a test that does not exist            | Another test covers it, and is named now        |
| Comment in `ui/texts.ts`                                        | Security warnings only appear inside the app   | They also went to the system                    |
| [Validation report](REAL_WORLD_VALIDATION_REPORT.md), finding 6 | WebKit has not run on GitHub with the new work | It ran and passed at `f200d82`                  |

## 6. How far this audit goes

- The authors checked their own work, with an AI that also wrote much of it. **Such a check misses what its authors never thought of.**
- Everything ran on one laptop, with the server and all browsers on it.
- WebKit was not repeated for the new changes. It passes on GitHub for the last pushed commit, but fails on this laptop, where it is about 13 times slower.
