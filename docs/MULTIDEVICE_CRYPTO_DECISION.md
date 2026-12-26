# Decision: which cryptography for several devices

- **Status: path A was approved by the owner on 25 December 2026. Nothing is built yet.** Task: GATE-01.
- **Who decides:** the owner of the project.
- **Belongs to it:** [architecture](MULTIDEVICE_ARCHITECTURE.md), [threat model](MULTIDEVICE_THREAT_MODEL.md), [migration plan](MULTIDEVICE_MIGRATION_PLAN.md).

## The approval

**The owner approved path A on 25 December 2026, with the suggested defaults, on the condition that someone outside the project reviews the design before linking is switched on.**

| Point    | State                                                                                    |
| -------- | ---------------------------------------------------------------------------------------- |
| D1 to D7 | Approved with the recommended default, as in the [list](#what-the-decision-has-to-cover) |
| D8       | **Open. There is no reviewer yet.** Until there is one, linking stays off                |

The rest of this page is the proposal as the owner saw it.

## The question

An account belongs to one browser today. If that browser loses its data, the account is gone. Several devices for each account change the identity of a
user, the message format, delivery, groups and the database. Should AEGIS **extend its own protocol (path A)** or **move to an existing implementation
(path B)**?

## Recommendation

**Path A, with three conditions.** AEGIS is a portfolio and teaching project, and its Security Lab shows the real code.

1. **AEGIS stays labelled as educational and not audited.** Several devices do not change that.
2. **Someone outside the project reviews the specification before linking is switched on.** This document is not such a review.
3. **Only the first device can add or remove devices.** This keeps the new part small.

**If the only question were which one protects real secrets better, the answer would be path B.** Its ratchet was audited, has been studied in public, and
serious problems get found and fixed. If real people are ever meant to rely on AEGIS, choose B, or tell them to use Signal.

### Decision table

"Good", "medium" and "weak" are our judgement, based on the facts further down.

| Question                               | A: own protocol              | B1: Matrix SDK                  | B2: MLS library              | C: build nothing yet           |
| -------------------------------------- | ---------------------------- | ------------------------------- | ---------------------------- | ------------------------------ |
| Review by others                       | **Weak.** None               | **Medium.** Only the ratchet    | **Medium.** OpenMLS only     | Weak, as today                 |
| Solves identity and linking of devices | We design it                 | **Good.** Built in              | **Weak.** We design it       | No                             |
| Contacts stay verified                 | **Good**                     | **Weak.** New keys for everyone | **Weak.** New keys           | Good                           |
| Private keys that scripts cannot copy  | **Good**                     | **Weak.** In WebAssembly memory | Depends on the library       | Good                           |
| Security policy of the page            | **Good.** Unchanged          | Medium. Must allow WebAssembly  | Medium, except ts-mls        | Good                           |
| Work on the server                     | Medium                       | **Weak.** Matrix-style requests | **Weak.** Must order changes | None                           |
| Groups                                 | Medium. More copies          | **Good.** One copy              | **Good.** One copy           | Good                           |
| Download                               | **Good.** Small              | **Weak.** 1.3 MB more           | Medium                       | Good                           |
| Maintenance                            | Ours alone                   | Frequent updates, some urgent   | Frequent updates             | None                           |
| The Lab shows the real code            | **Good**                     | **Weak**                        | **Weak**                     | Good                           |
| License                                | MIT                          | Apache-2.0, fits                | MIT, fits                    | MIT                            |
| **Result**                             | **Recommended, conditional** | **If people are to rely on it** | No                           | Valid, if there is no reviewer |

**The honest weak point of the recommendation:** one of the project's rules asks for "established and appropriately reviewed cryptographic
implementations". Path A follows it for the primitives, which come from the browser, but not for the protocol on top. That was already true. More devices make it
matter more, because linking is where even experts make mistakes, as [below](#what-happened-to-the-matrix-sdk-this-month).

## What the decision has to cover

Approving path A means deciding these points too. Each has a default:

| #   | Point                           | Recommended default                                                        | Alternative                                                     |
| --- | ------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------- |
| D1  | Path                            | A                                                                          | B1 for real use, or C                                           |
| D2  | What the account key is         | The signing key of the first device. Safety numbers stay the same          | A new key for the account. Cleaner, but everyone compares again |
| D3  | How many devices                | 3                                                                          | 5. A group message then needs up to 99 copies instead of 59     |
| D4  | Who shows the QR code           | The **old** device. This is the opposite of the picture in the request     | The new device, as Signal did when it was attacked              |
| D5  | Lost first device               | An optional recovery file with a code. Contacts are asked to compare again | No recovery, as today                                           |
| D6  | A first device that is not used | After 45 days, contacts stop writing to the linked devices                 | No limit. A stolen device could then stay linked unseen         |
| D7  | What a new device gets          | The user chooses: nothing, or the chats without files                      | Never any history                                               |
| D8  | Who reviews the specification   | **Open.** The owner has to find someone                                    | Without a reviewer: option C, or only behind a switch for tests |

## Path A: extend the own protocol

### What exists

- X3DH and the Double Ratchet, adapted to P-256, in `packages/crypto` (15 files without tests, only Web Crypto). Signatures have labels for each purpose, and formats have versions.
- Private keys are created as non-extractable. We checked again that exporting one fails.
- **No outside review.** The authors found and fixed their own mistakes, which is not the same.

### What would be new

A signed list of devices, a linking step, message format 4, and a recovery key. All of it uses functions that are already there: ECDSA signatures, HKDF, AES-GCM and the
ratchet. **No new algorithm.** But the way they are put together is new, and that is a protocol. It needs a review like any other.

### Assessment

| Topic                | Assessment                                                                                                                                                                          |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Security assumptions | P-256, SHA-256 and AES-GCM hold. The browser and the page are genuine. Users compare safety numbers. The first device is not stolen. **Our own combination has no mistake**         |
| Compatibility        | Identities, safety numbers and history stay. Format 4 is separate from format 3. Nothing works with other messengers, as today                                                      |
| Maintenance          | No library to update. Every mistake is ours to find. No post-quantum protection unless we add it                                                                                    |
| Migration risk       | Medium. New tables, new format, and old pages that throw away what they cannot read. See the [migration plan](MULTIDEVICE_MIGRATION_PLAN.md)                                        |
| License              | MIT, no new dependency. Scanning a QR code with the camera would need a small decoder, because `BarcodeDetector` is missing in Firefox, off in Safari, and not in Chrome on Windows |

## Path B1: the Matrix SDK for browsers

`@matrix-org/matrix-sdk-crypto-wasm` 19.3.1, of 17 December 2026. It is `matrix-sdk-crypto` 0.21.0 with vodozemac 0.12.0, written in Rust.

| Topic           | Facts                                                                                                                                                                                                                                                                                                                                                            |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Device identity | Each device has its own keys. Three account keys sign the devices and other users ("cross-signing"). Comparing by emoji or QR code, removal, recovery and backup exist                                                                                                                                                                                           |
| Groups          | Megolm: one encrypted copy for everyone, and a new key when members or devices change. The key goes to each device separately. A stolen group key opens all later messages until it is replaced, so it is weaker than our groups                                                                                                                                 |
| Maintenance     | Active: 77 versions since July 2023, 19 of them major. The last three major versions came in January, March and November 2026                                                                                                                                                                                                                                    |
| Audit           | [Least Authority, 2022](https://leastauthority.com/static/publications/LeastAuthority-Matrix_vodozemac_Final_Audit_Report.pdf), **vodozemac only**: 10 issues, 8 resolved. The two others are secrets in memory and short authentication tags. Bindings were out of scope. **We found no public audit of `matrix-sdk-crypto`**, which holds the device logic     |
| Research        | [Albrecht, Celi, Dowling and Jones](https://doi.org/10.1109/sp46215.2023.10351027) showed practical attacks on Matrix clients in 2023. [Albrecht, Dowling and Jones](https://doi.org/10.1109/sp54263.2024.00075) analysed the core in 2024. [Another paper](https://arxiv.org/abs/2408.12743) modelled Olm and Megolm. We only read the abstract of the last one |
| Browser support | WebAssembly needs `'wasm-unsafe-eval'` in the security policy: [Chrome 97, Firefox 102, Safari 16](https://github.com/mdn/browser-compat-data/blob/main/http/headers/Content-Security-Policy.json)                                                                                                                                                               |
| Size            | 4.9 MB, **1.32 MB compressed**, plus 0.47 MB of JavaScript before compression. The whole script of AEGIS's chat page is 130 KB compressed                                                                                                                                                                                                                        |
| API             | Large (104 classes) and typed. It does no network requests itself, but expects a server that answers like Matrix: nine kinds of requests, rooms, and lists of changed devices                                                                                                                                                                                    |
| License         | Apache-2.0, fits this MIT project                                                                                                                                                                                                                                                                                                                                |

### What happened to the Matrix SDK this month

On 17 December 2026 [five advisories rated critical](https://github.com/matrix-org/matrix-rust-sdk/security/advisories) were published together. They are fixed in 0.20.1. Our
summary:

| Advisory                                                                                                     | What a dishonest server could do                                         |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| [GHSA-847h-2gmw-xp5h](https://github.com/matrix-org/matrix-rust-sdk/security/advisories/GHSA-847h-2gmw-xp5h) | Slip in its own account key while a user links a device **by QR code**   |
| [GHSA-88h7-52fr-r3r8](https://github.com/matrix-org/matrix-rust-sdk/security/advisories/GHSA-88h7-52fr-r3r8) | Add a second account key, which was then trusted                         |
| [GHSA-45gv-27rj-p9hg](https://github.com/matrix-org/matrix-rust-sdk/security/advisories/GHSA-45gv-27rj-p9hg) | Replace a running comparison by emoji with another one                   |
| [GHSA-f7mj-mq4w-h54w](https://github.com/matrix-org/matrix-rust-sdk/security/advisories/GHSA-f7mj-mq4w-h54w) | Have its own identity marked as verified when a recovery key is entered  |
| [GHSA-5wm5-prvm-whmh](https://github.com/matrix-org/matrix-rust-sdk/security/advisories/GHSA-5wm5-prvm-whmh) | Read old room messages. In `matrix-sdk`, not in the package for browsers |

Two conclusions, and they pull in different directions:

- **Against "popular means secure":** all of these were in linking, comparing and recovery, exactly what we would use it for.
- **Against us as well:** these are mistakes of specialists, with many readers. **Our own version can have the same ones, and fewer people would notice.** The
  [threat model](MULTIDEVICE_THREAT_MODEL.md#mistakes-of-others-to-test-for) turns each of them into a test.

Earlier advisories, all in the same list: spoofed senders (high, June 2026 and June 2025), and several of medium and low severity. For vodozemac itself there are two of medium and three of
low severity. In [February 2026](https://matrix.org/blog/2026/02/analysis-of-reported-issues-in-vodozemac/) a researcher reported that it accepted keys that lead to an all-zero secret. The maintainers disputed the impact and
[added the check in version 0.10.0](https://github.com/matrix-org/vodozemac/blob/main/CHANGELOG.md).

### Assessment

| Topic                | Assessment                                                                                                                                                                         |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Security assumptions | Curve25519 and the Matrix protocols hold. The library is used as intended, though our server is not a Matrix server. Nobody has reviewed that combination                          |
| Compatibility        | **Everyone gets a new identity.** Our keys are P-256 and cannot be exported, so they cannot move. Every contact has to be compared again, and groups are made anew                 |
| Loss                 | Keys live in WebAssembly memory, and the API can export some of them. A harmful script in the page could copy them. Today it can only use them, except the root key of the ratchet |
| Maintenance          | Updates several times a year, some urgent. We depend on a project whose needs come from Matrix                                                                                     |
| Migration risk       | High. Server, storage, groups, safety numbers, passphrase and Lab all change at once                                                                                               |

## Path B2: MLS, and other libraries

MLS ([RFC 9420](https://www.rfc-editor.org/rfc/rfc9420)) is a standard for groups in which each device is a member. It does **not** solve our main problem: which devices belong to a user is left to the
application, and [RFC 9750, section 6.7](https://www.rfc-editor.org/rfc/rfc9750#section-6.7) says that a new device gets no history from the protocol. The server also has to put changes in order.

| Library                                                                            | License      | In browsers                        | Reviews and advisories                                                                                                                                                                       | Verdict                                           |
| ---------------------------------------------------------------------------------- | ------------ | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| [OpenMLS](https://github.com/openmls/openmls) 0.10.0                               | MIT          | Built but not tested by its makers | [SRLabs audit, 2026](https://blog.openmls.tech/posts/2026-05-27-independent-audit/): 8 findings, one high. All fixed but one of low severity. Since then 1 high, 3 medium and 1 low advisory | Best choice for large groups later                |
| [ts-mls](https://github.com/LukaJCB/ts-mls) 2.0.1                                  | MIT          | Yes                                | Its README says there was no formal audit. **10 advisories since August 2026**, two high. In one, a removed member could read on                                                             | No better reviewed than our code                  |
| [core-crypto](https://github.com/wireapp/core-crypto) 12.0.0, by Wire              | GPL-3.0      | Yes                                | Not examined, because of the license                                                                                                                                                         | Would change the license of this project          |
| [libxmtp](https://github.com/xmtp/libxmtp), browser SDK 8.0.0                      | MIT          | Yes, 50 MB unpacked                | [Reviewed by NCC Group](https://www.nccgroup.com/research/public-report-xmtp-mls-implementation-review/) in 2024. One high advisory                                                          | Tied to its own network and blockchain identities |
| [mls-rs](https://github.com/awslabs/mls-rs)                                        | Apache-2.0 * | No package found                   | Not examined                                                                                                                                                                                 | We would have to maintain the build               |
| [libsignal](https://github.com/signalapp/libsignal) 0.110.0                        | AGPL-3.0     | No                                 | "Use outside of Signal is unsupported"                                                                                                                                                       | Ruled out                                         |
| [signal-wasm](https://github.com/getmaapp/signal-wasm) 0.110.0, not made by Signal | AGPL-3.0     | Yes                                | 13 stars, first published in January 2026. We found no audit                                                                                                                                 | Ruled out                                         |
| `@matrix-org/olm` 3.2.15                                                           | Apache-2.0   | Yes                                | No release since October 2023. Replaced by vodozemac                                                                                                                                         | Ruled out                                         |

\* As GitHub names it. Not checked further.

## Costs that were measured

With Node 24 on this computer, with the present code. Browsers and phones will be slower.

| What                                                    | Result                     |
| ------------------------------------------------------- | -------------------------- |
| Encrypt one message of 100 characters                   | 0.11 ms, 278 bytes         |
| Start a session with a new device                       | 1.5 ms, 526 bytes at first |
| Signed list with three devices                          | 1.9 KB                     |
| Copies of one message to a group of 20, one device each | 19                         |
| The same with 3 devices each                            | 59                         |
| The same with 5 devices each                            | 99                         |

**Encryption is not the limit, the server's rules are.** Its 600 messages a minute for each user would allow only 10 group messages with 3 devices, or 6 with 5.

## Risks that stay with path A

| #   | Risk                                                                           | What would settle it                                       |
| --- | ------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| U1  | **Our combination has a mistake that we do not see**                           | A review by someone outside (D8)                           |
| U2  | A user is tricked into linking an attacker's device                            | Smaller with D4, never gone. Tests with people             |
| U3  | Someone sees the linking code **and** controls the server                      | A comparison step, whose design needs the reviewer         |
| U4  | The server holds back a new list, so that a removed device still gets messages | Only shortened by D6                                       |
| U5  | A thief of the first device controls the whole account                         | True today as well. Only recovery (D5) helps               |
| U6  | Identity keys are used in formats 3 and 4 at the same time during the change   | New labels for all derived keys. A question for the review |
| U7  | No post-quantum protection. Signal has it                                      | Out of scope. Another reason for the label "educational"   |

## What this research did not do

- **No library was installed or tried.** The master plan suggests a small trial of the Matrix SDK first. It is worth it only if you lean towards B.
- Sizes and versions come from the npm registry, jsDelivr and GitHub on 25 December 2026. Advisories are only those that the projects published themselves.
- The full SRLabs and NCC reports, WhatsApp's technical paper and two of the three research papers were not read.
- This is a comparison by the project itself. It is **not** an independent security review.

## Next step

Path A is approved. What comes now is in the [migration plan](MULTIDEVICE_MIGRATION_PLAN.md#steps): its step 1 has no cryptography and can start at once. The steps after it wait for the reviewer (D8).
