# Package for a security review from outside

**Status, 28 December 2026: ready to be sent. The review has not begun, and nobody is asked yet.** AEGIS is an educational project. It is not audited, not certified, and must not be used for real secrets. This package changes nothing about that.

- **No one independent has looked at any of this.** The code, the tests and the documents come from the same people, with a lot of help from an AI. Please doubt all of it, also this page.
- **Who fits:** somebody who has worked with protocols such as Signal's, or has looked for faults in cryptographic code, and who did not build AEGIS.
- **A part is a help too.** Sections 1 to 4 of the [checklist](CRYPTO_REVIEW_CHECKLIST.md) are about 1,000 lines of code, and the most important ones.

## In one minute

AEGIS is a chat with end-to-end encryption in the browser, for two people or for groups.

1. The first message agrees on a key like **X3DH**, with keys that the recipient put on the server before.
2. After that, a **Double Ratchet** gives each message its own key. Messages use **AES-256-GCM**.
3. People compare a **safety number** to find out if the server gave them the right keys.
4. A **group** is a list of changes, each signed by its author. Each member gets a copy of their own. There is no group key.

**The building blocks are those of the browser (Web Crypto), on P-256. The protocol on top is our own code,** after the texts of Signal. The libraries that we [compared](MULTIDEVICE_CRYPTO_DECISION.md) are not meant for others to use, or keep private keys where scripts can read them. This is the most important thing to know.

## What we claim, and what we do not

| We claim                                                             | Only if                                                                |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| The server cannot read texts, files, and names in profiles or groups | It delivers our unchanged page, and people have compared their numbers |
| A changed, repeated or invented message is refused                   | The same                                                               |
| Keys that are stolen now do not open earlier messages                | The history on the device is not stolen too                            |
| Later messages are safe again after a theft                          | The thief is gone, and both have written                               |
| Somebody who was removed from a group gets nothing more              | From everybody who has heard of it                                     |

**We do not claim** that the server does not know who writes to whom, that a harmful page would be noticed, that a stolen device is harmless, that writing can be denied, or that anything holds against quantum computers.

## What is in the package

