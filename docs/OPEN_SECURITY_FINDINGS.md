# Open security findings

What is known to be wrong, weak or untried on 28 December 2026. For the [review from outside](EXTERNAL_SECURITY_REVIEW_PACKAGE.md), and for everybody who thinks about using the code. **The authors found all of this themselves, with a lot of help from an AI. It is not the result of an audit, and it is surely not complete.**

- **How serious** is our own estimate. A reviewer may see it differently.
- **Known:** "Tried" means that we made it happen. "Read" means that it follows from the code or the design.
- A finding is only closed with a test and a date. Findings from outside get a table of their own, with the name of whoever found them, if they agree.

## Faults that can be fixed

| No.      | Finding                                                                                                                    | How serious | Known          | Next step                                                |
| -------- | -------------------------------------------------------------------------------------------------------------------------- | ----------- | -------------- | -------------------------------------------------------- |
| **F-06** | `main` can be changed without a pull request and without tests (SAFE-05)                                                   | Medium      | Seen on GitHub | A setting that only the owner can make                   |
| **F-07** | Visitors with IPv6 may share one login limit behind Docker (OPS-05), so one could shut out others                          | Low         | Read           | Needs a Linux server                                     |
| **F-08** | Nobody has registered `@e2ee-chat` on npm. A wrong version number could fetch a stranger's package. The release stops then | Low         | Read           | [SBOM](SBOM.md#one-risk). Only the owner can register it |

## Weaknesses of the design

They are known and stay, unless a reviewer says that they must not. The [threat model](THREAT_MODEL.md#known-weaknesses) has more, and smaller ones.

| No.      | Weakness                                                                                                                                                                        | How serious   | Why it is there                                                                      |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------ |
| **W-01** | **Whoever controls the server can deliver a changed page** that reads everything                                                                                                | **High**      | True for every encryption in a web page. No protection exists here                   |
| **W-02** | **Without a compared safety number, a server that lies from the start is in the middle.** Nothing forces people to compare                                                      | **High**      | Trust on first use. There is no key transparency. The one in the Lab is a simulation |
| **W-03** | The protocol is our own adaptation of X3DH and the Double Ratchet to P-256. **No proof, no formal model, no outside look**                                                      | Unknown       | Web Crypto has P-256 everywhere                                                      |
| **W-04** | Private keys and sessions in the browser are not encrypted by the passphrase. A copy of the files may be enough to log in and read later messages                               | Medium        | Non-extractable keys cannot be wrapped                                               |
| **W-05** | The identity and signing keys are never replaced. A theft ends only with a new account, or with a recovery, where devices are on                                                | Medium        | Not built                                                                            |
| **W-06** | Whoever steals a device's keys can pretend to be anybody **to that device** (key compromise impersonation)                                                                      | Medium        | Comes with X3DH                                                                      |
| **W-07** | First messages without a one-time prekey can be opened by somebody who steals the recipient's keys within about 37 days. The server can cause this by saying that none are left | Medium        | As in X3DH                                                                           |
| **W-08** | If the storage of the browser is set back to an older copy, used keys come back, and nothing notices                                                                            | Low           | A page has no counter that cannot be set back                                        |
| **W-09** | The root key is stored as bytes, and chain and message keys are bytes for a moment while they are worked out. A harmful script could copy them                                  | Low           | Web Crypto takes the salt of HKDF, and gives the result of HMAC, only as bytes       |
| **W-10** | The passphrase is protected with PBKDF2 and not with Argon2id                                                                                                                   | Low           | Web Crypto does not have it                                                          |
| **W-11** | A server that holds back a removal from a group keeps others writing to the removed person                                                                                      | Medium        | There is no order that a server cannot influence                                     |
| **W-12** | Members of a group can get different texts from the same sender                                                                                                                 | Low           | Each copy is encrypted for itself                                                    |
| **W-13** | The signed list of group changes, and its rule for two changes at once, is our own design                                                                                       | Unknown       | [Why not MLS](GROUP_PROTOCOL_DECISION.md)                                            |
| **W-14** | The server sees who writes to whom, when, how often, and can guess groups                                                                                                       | Medium        | [Metadata](THREAT_MODEL.md#metadata)                                                 |
| **W-15** | Not safe against quantum computers, also for messages recorded today                                                                                                            | Medium, later | Signal has added protection. We have not                                             |
| **W-16** | Signatures on group changes and lists can be shown to others as proof                                                                                                           | Low           | They have to be checked by everybody                                                 |

## Open questions behind a switch

These parts are built, tested by us, and off. **Each has questions that only somebody independent can answer.**

| Part            | Off by                                                        | Questions                                                                                                                          |
| --------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Several devices | There is no setting for it. `devicesPerUser` in the code is 1 | [Nine](MULTIDEVICE_THREAT_MODEL.md#questions-for-the-reviewer)                                                                     |
| Calls           | `CALLS` is off                                                | [Five](CALLING_REVIEW_PACKAGE.md#the-five-questions). The [register](CALLING_FINDINGS_REGISTER.md) has what was found before       |
| Groups of 50    | `LARGE_GROUPS` is off                                         | [Five](GROUP_PROTOCOL_REPORT.md#questions-for-a-reviewer), and [open points](GROUP_MIGRATION_PLAN.md#before-kind-2-is-switched-on) |
| Pushes          | `PUSH` is off                                                 | What they reveal: [security of pushes](PUSH_NOTIFICATION_SECURITY.md)                                                              |

## Not tried

A missing test is not a passed one.

- **Safari and real phones.** WebKit was tested, but only as the build that comes with the test tool.
- A public server with real traffic, and an attack on it by somebody else.
- Side channels, such as times or memory, in the browser's cryptography or in ours.
- A formal model of the protocol, for example with ProVerif or Tamarin.
- Long runs with random input (fuzzing). There are short ones, with thousands of cases.
- What is left on the disk after deleting.

## Closed

| Date             | What                                                                                                                                           | Where                                                                                                       |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 26 December 2026 | Two readings of the calls with an AI, the second with nine findings. One was serious. What was confirmed is fixed                              | [Register](CALLING_FINDINGS_REGISTER.md)                                                                    |
| 28 December 2026 | Three formats were only in the code, not in the documents: linking, the recovery file, and messages about calls                                | [PROTOCOL.md](PROTOCOL.md#exact-bytes), [MESSAGE_FORMAT.md](MESSAGE_FORMAT.md#content)                      |
| 28 December 2026 | **F-01:** an old profile could come back, also with an old statement about groups. The time decides now                                        | `apps/web/test/order.test.ts`: "an old profile"                                                             |
| 28 December 2026 | **F-02:** the same for pinned messages. Tried before the fix, and true                                                                         | The same file: "an old pin"                                                                                 |
| 28 December 2026 | **F-03:** the server could undo a block on the user's other device. Tried before the fix, and true. Now an older statement cannot lift a block | The same file: "a contact that was blocked on another device"                                               |
| 28 December 2026 | **F-04** (SAFE-01): a warning of the system named the contact although names were off                                                          | `apps/web/test/media.test.tsx`: "names nobody outside the app", `apps/web/e2e/chat.e2e.ts`: "a swapped key" |
| 28 December 2026 | **F-05** (SAFE-03): the check of a backup did not notice changed content. It compares hashes now                                               | `apps/server/test/backup.test.ts`: "notices one changed byte"                                               |

Older ones are in the [final audit](AEGIS_FINAL_AUDIT.md), which was done by us and is not an audit from outside.

## Findings from outside

**None. Nobody outside has looked yet.**
