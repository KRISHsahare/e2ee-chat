# AEGIS: implementation roadmap

> **28 December 2026:** The state below is from 25 December. Much has been built since. The [acceptance matrix](AEGIS_ACCEPTANCE_MATRIX.md) has the state of today, and the [completion audit](AEGIS_FINAL_COMPLETION_AUDIT.md) explains it.

The state on 25 December 2026. **Nothing on this page has been started, and each part needs the owner's approval.** The reasons are in the
[gap analysis](AEGIS_GAP_ANALYSIS.md), and what "done" means for each ID is in the [acceptance matrix](AEGIS_ACCEPTANCE_MATRIX.md).

This page replaces the order in section 10 of the [master plan](AEGIS_MASTER_PLAN.md) for everything that is still open. The design in that plan stays valid.

## Priorities

Effort is relative: S is one small change, M a few files, L a whole part, XL several parts.

### P0: data safety, security and compatibility blockers

| ID      | Task                                                         | Effort | Waits for              |
| ------- | ------------------------------------------------------------ | ------ | ---------------------- |
| SAFE-01 | No names in system notifications when names are switched off | S      |                        |
| SAFE-02 | The server tells outdated pages to reload                    | M      |                        |
| SAFE-03 | The check of a server backup notices changed content         | S      |                        |
| SAFE-04 | CI checks that the data came back after a restore            | S      |                        |
| SAFE-05 | Protect `main`                                               | S      | **Owner only**         |
| GATE-01 | Decide on the protocol: own or library                       | M      | **Done:** own protocol |

### P1: essential missing product capabilities

| ID      | Task                                                                        | Effort | Waits for                     |
| ------- | --------------------------------------------------------------------------- | ------ | ----------------------------- |
| PAD-01  | Padding for every kind of content                                           | S      | Decision 2                    |
| MDEV-01 | Signed, numbered list of devices, and message format 4                      | L      | GATE-01, SAFE-02              |
| MDEV-02 | Delivery to each device                                                     | L      | MDEV-01                       |
| MDEV-03 | Link and remove devices, announced to all devices and contacts              | L      | MDEV-02                       |
| MDEV-04 | Groups, files and disappearing messages with several devices                | M      | MDEV-02                       |
| SUP-01  | Base images by digest, and Dependabot requests brought up to date           | S      |                               |
| SUP-02  | Bill of materials, published hashes, and a second build that gives the same | M      | SUP-01                        |
| REL-01  | A public demonstration on a real server                                     | M      | Decision 7, a server, SAFE-04 |
| REL-02  | Release 2.0                                                                 | M      | All P0, SUP-02                |
| REV-01  | Independent review of the protocol and its code                             | L      | GATE-01, a person outside     |
| REV-02  | Tests by people: phones, Safari, microphone, screen reader                  | M      | A person with the devices     |

### P2: major UI and UX improvements

| ID      | Task                                                      | Effort | Waits for           |
| ------- | --------------------------------------------------------- | ------ | ------------------- |
| LAB-01  | Several messages in one step. Done                        | S      |                     |
| LAB-02  | A step for forward secrecy. Done                          | S      | LAB-01              |
| LAB-03  | A key log, marked as a simulation. Done                   | M      |                     |
| PWA-01  | Install AEGIS as an app                                   | S      | Decision 5          |
| PWA-02  | Open the page without a connection                        | M      | Decision 5, SAFE-02 |
| UX-01   | "Blocked" says whether the server knows it                | S      |                     |
| UX-02   | Speed of very long chats measured, and improved if needed | M      |                     |
| UX-03   | Keep the keyboard in place when a notice closes by itself | S      |                     |
| MOT-01  | The four open points of the motion review                 | S      |                     |
| SAFE-06 | Remove what an interrupted backup left behind             | S      |                     |
| OPS-01  | `/health` notices a locked database                       | S      |                     |
| OPS-02  | A large backup does not stop new messages                 | M      |                     |
| OPS-04  | Alerts reach someone                                      | S      | REL-01              |
| OPS-05  | Visitors with IPv6 have limits of their own behind Docker | S      | REL-01              |

