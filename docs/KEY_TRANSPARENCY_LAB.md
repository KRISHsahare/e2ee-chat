# Key log in the Security Lab

**This is an educational simulation, not key transparency for AEGIS.** The chat has no key log. Contacts are still checked by comparing [safety numbers](PROTOCOL.md#safety-numbers), and nothing about that was changed. No one outside the project has reviewed this page.

It is at `/lab.html#key-log`, and answers one question: how can people notice that a server hands out false identity keys, or tells different people different things?

## The idea

A server publishes every key in a list that only grows. Over the list it builds a Merkle tree, and signs the root together with the number of entries. Then it can prove two things in a few hashes: that a key is in the list, and that an older list is the beginning of the newer one.

**This alone proves nothing about honesty.** A server can build two trees, sign both, and show each to someone else. **A log that is checked only by its own server does not show that others see the same one.** People have to compare roots over another way, or independent witnesses have to do it for them.

## The ten scenarios

| Scenario                      | What happens                                              | Result                                                         |
| ----------------------------- | --------------------------------------------------------- | -------------------------------------------------------------- |
| 1. Honest server              | Bob publishes a key, Alice checks it, the log grows       | Everything fits, but only in Alice's view                      |
| 2. Changed identity key       | The server adds a key of its own under Bob's name         | **All proofs are right.** Bob finds the entry, if he looks     |
| 3. Two different histories    | Alice sees another log than everyone else                 | **The attack works,** and nobody notices                       |
| 4. Comparing tree roots       | Alice and Bob compare roots without the server            | Two signed roots for one size prove the lie                    |
| 5. Independent witness        | A witness confirms only one history                       | Found. **With a witness that belongs to the server, it works** |
| 6. Inclusion proof, correct   | A key and two hashes lead to the signed root              | The key is in the log                                          |
| 7. Inclusion proof, wrong     | A false key with the proof of the real one                | Refused                                                        |
| 8. Consistency proof, correct | From 4 to 6 entries with one hash                         | The log only grew                                              |
| 9. Consistency proof, wrong   | An old entry was changed                                  | Refused, but only by someone who kept the old root             |
| 10. Refusing without proof    | The server leaves out the proofs, then shows an older log | The app keeps the key it knows and sends nothing               |

Each step shows the contact and the key, the entries with their numbers, the tree with its root, the hashes of the proof, what the server tries, and what the app checked. "Show proof details" shows every hash in full. The buttons are the same as in the rest of the Lab, with "Restart" as well. Everything works with the keyboard, on a phone, and with less motion.

## How it is built

| File                                    | What it does                                                              |
| --------------------------------------- | ------------------------------------------------------------------------- |
| `apps/web/src/lab/merkle.ts`            | The tree, both kinds of proof, and how they are checked                   |
| `apps/web/src/lab/key-log.ts`           | The log, honest and dishonest servers, the checks of the app, the witness |
| `apps/web/src/lab/key-log-scenarios.ts` | The ten scenarios and all texts                                           |
| `apps/web/src/lab/KeyLogView.tsx`       | The picture of the log                                                    |

- **Nothing is invented.** The tree and the proofs follow [RFC 6962](https://www.rfc-editor.org/rfc/rfc6962#section-2.1), and the checks [RFC 9162](https://www.rfc-editor.org/rfc/rfc9162#section-2.1). SHA-256 and ECDSA P-256 come from Web Crypto. Only the form of an entry (`[number, name, key]` as JSON) and of the signed text are our own, for this page.
- **The trees are always the same.** The keys of the sample people are fixed values made from their names, not real keys. **The signing keys are new in every run,** so no private key is in the source code. That is why only the signatures change.
- **The results are calculated.** If one does not match its text, the scenario stops with an error and shows no result.
- **It is isolated.** ESLint forbids the Lab network, storage and the code of the chat client, apart from three modules without either (encoding, content, groups). A browser test checks that all ten scenarios send and store nothing.
- **The app checks the name, too.** Otherwise a server could answer a question about Bob with the genuine entry of Carol, and every proof would be right.

## Tests

- **Published test vectors:** the 8 entries that Certificate Transparency implementations test with, their 8 roots, one inclusion and one consistency proof.
- **Every case up to 8 entries:** each entry in each size, and each pair of sizes. Then with every hash of the proof changed, removed or added.
- **The app and the witness:** false signatures, wrong and missing proofs, someone else's entry, a shorter log, two histories, and a witness that lies.
- **The scenarios:** how each one ends, and that a check fails only where the text says so.
- **In the browser:** all scenarios, the keyboard, accessibility rules, eight widths, and that a result appears only after the answer has arrived.
- **Broken on purpose:** 10 rules. At first two were not noticed, so two tests were added. Now all are.

They are in `apps/web/test/key-log.test.ts`, `key-log-lab.test.ts` and `apps/web/e2e/lab.e2e.ts`.

## What it does not show

- **It cannot prove that any server is honest,** that a key belongs to a person, or that AEGIS is protected this way. All sides run in one page and follow a script.
- **Real systems need much more:** a way to find the newest key of a person and to prove that there is none (as in CONIKS or the [IETF draft](https://datatracker.ietf.org/doc/draft-ietf-keytrans-protocol/)), names that are not public for everyone, times in the signed roots so that an old one is noticed, several witnesses, and rules for what happens after an alarm.
- **Here, Alice is told the number of the entry.** She does not learn whether a newer one exists for Bob.
- **In this simulation everybody can read all names.** In a real chat that would tell the world who uses it.

## Would AEGIS use it?

Not planned. It would need people who run witnesses independently of the operator. Until then a log would look safer than it is. What AEGIS does today is smaller and honest: safety numbers, a warning when a key changes, and a check that the server still offers our own keys.
