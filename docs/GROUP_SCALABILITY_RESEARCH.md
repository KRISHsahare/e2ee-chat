# Research: how large can groups become?

- **Status: research, 27 December 2026.** It describes the app before the repair of the storm. The decision says [what was built](GROUP_PROTOCOL_DECISION.md#what-was-built-for-s3). Task: part 11, requirement GRP-03.
- Belongs to it: [the decision](GROUP_PROTOCOL_DECISION.md), [the migration plan](GROUP_MIGRATION_PLAN.md), [how groups work today](PROTOCOL.md).
- Written by the authors of AEGIS. Nobody outside has reviewed it.

## Result

1. **20 people is enough for what AEGIS is:** a project to show and to learn from, on a small server.
2. **Encryption is not what limits a group.** Three other things are: copies are sent one after another, the server allows 600 a minute, and every new member writes to everyone.
3. **The limit cannot simply be raised.** An app from today that reads a list with more than 20 people comes to a different list of members. In our test it still counted somebody as a member who had been removed.
4. **We found a fault that exists today.** When everybody joins a new group at the same moment, the apps answer each other in a storm. With 20 people it was not over after 90 seconds. It needed no new protocol to repair, and is repaired since.
5. **MLS is the right protocol for much larger groups,** but no implementation for browsers is ready that somebody independent has reviewed.

## Targets

| Target | People × devices each | For                                        | Copies of one text |
| ------ | --------------------- | ------------------------------------------ | ------------------ |
| **T0** | 20 × 1                | What is allowed today                      | 19                 |
| **T1** | 20 × 3                | Today's groups after devices are turned on | 59                 |
| **T2** | 50 × 3                | A school class or a club                   | 149                |
| **T3** | 250 × 3               | A large community                          | 749                |
| **T4** | 1,000 × 3             | The size of Signal's groups                | 2,999              |

The project needs T0 now and T1 after the review of several devices. **Nobody has asked for T2 or more.** The targets above T1 only show where each design ends.

A target counts as reached if all of this is true:

- A text has left the sender within 2 seconds, with 50 ms of delay to the server.
- One person can write 10 texts in a minute.
- A new member can read and write within a minute, also if all join at once.
- Whoever was removed gets nothing of the next message.

## What sending costs today

Each text is encrypted for every device of every member. Each copy waits until the server has confirmed the one before.

**Measured** with the real apps and the real server in one process (Node 24.22, i5-13420H, server limits off, one device each, a text of about 60 letters):

| People | Copies | Bytes of the copies | All copies sent, no delay | All copies sent, 50 ms delay | Messages with receipts |
| ------ | ------ | ------------------- | ------------------------- | ---------------------------- | ---------------------- |
| 5      | 4      | 2.7 KB              | 0.06 s                    | 0.25 s                       | 8                      |
| 10     | 9      | 6.0 KB              | 0.08 s                    | 0.56 s                       | 18                     |
| 20     | 19     | 12.6 KB             | 0.14 s                    | **1.2 s**                    | 38                     |
| 50     | 49     | 32.6 KB             | 0.57 s                    | **3.1 s**                    | 98                     |

One copy has 665 bytes, because short texts are padded. The last column includes "delivered", which each member sends back. "Read" adds the same number again. The group of 50 used a changed copy of the app that is not in the project.

**Calculated** from that: 665 bytes and 62 ms for each copy, and 600 messages a minute.

| People × devices | Copies | Bytes  | Time to send | Texts a minute, at most | T0–T4 reached?                       |
| ---------------- | ------ | ------ | ------------ | ----------------------- | ------------------------------------ |
| 20 × 1           | 19     | 13 KB  | 1.2 s        | 31                      | Yes, except when all join at once    |
| 20 × 3           | 59     | 39 KB  | 3.7 s        | 10, without receipts    | **Just not:** sending takes too long |
| 50 × 1           | 49     | 33 KB  | 3.0 s        | 12                      | No                                   |
| 50 × 3           | 149    | 99 KB  | 9.2 s        | 4                       | No                                   |
| 250 × 3          | 749    | 498 KB | 46 s         | 0.8                     | No                                   |
| 1,000 × 3        | 2,999  | 2 MB   | 3 min        | 0.2                     | No                                   |

- **The encryption itself takes 0.11 ms for a copy** ([measured before](MULTIDEVICE_CRYPTO_DECISION.md)). 149 copies are 16 ms. The waiting is what takes long.
- **Files hardly matter.** They are encrypted and uploaded once, and only the small message with the key is copied.
- **If all others are offline,** the server keeps at most 5,000 messages of one sender. That is 263 texts in a group of 20, 102 in one of 50, and 6 with 250 × 3.
- **Sending several copies at once** would remove most of the waiting. It needs no new cryptography.

## What changes of members cost today

The list of changes is signed by its authors and goes to every member.

| People | Messages until all have joined, one after another | Messages, all at once | Time, all at once       | Removing one person |
| ------ | ------------------------------------------------- | --------------------- | ----------------------- | ------------------- |
| 5      | 16                                                | 48                    | 0.4 s                   | 4                   |
| 10     | 81                                                | 756                   | 5 s                     | 9                   |
| 15     | not measured                                      | 2,828                 | 27 s                    | not measured        |
| 20     | 361                                               | **more than 6,867**   | **not over after 90 s** | 19                  |
| 50     | 2,401, 3.9 MB                                     | not measured          | not measured            | 49                  |

- **One after another it is (people − 1)².** 100 people would need 9,801 messages, and 250 would need 62,001.
- **All at once it gets out of hand.** Only one of several changes at the same time can win. All others make theirs again, at the same time as each other, and again only one wins. After 90 seconds the apps in the group of 20 saw between 7 and 11 of its 20 members. Nothing was reported as an error.
- **This is a fault of today's version, below the limit of 20.** The tests did not show it, because nobody there joins at the same moment. In real life it needs several people who accept within moments of each other. With the server's limits it would last longer, which we did not measure.
- **A random wait of 0.3 to 3.3 seconds helped.** We tried it in a copy: 162 messages for 10 people, 741 for 20, and all lists were complete after 17 seconds.
- **A list ends after 1,000 changes.** Each person needs two, an invitation and an acceptance. More than 500 people can therefore never join one group.
- **A new member needs a session with everyone.** The server gives out the keys of 30 people a minute, so a group of 250 would take about 9 minutes.

## An old app in a larger group

We made a list with 25 people, one of whom was removed again, and gave it to today's code.

| Reads the list        | Changes accepted | Members | Is the removed person still in? |
| --------------------- | ---------------- | ------- | ------------------------------- |
| With a limit of 50    | 26 of 26         | 24      | No                              |
| Today's app, limit 20 | 20 of 26         | 20      | **Yes**                         |

Today's app refuses the 20th invitation. All later changes build on it, so it refuses those too, also the removal. **Its user would go on writing to somebody who was removed,** and could not read messages that build on the later changes. Raising the number is therefore a change of the message format, and needs a way to keep old apps out.

## The three designs

| Question                      | Today: one-to-one sessions                                            | Sender keys                                                               | MLS ([RFC 9420](https://www.rfc-editor.org/rfc/rfc9420))                                                       |
| ----------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| How a text is sent            | One copy for each device                                              | One, encrypted with the sender's own key, which the others got one by one | One, encrypted with a key that the group agreed on                                                             |
| Work of the sender for a text | Grows with people × devices                                           | Always the same                                                           | Always the same                                                                                                |
| Work of the server            | Delivers a copy to each device                                        | The same                                                                  | The same                                                                                                       |
| Receipts                      | One from each member                                                  | The same                                                                  | The same                                                                                                       |
| Adding or removing            | One message for each member                                           | Removing: **everybody** makes a new key and sends it to everybody         | One message. It has log(N) parts at best, and up to about N if many places in the tree are empty (our reading) |
| After a key was stolen        | Heals with the next answer in each pair                               | **Does not heal** until everybody has new keys                            | Heals when that member sends an update. The standard asks apps to do that regularly                            |
| Old messages after a theft    | Safe, except keys kept for late messages                              | The same                                                                  | The same. Members who are offline for long keep old keys, and the standard says apps should remove them        |
| Removing a device             | The signed device list leaves it out, and it gets no more copies      | New keys from everybody                                                   | One removal for each group that it is in                                                                       |
| Several devices of a person   | Each is a recipient. Built, switched off                              | Each has its own key                                                      | Each is a member of its own. A new one gets no history                                                         |
| Offline while members change  | Gets the signed list later, or asks for it. The order does not matter | Has to get all new keys                                                   | Has to process **every** change in order. Whoever lost the state joins again as a new member                   |
| Two changes at the same time  | Everyone gets to the same result by fixed rules, without the server   | The server has to put them in order                                       | **Only one can count.** The app or the server has to choose it                                                 |
| The same message twice        | Each key is used once, and IDs are remembered                         | Each key is used once                                                     | Each key is used once. A member can repeat a message inside, so the app has to check, too                      |
| Who decides who is a member   | Signed by an administrator, checked by each app                       | Depends on the app. In the version that was analysed, the server decides  | Signed by members. **Who may do it is up to the app**                                                          |
| What the server learns        | It is not told about groups. It can guess them from the timing        | Usually the group, to deliver one message to all                          | **The group's ID and each change,** and who gets them                                                          |
| Can a text be denied          | Partly, as in one-to-one chats. Changes of members are signed         | No, texts are signed                                                      | No promise. Each message is signed                                                                             |

**Where this comes from:** RFC 9420 sections 4, 12, 14 and 16, [RFC 9750](https://www.rfc-editor.org/rfc/rfc9750) sections 5.2, 6.6, 6.7 and 8, and an [analysis of sender keys](https://ar5iv.labs.arxiv.org/html/2301.07045) by Balbás, Collins and Gajland. The same analysis says that Signal uses pairs of sessions for small groups, and sender keys for large ones.

### What MLS saves, and what it does not

- **It saves the copies of the sender.** That solves T2 to T4 for sending.
- **It does not save the work of the server,** and not the receipts. A group of 250 with "read" for each message would still send 500 small messages for each text, so receipts would have to go or be counted.
- **In practice the work of each device still grows with the group.** A [study with OpenMLS](https://arxiv.org/abs/2502.18303) and up to 10,000 clients found that the cost of computing grows linearly, even at best. We have not measured MLS ourselves, because that needs a package that is not in the project.

## Implementations

As of 27 December 2026.

| Implementation                                                | Version             | Licence           | In a browser                                                               | Reviewed by someone independent                                                                                                                           |
| ------------------------------------------------------------- | ------------------- | ----------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [OpenMLS](https://github.com/openmls/openmls)                 | 0.10.0, 22 December | MIT               | WebAssembly is built but **not tested** by its makers. No official package | **Yes, the library:** SRLabs, code up to October 2025. Eight findings, one high. All but one low one are fixed. Since then five more advisories, one high |
| [ts-mls](https://github.com/LukaJCB/ts-mls)                   | 2.0.1, 24 December  | MIT               | Yes, TypeScript, one dependency                                            | **No**, says its own page. Ten advisories since August, two high. In one, a removed member could read on                                                  |
| [mls-rs](https://github.com/awslabs/mls-rs)                   | 0.58.2, 19 December | Apache-2.0 or MIT | WebAssembly. The part for Web Crypto is marked experimental                | **No**, says its own page                                                                                                                                 |
| [core-crypto](https://github.com/wireapp/core-crypto) of Wire | 12.0.0              | **GPL-3.0**       | Yes, a package of 8.4 MB                                                   | Nothing on its page                                                                                                                                       |
| [libxmtp](https://www.npmjs.com/package/@xmtp/browser-sdk)    | 8.0.0               | MIT               | Yes, 50.5 MB unpacked. Made for the XMTP network                           | [NCC Group](https://www.nccgroup.com/research/public-report-xmtp-mls-implementation-review/), end of 2024                                                 |
| [libsignal](https://github.com/signalapp/libsignal) (no MLS)  | not checked         | **AGPL-3.0**      | No                                                                         | Its makers do not support use outside Signal                                                                                                              |

- **What the review of OpenMLS leaves out matters to us.** We read [the report](https://blog.openmls.tech/SRL-OpenMLS_security_assurance_assessment.pdf). The parts that do the actual cryptography and the storage were not in scope, nor was the server. In a browser we would add exactly those.
- **Licences:** MIT and Apache-2.0 would fit. GPL-3.0 and AGPL-3.0 would bring conditions for the whole app that the owner would have to want. This is no legal advice.
- **MLS works in large products.** [Discord uses it for the keys of its calls](https://daveprotocol.com/), with P-256, the same curve as AEGIS. That shows that the standard works, not that a package is ready for us.
- **WebAssembly** needs `'wasm-unsafe-eval'` in our strict content policy. ts-mls does not.
- **Curves:** every MLS app has to support X25519 and Ed25519. The suite with P-256 is optional, and OpenMLS and ts-mls both have it.

## Compatibility with today's groups

- **The list of members could be kept in idea, not in form.** MLS has its own tree and its own changes. There is no way to turn one of our groups into an MLS group without everybody joining a new one.
- **The keys cannot be moved.** They are locked in the browser. A new key for MLS could be signed by the existing one, so that nobody has to compare safety numbers again. **That signature would be a design of our own and needs a review.** The [earlier comparison](MULTIDEVICE_CRYPTO_DECISION.md) says that everybody would have to compare again. That is so without such a signature.
- **Text, replies, reactions, files and timers** could keep their content and get a new envelope.
- **The server would need new parts:** a place for key packages, one queue for each group with exactly one change per step, and delivery to a whole group.

## What this research did not do

- No MLS code was installed or run. Its costs come from the standard and from others.
- Measured in Node, not on phones. All clients shared one computer, so times for everybody at once also show that computer's limits. The numbers of messages do not depend on it, except in the storm.
- Groups with several devices are calculated. 100 people and more are calculated.
- Each storm was measured once. The numbers change from run to run, since they depend on timing: a run before gave 639 instead of 756 messages for 10 people.
- We could not open the newer version of the paper on sender keys, WhatsApp's description of its encryption, or a study of WhatsApp's groups. Nothing here relies on them.
- The size of Signal's groups, 1,000, comes from a search result of [its help page](https://support.signal.org/hc/articles/360007319331-Group-chats), which we could not open.