### P3: optional advanced features

| ID      | Task                                                                                      | Effort | Waits for                  |
| ------- | ----------------------------------------------------------------------------------------- | ------ | -------------------------- |
| PUSH-01 | Push notifications without content ([built, switched off](PUSH_IMPLEMENTATION_REPORT.md)) | L      | Decision 4, PWA-02         |
| AI-01   | One helpful task that runs on the device                                                  | L      | Decision 3                 |
| CALL-01 | Voice and video calls ([built, switched off](CALLING_IMPLEMENTATION_REPORT.md))           | XL     | Decision 6, a relay server |
| VER-01  | Scan a safety number inside the app                                                       | M      | Opening the camera         |
| KEY-01  | Unlock with a passkey                                                                     | M      |                            |
| OPS-03  | Compressed scripts with something after `?`                                               | S      |                            |

### Open rows of the matrix without a task of their own

| ID                      | Closed by                                                                                               |
| ----------------------- | ------------------------------------------------------------------------------------------------------- |
| AUTH-06                 | MDEV-03. A second device keeps the account                                                              |
| BAK-02                  | SAFE-03 and SAFE-04, then REL-01                                                                        |
| DEP-02                  | REL-01                                                                                                  |
| PER-01                  | Repeating the measurements for REL-02, and on the server of REL-01                                      |
| RCT-02, VOI-01, A11Y-02 | REV-02                                                                                                  |
| GRP-03                  | Built and switched off ([report](GROUP_MIGRATION_REPORT.md)). A review from outside and REV-02 close it |

## Order of the parts

```mermaid
flowchart LR
  P2["Part 2<br/>P0: safety"] --> P3["Part 3<br/>Padding and Lab"]
  P2 --> P5["Part 5<br/>Several devices"]
  G{"Decision 1<br/>own or library"} --> P5
  P3 --> P4["Part 4<br/>Installing, offline, polish"]
  P4 --> P6["Part 6<br/>Release 2.0"]
  P5 --> P6
  P6 --> P7["Part 7<br/>Optional features"]
```

| Part | Contents                                                        | What it changes besides code                                                                  | Can be undone                                  |
| ---- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| 2    | SAFE-01 to SAFE-04, and the question for GATE-01                | One new message on the WebSocket. Pages from before cannot understand it and stay as they are | Yes                                            |
| 3    | PAD-01, LAB-01 to LAB-03                                        | Encrypted messages get larger. No new format, no new table                                    | Yes, padded messages stay readable             |
| 4    | PWA-01, PWA-02, UX-01 to UX-03, MOT-01, SAFE-06, OPS-01, OPS-02 | Two entries in the security policy, and a service worker on each device                       | Only with a version that removes the worker    |
| 5    | MDEV-01 to MDEV-04                                              | Message format 4, new tables on the server and in the browser                                 | **No.** A copy of the database is needed first |
| 6    | SUP-01, SUP-02, REL-01, REL-02, OPS-04, OPS-05, REV-01, REV-02  | A published version                                                                           | A release cannot be taken back, only replaced  |
| 7    | PUSH-01, AI-01, CALL-01, VER-01, KEY-01, OPS-03                 | Depends on the decisions                                                                      |                                                |

Part 5 is the largest and may also come after part 6, if a release is wanted sooner. It would then be release 2.1 or 3.0.

## Rules for every part

- Private keys never leave their device, and the server never gets readable content.
- Data of older versions stays usable. A test starts with stored data from the version before.
- Messages in format 3 stay readable for at least 30 days after format 4 is first sent.
- No new package without its reason, licence and a check of the browsers.
- **Stop and ask** if a cryptographic decision is missing, data could be lost, or an acceptance test cannot be met.
- A task is finished when its row in the acceptance matrix is met: code, tests that failed before, documents.

## Next part

**Part 2: SAFE-01 to SAFE-04.** It needs no decision, no new package and no change of stored data. SAFE-02 has to be in use for a while before
any new message format, because a page can only follow a request to reload if it already knows that request.
