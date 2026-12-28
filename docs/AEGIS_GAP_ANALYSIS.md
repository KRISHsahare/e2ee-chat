# AEGIS: gap analysis

> **28 December 2026:** the text below is from 25 December, with dated notes. What is open today is in [AEGIS_REMAINING_ISSUES.md](AEGIS_REMAINING_ISSUES.md).

The state on 25 December 2026, commit `9ad7023`. It follows from the [feature inventory](AEGIS_COMPLETE_FEATURE_INVENTORY.md). Nothing here has been
built. IDs such as `SAFE-01` are requirements in the [acceptance matrix](AEGIS_ACCEPTANCE_MATRIX.md).

Each finding says how it is known: **Tried** means reproduced by running the code, **Read** means it follows from the code,
and **Seen** means GitHub shows it.

## 1. Faults and weak spots in what exists

None of them reveals the text of a message.

| ID      | Finding                                                                                                                                                                                                                                                                                                                             | Known | Severity | Priority |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | -------- | -------- |
| SAFE-01 | With "Show who wrote" off, a security warning outside the browser still names the contact. The comment in `apps/web/src/ui/texts.ts` says that such warnings only appear inside the app, but `apps/web/src/ui/Notices.tsx` also sends them to the system **Closed on 28 December 2026** ([test report](AEGIS_FINAL_TEST_REPORT.md)) | Tried | Low      | P0       |
| SAFE-02 | An old page cannot be told that it is outdated. The [plan](AEGIS_MASTER_PLAN.md#8-migration-risks) promises that each page sends its version and the server asks for a reload. The code does not have it. Any new message format needs it first. **Built on 25 December 2026**                                                      | Read  | Medium   | P0       |
| SAFE-03 | The check of a server backup compares only the size of each file. A file with changed content passes. People would later see a damaged file, because the app checks its hash **Closed on 28 December 2026** ([test report](AEGIS_FINAL_TEST_REPORT.md))                                                                             | Tried | Low      | P0       |
| SAFE-04 | CI restores a backup in Docker, but then only asks whether the server is healthy. It would also pass if the restored data were empty **Corrected on 28 December 2026,** and not yet run on GitHub                                                                                                                                   | Read  | Low      | P0       |
| SAFE-05 | `main` can be changed without a pull request and without passing tests                                                                                                                                                                                                                                                              | Seen  | Medium   | P0       |
| SAFE-06 | A backup that is killed in the middle leaves a `.part` folder behind, and nothing cleans it up **Closed on 28 December 2026** ([test report](AEGIS_FINAL_TEST_REPORT.md))                                                                                                                                                           | Read  | Low      | P2       |
| OPS-01  | `/health` answers "ok" while the database is only locked, because its question does not read a table **Closed on 28 December 2026** ([test report](AEGIS_FINAL_TEST_REPORT.md))                                                                                                                                                     | Tried | Low      | P2       |
| OPS-02  | A large backup can make the server refuse new messages for seconds                                                                                                                                                                                                                                                                  | Read  | Low      | P2       |
| OPS-05  | Visitors with IPv6 may share one limit behind Docker, so one person could use up the login limit of others. It needs a Linux server to try                                                                                                                                                                                          | Read  | Low      | P2       |
| OPS-03  | The address of a compressed script with something after `?` is changed wrongly. The app itself never asks that way **Closed on 28 December 2026** ([test report](AEGIS_FINAL_TEST_REPORT.md))                                                                                                                                       | Read  | Low      | P3       |
| OPS-06  | With a full disk, `/health` still answers "ok", although nothing can be stored. Found on 27 December 2026 ([report](REAL_WORLD_VALIDATION_REPORT.md)) **Closed on 28 December 2026** ([test report](AEGIS_FINAL_TEST_REPORT.md))                                                                                                    | Tried | Low      | P2       |
| OPS-07  | With a full disk, a message stays at "Sending" and the app says "Connected", without a reason. Nothing is lost. Found on 27 December 2026 **Closed on 28 December 2026** ([test report](AEGIS_FINAL_TEST_REPORT.md))                                                                                                                | Tried | Low      | P2       |
| UX-04   | After signing up, the keyboard is on no field, and "Find someone by username" is 7 presses of Tab away. Found on 27 December 2026 **Closed on 28 December 2026** ([test report](AEGIS_FINAL_TEST_REPORT.md))                                                                                                                        | Tried | Low      | P3       |
| UX-01   | "Blocked" is shown before the server knows about it. **Closed on 25 December 2026**                                                                                                                                                                                                                                                 | Read  | Low      | P2       |
| UX-03   | If the keyboard is on a notice when its time is over, the next key press starts at the top of the page. **Closed on 25 December 2026**                                                                                                                                                                                              | Read  | Low      | P2       |

One more small point has no ID: a wrong `METRICS_HOST` stops the start with an error that does not name the setting.

**Known and accepted** are the points in the [threat model](THREAT_MODEL.md#known-weaknesses). The most important one stays: whoever controls the server can send
a changed page (A7).

## 2. The fourteen areas

Effort is relative: S is one small change, M a few files, L a whole part, XL several parts.

| #   | Area                        | What exists                                         | Recommendation                                      | Effort | Priority | Waits for                  |
| --- | --------------------------- | --------------------------------------------------- | --------------------------------------------------- | ------ | -------- | -------------------------- |
| 1   | Several devices             | A design, nothing in code                           | Decide on the protocol, then build                  | XL     | P1       | Decision 1, SAFE-02        |
| 2   | Padding of text             | Padding for files, and a format that tolerates it   | Build                                               | S      | P1       | Decision 2                 |
| 3   | Key transparency            | A check of our own keys                             | A simulation in the Lab, never a claim for the chat | M      | P2       | Nothing                    |
| 4   | Rest of the Security Lab    | Five experiments, eight attacks, eight explanations | Several messages in one step, and forward secrecy   | M      | P2       | Nothing                    |
| 5   | Interface                   | A complete design for phones to desktops            | Polish and tests with people, no redesign           | M      | P2       | People for the tests       |
| 6   | Animations                  | One motion system, reviewed                         | Close the four optional points, add nothing new     | S      | P2       | Nothing                    |
| 7   | Voice and video calls       | Nothing                                             | Postpone                                            | XL     | P3       | Decision 6, a relay server |
| 8   | Privacy-first AI            | Nothing                                             | Define first. Only on the device                    | L      | P3       | Decision 3                 |
| 9   | Installing as an app (PWA)  | Icon and colours only                               | Build together with area 10                         | M      | P2       | Decision 5                 |
| 10  | Use without a connection    | Reading and writing work while the page is open     | Let the page open without a connection              | M      | P2       | Decision 5                 |
| 11  | Push notifications          | Notices while the page is open                      | Decide after 9 and 10                               | L      | P3       | Decision 4, areas 9 and 10 |
| 12  | Production                  | A tested Docker setup, never on a public server     | Try it on a real server                             | M      | P1       | Decision 7, a server       |
| 13  | Independent review          | Documents that a reviewer can use                   | Ask for one after area 1 is decided                 | L      | P1       | A person outside           |
| 14  | Builds that can be repeated | Locked packages, pinned actions, audits             | Digests, bill of materials, published hashes        | M      | P1       | Nothing                    |

### 1. Several devices

- **Gap:** the server deletes a message as soon as the first device has confirmed it, a user has one identity, and only one tab may use an account. All three
  assume one device.
- **Cost:** message format 4, new tables on the server and in the browser, delivery for each device, and groups that count devices instead of people.
- **Risk:** the highest of all areas. It touches identities, and a person can be tricked into linking someone else's device.
- **Why the decision comes first:** if the chat moves to a reviewed library later, everything built for the own protocol is thrown away.
- **Must stay true:** private keys never leave their device, safety numbers of existing contacts do not change, and messages in format 3 stay readable.

### 2. Padding of text

- **Gap:** the server sees the exact length of every text (finding A20). "Yes" and "No" can be told apart.
- **Tried:** the version of today reads a message with an extra field, or with extra spaces after it, exactly as before. So padding needs no new format, and old
  copies of the app keep working.
- **Proposal:** the same sizes as for files (Padmé), with a smallest size of 256 bytes, for every kind of content. Then a reaction, a receipt and a short text look alike.
- **Limit:** the time and number of messages stay visible, and long texts still show their rough length.
- **Status, 25 December 2026:** [designed](MESSAGE_PADDING_DESIGN.md) in part 5A, not built. Measuring showed that 256 is too small for groups and copies for own devices. The design proposes 512 and doubling instead of Padmé, and leaves the choice to the owner. The owner approved it on the same day, and part 5B built it.

### 3. Key transparency

A log that only its own server checks proves nothing. The Lab can show honestly how an append-only log works, and how two people find out that a server told them
different things. It has to be marked as a simulation, like the plan for device linking. The chat must not claim to have it. **Built on 25 December 2026** ([more](KEY_TRANSPARENCY_LAB.md)).

### 4. Rest of the Security Lab

- One step shows only one message, so Bob's answers in "Device compromise" are missing. **Closed on 25 December 2026.**
- There is no step that shows forward secrecy: what a thief of today's keys **cannot** read. **Closed on 25 December 2026.**
- The reading time of "Play" is a guess. **Still true, but since 25 December 2026 there is a speed control.** See the [completion report](SECURITY_LAB_COMPLETION_REPORT.md).

### 5. Interface

The design is complete and passes the automatic checks. What is left is small:

- No service checks what a person sees: no screen reader, no real phone, no Safari on an iPhone.
- A photo or the message box can sit close to the curved edges of a phone, because the page does not ask for the whole screen (`viewport-fit`). This only matters
  once AEGIS can be installed.
- Scanning a safety number inside the app is missing. It would need the camera, which is blocked on purpose.
- Long chats: the page keeps all loaded messages. It was never measured with thousands.

### 6. Animations

Four optional points of the [review](AEGIS_ANIMATION_REVIEW.md) are open: times written twice, notices that leave with motion after a key press, pages on phones that fade in each time,
and small controls in the Lab that only turn paler. More motion would make the app worse.

### 7. Voice and video calls

- **Gap:** nothing exists. The page forbids the camera, and the server has no part in calls.
- **Cost:** WebRTC in the browser, new kinds of content to start a call, and a relay server (TURN) that runs all the time.
- **Privacy:** a direct call shows each person's network address to the other. Hiding it means sending every call through the relay, which costs a lot of bandwidth.
- **Recommendation:** postpone. It is a large part that few people who look at the project would judge it by, and it adds a second kind of encryption to explain.
- **Status, 26 December 2026:** the owner approved the [design](CALLING_PROTOCOL_DECISION.md). Calls between two people are [built and switched off](CALLING_IMPLEMENTATION_REPORT.md). The "gap" above describes the day it was written.

### 8. Privacy-first AI

- **Gap:** no document says what it should do.
- **Firm limit:** text may not leave the device in readable form, so neither our server nor a company may run it.
- **Cost of a model in the browser:** a download of many megabytes, WebAssembly or the graphics card, and changes to the security policy. Results differ between devices.
- **Cheaper alternative:** help without a model, for example a warning about a link whose address differs from its text. It should then not be called AI.
- **Recommendation:** define one task and how to measure it, then make a small trial.
- **Status, 26 December 2026:** a [plan](AEGIS_INTELLIGENCE_PLAN.md) names search by meaning as this task. The owner approved it. Only a search with fixed rules is built, without AI. The "gap" above describes the day it was written.

### 9 and 10. Installing, and use without a connection

- **Today:** messages wait and are sent later, and the history can be read, but only while the page is open. After a reload without a connection, the browser shows
  its own error page.
- **What is needed:** a manifest, a service worker that keeps the page's files, and two more entries in the security policy, which blocks both today.
- **Security side:** the service worker decides which code runs. That can make a changed page easier to notice, but a mistake would keep an old, faulty version
  alive on every device. SAFE-02 has to come first.
- **It is no solution for A7.** The server still delivers the first version and each update.
- **Status, 27 December 2026:** a [design](PWA_ARCHITECTURE.md) was approved. It is built since the same day: AEGIS can be installed and opens without a connection ([report](PWA_IMPLEMENTATION_REPORT.md)). Real phones are not tried. The design disagrees with the text above in one point: a worker does **not** make a changed page easier to notice, because the same server delivers the worker.

### 11. Push notifications

- **Gap:** no notice arrives while the page is closed.
- **Privacy:** push goes through a service of the browser's maker. That service learns that a device got something, and when. The content can stay empty.
- **Recommendation:** only after 9 and 10, off unless a person turns it on, with a plain explanation, and without any name or text.
- **Status, 27 December 2026:** built, and off at the server and for each user ([design](PUSH_NOTIFICATION_SECURITY.md), [report](PUSH_IMPLEMENTATION_REPORT.md)). One cost is not named above: the server learns the kind of each message.

### 12. Production

The setup was tried on one computer. Open are a real domain and certificate, a Linux server, nightly backups to another place, and alerts that reach someone.
A public demonstration must say on its first page that it is educational and not reviewed.

### 13. Independent review

Nobody outside the project has read the protocol or the code. No part of this work can replace that. The own second implementation of the protocol only shows that
the documents and the code agree. **Until a review is done, no document or screen may call AEGIS secure for real use.**

### 14. Builds that can be repeated

**Since 27 December 2026,** the digests, the lists and the comparison exist, and the signing is written but has not run ([process](RELEASE_PROCESS.md)). The table is the state before.

| Part                             | Today                                             | Missing                                                   |
| -------------------------------- | ------------------------------------------------- | --------------------------------------------------------- |
| npm packages                     | Fixed versions with hashes, audited on every push |                                                           |
| GitHub Actions                   | Pinned to a commit                                |                                                           |
| Base images in Docker            | Named by tag (`node:24-alpine`, `caddy:2-alpine`) | A digest, so that the same name cannot change its content |
| List of what is in a release     | None                                              | A bill of materials                                       |
| Proof where an image comes from  | None. No image is published                       | A signed image with its origin                            |
| Comparing the page with the code | None                                              | Published hashes, and a second build that gives the same  |
| Update requests                  | Three from Dependabot wait                        | See below                                                 |

The three update requests (Node.js 26, its types, Prometheus 3.17) fail in WebKit, and one also in Chrome. They are based on a state 43 commits ago, from before the
tests for WebKit were repaired, so their results say little. They have to be brought up to date and run again. Node.js 26 would also need a new round of all tests.

## 3. Decisions that only the owner can make

| #   | Decision                               | Recommendation                                                                                                                                                             | Blocks         |
| --- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| 1   | Own protocol, or a reviewed library    | **Decided on 25 December 2026: the own one.** Keep the own one, because this is a portfolio project and the Lab explains it. Change only if people are meant to rely on it | Area 1         |
| 2   | Padding inside the encryption          | Yes, as described in area 2                                                                                                                                                | Area 2         |
| 3   | What "privacy-first AI" should do      | One small task on the device, or leave it out                                                                                                                              | Area 8         |
| 4   | Use the push service of browser makers | Later, off by default                                                                                                                                                      | Area 11        |
| 5   | A service worker that keeps the page   | Yes, after SAFE-02                                                                                                                                                         | Areas 9 and 10 |
| 6   | Calls, and a relay server for them     | Not now                                                                                                                                                                    | Area 7         |
| 7   | A public server, and who may use it    | A demonstration with invented accounts                                                                                                                                     | Area 12        |

## 4. What no program can finish

Real phones, Safari on an iPhone, a real microphone, a screen reader, a public server, protection of `main`, and an independent review. These stay open until a
person has done them. Nobody may tick them because a similar automatic test passed.