| No. | Part                          | Where                                                                                             | State                                                                               |
| --- | ----------------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 1   | Specification of the protocol | [PROTOCOL.md](PROTOCOL.md)                                                                        | Complete, as far as we know. The bytes for linking and recovery were added for this |
| 2   | Format of messages            | [MESSAGE_FORMAT.md](MESSAGE_FORMAT.md)                                                            | Complete. Messages about calls were added                                           |
| 3   | Life of each key              | [Every key and secret](PROTOCOL.md#every-key-and-secret)                                          | New                                                                                 |
| 4   | Threat model                  | [THREAT_MODEL.md](THREAT_MODEL.md)                                                                | Three points added                                                                  |
| 5   | Security assumptions          | [SECURITY_ASSUMPTIONS.md](SECURITY_ASSUMPTIONS.md#what-we-assume)                                 | New                                                                                 |
| 6   | Trust boundaries              | [The same](SECURITY_ASSUMPTIONS.md#trust-boundaries)                                              | New                                                                                 |
| 7   | Identity of devices           | [Signed list](MULTIDEVICE_ARCHITECTURE.md#the-signed-device-list)                                 | Built, off                                                                          |
| 8   | Linking a device              | [Linking](MULTIDEVICE_ARCHITECTURE.md#linking), [bytes](PROTOCOL.md#exact-bytes)                  | Built, off                                                                          |
| 9   | Groups                        | [Groups](PROTOCOL.md#groups), [report](GROUP_PROTOCOL_REPORT.md)                                  | 20 people on, 50 off. MLS is [only planned](GROUP_MIGRATION_PLAN.md#step-2-mls)     |
| 10  | Backup and recovery           | [Backup](PROTOCOL.md#backup), [recovery](MULTIDEVICE_ARCHITECTURE.md#losing-the-first-device)     | Backup on, recovery off                                                             |
| 11  | Who sees which metadata       | [Who can see what](SECURITY_ASSUMPTIONS.md#who-can-see-what), [details](THREAT_MODEL.md#metadata) | New table                                                                           |
| 12  | Test vectors                  | [`vectors.json`](../packages/crypto/vectors.json), [how to use them](#test-vectors)               | New. Before, only the building blocks had some                                      |
| 13  | Tests of attacks              | [Attacks that must fail](CRYPTO_REVIEW_CHECKLIST.md#attacks-that-must-fail)                       | Exist                                                                               |
| 14  | Known limits                  | [OPEN_SECURITY_FINDINGS.md](OPEN_SECURITY_FINDINGS.md)                                            | New. One fault was found and tried while writing it                                 |
| 15  | Packages and licences         | [SBOM.md](SBOM.md), [below](#packages)                                                            | Exists                                                                              |
| 16  | Running it                    | [Assumptions](SECURITY_ASSUMPTIONS.md#operating-a-server), [DEPLOYMENT.md](DEPLOYMENT.md)         | Never on a public server                                                            |

The way of working: read the [protocol](PROTOCOL.md), answer the questions below, and only then look at our [open findings](OPEN_SECURITY_FINDINGS.md). So our view does not narrow yours.

## What to read

| Order | What                                                                                                                                                                       | Lines | Why                                                   |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ----------------------------------------------------- |
| 1     | [`handshake.ts`](../packages/crypto/src/handshake.ts)                                                                                                                      | 218   | The first agreement                                   |
| 2     | [`ratchet.ts`](../packages/crypto/src/ratchet.ts), [`key-derivation.ts`](../packages/crypto/src/key-derivation.ts)                                                         | 385   | **The heart of it, written by us**                    |
| 3     | [`message.ts`](../packages/crypto/src/message.ts), [`aes-gcm.ts`](../packages/crypto/src/aes-gcm.ts)                                                                       | 356   | What is authenticated                                 |
| 4     | [`incoming.ts`](../apps/web/src/client/incoming.ts), and `#sealForUser`, `#sealForDevices` and `#openAndSave` in [`chat-client.ts`](../apps/web/src/client/chat-client.ts) |       | How the app uses it: sessions, order, repeats, saving |
| 5     | [`groups.ts`](../apps/web/src/client/groups.ts)                                                                                                                            | 405   | Our own rules for who is a member                     |
| 6     | [`vault.ts`](../packages/crypto/src/vault.ts), [`sealed.ts`](../apps/web/src/client/sealed.ts), [`backup.ts`](../packages/crypto/src/backup.ts)                            | 423   | What lies on the disk                                 |
| 7     | [`linking.ts`](../packages/crypto/src/linking.ts), [`device-list.ts`](../packages/crypto/src/device-list.ts)                                                               | 358   | Several devices, off                                  |

`packages/crypto` has no user interface, no network code, and uses no other package.

## Questions for a cryptographer

Please answer each with "holds", "does not hold" or "could not tell", and a sentence. The first six matter most.

**The core**

1. **Q1. The agreement.** Does our form of X3DH on P-256 keep its properties? It leaves out the prefix, has separate keys for ECDH and signatures, and binds the identities only through the additional data of the first message, not in the derivation of the key.
2. **Q2. The two identity keys.** The signing key signs the ECDH key, and nothing signs the other way round. Can somebody present another person's ECDH key as part of their own identity, and gain something?
3. **Q3. The ratchet.** Is it sound to take the root key and the chain key from two HKDF calls with different labels, and to use the output of HMAC directly as an AES key?
4. **Q4. What is authenticated.** The header, then the keys of both people, and in format 4 those of both devices. Is there a way to read it differently, or a mix of formats 3 and 4 with the same identity keys that breaks something?
5. **Q5. Nonces.** Each message key is used once, with a random IV. The key of the vault is used for every record for years, also with random IVs. Is that enough for a chat?
6. **Q6. Going back.** If a browser is set back to an older copy, a message key can encrypt a second message with another IV, and its counters repeat. What exactly is lost, and should the app try to notice it?

**Around it**

7. **Q7. After a theft.** The identity keys are never replaced, and whoever has a device's keys can pretend to be anybody to it. Are our [words about it](THREAT_MODEL.md#stolen-keys) right and complete?
8. **Q8. Safety numbers.** 30 digits for each person, about 100 bits, from one round of SHA-512, sorted and joined. Is it enough against somebody who may choose many keys, and attacks many people?
9. **Q9. Linking.** The number of 20 digits is a hash over both sides' keys, without a commitment. Is it enough against a device that tries keys for five minutes? Would an established protocol be better?
10. **Q10. Groups.** Of two changes at the same moment, the one of the more senior administrator counts, otherwise the one with the lower hash. An author can choose hashes by trying. Can they gain more than being first?
11. **Q11. The passphrase.** PBKDF2 with 600,000 rounds, and at least 12 characters. Would you accept WebAssembly in the strict content policy to get Argon2id?
12. **Q12. Signatures.** One key signs logins, prekeys, lists and groups, each with its own label. A login signs 32 bytes that the server chose, and names neither server nor user. Does this open anything?

**All together**

13. **Q13.** Which sentence in our documents promises too much?
14. **Q14.** What would you change before anybody calls this ready for real use? Is "replace it with a reviewed library" the right answer?

The parts that are off have more: [nine about devices](MULTIDEVICE_THREAT_MODEL.md#questions-for-the-reviewer), [five about calls](CALLING_REVIEW_PACKAGE.md#the-five-questions), and [five about large groups](GROUP_PROTOCOL_REPORT.md#questions-for-a-reviewer).

## What is switched off

| Part               | Waits for                                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------------ |
| Several devices    | A review of sections 8 and 9. F-03 is [closed](OPEN_SECURITY_FINDINGS.md#closed)                 |
| Calls              | [Their own gate](CALLING_REVIEW_PACKAGE.md#when-the-gate-is-passed)                              |
| Groups of up to 50 | A review of section 10, and [what is open](GROUP_MIGRATION_PLAN.md#before-kind-2-is-switched-on) |
| Pushes             | Real phones, and the operator's decision. They reveal more metadata                              |

**A good answer about the core does not open these gates.** Each part needs an answer of its own.

## How to run it

You need Node.js 24. Nothing is sent to the internet, except to fetch the packages.

```sh
npm ci
npx vitest run packages/crypto          # the cryptography
npx vitest run apps/server/test/vectors.test.ts apps/server/test/interoperability.test.ts
npm test                                # everything without a browser
npm run dev                             # the app itself, at http://localhost:5173
```

[TESTING.md](TESTING.md) says which test checks what. The page `/lab.html` shows some attacks. **It is a demonstration with made-up people,** and proves nothing about the app.

## Test vectors

[`packages/crypto/vectors.json`](../packages/crypto/vectors.json) has fixed examples with all steps between: the four ECDH results, root and chain keys, whole messages in both formats, an answer after the ratchet has turned, a file, the vault, a backup, a recovery file,
a list of devices, the linking code, both numbers for comparing, and a change to a group. Bytes are in hex. **The private keys in it are public, so they must never be used.**

- **They were worked out by a second program,** written after the documents with `node:crypto`, and not by the code that they test. Our code then has to open them.
- **Both were written by the same people.** A mistake in thinking could be in both. A third version by the reviewer would say much more.
- They only cover reading. Our code chooses new random values when it writes, so its output is checked by reading it with the second program.
- The building blocks have the published examples of NIST, RFC 5869 and RFC 7914, in the tests beside the code.

## Packages

The page contains five packages from others: `idb`, `react`, `react-dom`, `scheduler` and `uqr`. The server uses `express`, `ws` and `zod`, and what these need. In all, 72 are delivered, with the licences MIT, ISC and BSD-3-Clause. **None of them does cryptography:**
that comes from the browser and from Node.js. The [list](SBOM.md) is made anew for each release. AEGIS itself has the [MIT licence](../LICENSE).

## What to send back

Please report faults privately, as in [SECURITY.md](../SECURITY.md), with the [form for one finding](CALLING_REVIEW_PACKAGE.md#the-findings). And once for the whole review:

```text
Name, or "anonymous", and may it be published:
Connection to the authors:
Date, and the commit:
Sections 1 to 16 of the checklist:   read completely / partly / not at all
Questions Q1 to Q14:                 holds / does not hold / could not tell, with a sentence each
What was not looked at:
Which switched-off parts, if any, were reviewed:
```

"I could not tell" is a useful answer.

| How serious | Means                                                                                                      |
| ----------- | ---------------------------------------------------------------------------------------------------------- |
| Critical    | The server or a stranger reads messages or passes as somebody else, although people compared their numbers |
| High        | The same with a condition, or a changed key goes unnoticed                                                 |
| Medium      | Somebody learns something that we said is hidden, or can shut others out for long                          |
| Low, note   | Smaller, or a sentence that promises too much                                                              |

## When the review counts

All of these:

1. The reviewer did not build AEGIS, looked at **the code of one exact commit**, and wrote down what was not looked at.
2. The report is published, also the unpleasant parts, and linked in [the open findings](OPEN_SECURITY_FINDINGS.md#findings-from-outside).
3. No critical or high finding is open. Each fix has a test, and **the reviewer has looked at the fix**.
4. Every other finding is fixed, or stands in the threat model with a reason.

**An answer by an AI does not count, and neither does one by us, or a reading of the documents alone.**

Even then, the right words are "reviewed by this person, on this date, at this version, for these parts". Not "audited", "certified" or "secure". A later change to `packages/crypto`, to the format, or to the rules for groups needs a new look. The educational warnings stay until the owner decides otherwise, with the report in hand.

## For the owner: how to send it

1. Commit and push everything first. Then get the link to exactly this version, and write it down:

```powershell
"https://github.com/KRISHsahare/e2ee-chat/tree/$(git rev-parse HEAD)"
```

2. Do not change the parts under review while it runs, or change them in another branch.
3. A message that you can use:

> Hello, I am building an educational chat with end-to-end encryption as a project. It uses its own version of X3DH and the Double Ratchet on P-256, because it runs in the browser. Nobody independent has looked at it yet. Would you look at the core, or do you know somebody who might? It is about 1,000 lines, with a specification, test vectors and 14 questions. "I could not tell" is a helpful answer too. I cannot promise payment, but I would name you if you like, and publish the result as it is.

Good people to ask: a lecturer for cryptography or security, the security group of a university, or the people around open messengers.
