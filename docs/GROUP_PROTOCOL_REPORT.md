# Report: groups of up to 50 people (part 11B)

- **Status, 27 December 2026: built, and switched off.** `LARGE_GROUPS=on` switches it on at the server.
- Written by the authors of AEGIS. **Nobody outside has reviewed it.** Not tried on phones, in Safari or in Firefox.
- Belongs to it: [the rules](PROTOCOL.md#large-groups), [what changes for existing groups](GROUP_MIGRATION_REPORT.md), [the decision](GROUP_PROTOCOL_DECISION.md).

## In short

- A large group is a **new kind of group** beside today's. It uses the same encrypted one-to-one sessions, **without a group key and without new cryptography.**
- 50 people with one device each reach all four [targets](GROUP_SCALABILITY_RESEARCH.md#targets) on this computer. **With three devices each this is only partly proven** ([measured](#measured)).
- **One rule was added that the approved plan did not have.** The owner approved it on 27 December 2026.

## The added rule

The plan said that the rules stay. We tried that first: 50 people who accept at the same moment were not done after 102 seconds, and somebody still saw 4 members. The reason is that only one of several acceptances at the same moment counted, and all others had to be signed again, one after another.

**New, only in large groups: a signed acceptance counts, also if others accepted at the same moment.** The exact conditions are in the [specification](PROTOCOL.md#large-groups).

- It decides who is a member, so it matters for security, although it is not cryptography.
- **Our first version had a hole.** A former administrator could remove somebody in an old branch, invite keys of their own under the same name, and accept with them. The app then showed the real person as joined, without their consent. Messages would still have gone only to the real person's keys. A test showed it, and now the key has to be the one that was invited.
- We found this one ourselves. That is a reason to let somebody else look for the next.

**The alternative was** to keep the old rule. Large groups would then work if people accept over a longer time, but not when all do it at once.

## Requirements

| Requirement                     | How                                                                                                                                              |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Authenticated changes           | As before: each change is signed, and every app checks the whole list                                                                            |
| Epochs                          | There are none, because there is no group key. The number and hash of the newest change take their place, and each message names the one it knew |
| Protection against old states   | A message from an unknown state waits until the list has arrived. One by somebody who is no longer a member is dropped                           |
| Permission for each device      | Each copy is for one device of the member's signed list. A removed device gets no more copies. Several devices are still switched off            |
| Secure removal                  | Whoever is removed is no longer written to, by everybody who has heard of it                                                                     |
| Changes at the same moment      | All apps come to the same result in any order. Tested for both kinds                                                                             |
| Order of messages               | Kept for each sender and recipient. Different members can still see messages of different people in a different order                            |
| Members who were offline        | Messages and changes wait at the server for up to 30 days. Whoever missed a change asks for the list                                             |
| Recovery                        | The whole list can be asked for again. Lost changes are made again, also after a restart. After restoring a backup, groups can only be read      |
| Old groups go on                | They stay as they are ([report](GROUP_MIGRATION_REPORT.md))                                                                                      |
| No static group key, no new way | There is no group key at all                                                                                                                     |

**What was received cannot be taken back.** Whoever is removed keeps all messages, files and the list of members up to then.

## Attacks that were tried

All in `apps/web/test/large-groups.test.ts`, with changes signed by a modified app:

| Attack                                                               | Result                                                |
| -------------------------------------------------------------------- | ----------------------------------------------------- |
| A 51st member, or a 21st in a small group                            | Refused                                               |
| A change of the other kind inside a group                            | Refused                                               |
| Turning a small group into a large one                               | Not possible: the signature or the group's ID differs |
| Changes by strangers, by members without the role, by removed people | Refused                                               |
| Signing in somebody else's name                                      | Refused                                               |
| A removed member goes on from before the removal                     | Stays out                                             |
| An old acceptance used after a removal, or for a later invitation    | Does not count                                        |
| A former administrator accepts for somebody with other keys          | Does not count, since the repair                      |
| The server holds back a removal                                      | See below                                             |

**Known limit, as in small groups:** a member who has not heard of a removal goes on writing to the removed person. The test shows it. It ends when a message or the list from somebody who knows arrives.

## Test vectors

There is no published set of test vectors for our list, because its format is our own. Instead, a test works out hash, group ID and signature **with other code**, `node:crypto` for the hash and WebCrypto directly for the signature. Both agree with the app. That finds mistakes in the encoding, not in the rules.

## Measured

On this laptop, all apps and the server in one process, with 50 ms of delay for everything an app sends. One run each, so treat them as sizes and not as exact values.

| What                                                        | Target | 50 × 1 device | 50 × 3 devices |
| ----------------------------------------------------------- | ------ | ------------- | -------------- |
| All join at the same moment, until everybody sees everybody | 60 s   | 33 to 38 s    | Not measured   |
| A text has left the sender, when nothing else happens       | 2 s    | 1.0 to 1.6 s  | 1.2 s          |
| Ten texts, one after another                                | 60 s   | 12 s          | 11 s           |
| A removed person gets nothing of the next message           | Yes    | Yes           | Not tried here |

- **With three devices, "nothing else happens" means that only the sender's app was running.** With all 50 people active in the same process, a text needed 2.7 s in a quiet moment. The processor was then fully busy, which it would not be if each person had their own computer.
- **After everybody joined at once and then linked devices, texts took 9 to 49 seconds for some minutes.** The apps were still exchanging keys and making acceptances again, and ran into the server's limits. Nothing was lost. How long this takes with real, separate devices is not known.
- So 50 × 3 reaches the time for sending, **but the whole target T2 is not proven.** Several devices are switched off anyway.

- Copies go to 10 people at the same time. To each person they still go one after another, so the order stays.
- Receipts are as before, two small messages for each member and text. The plan wanted fewer. The targets were reached without that, so it was left out.

## Misuse

With large groups switched on, each device may send more. We measured somebody who sends as fast as they can, while another person chats:

| Limit a minute | Size of a message | Accepted | Refused because too much was waiting | Processor time | Longest answer for the other person |
| -------------- | ----------------- | -------- | ------------------------------------ | -------------- | ----------------------------------- |
| 600            | 0.6 KB            | 600      | 0                                    | 1.1 s          | 8 ms                                |
| 600            | 30 KB             | 600      | 0                                    | 2.3 s          | 14 ms                               |
| 2,000          | 0.6 KB            | 2,000    | 0                                    | 4.2 s          | 13 ms                               |
| 2,000          | 30 KB             | 699      | 1,301                                | 5.3 s          | 15 ms                               |

- The processor time includes the test program itself.
- **What one person can leave on the disk stays the same:** 20 MB and 5,000 messages.
- **About ten such attackers would keep one processor core busy,** instead of about 25 before. The limits therefore only change when the switch is on.
- Fetching keys goes from 30 to 150 a minute, because the first text to 50 people with new devices needs up to 149. The limit that protects the one-time keys of each person, 10 an hour, stays.

## What is not good yet

- **After many joined at the same moment, a new member cannot get the role of administrator for up to about 100 seconds.** Until their acceptance has been made again, the app refuses it with an error.
- **Joining all at once costs up to (people − 1)² small messages,** about 2,700 for 50 people. The plan wanted new members to tell only the person who invited them. With the added rule, this was not needed for the targets.
- **A text by somebody who does not know yet that you joined does not reach you,** as in small groups. It happens more often when many join.
- **The list of changes ends after 1,000.** 50 people use up at least 100 of them by joining, and up to about 150 if they do it at the same moment.
- Screens with 50 members were not looked at on a phone.

## Questions for a reviewer

The rules are in the [specification](PROTOCOL.md#large-groups), and the code that decides who is a member is `viewGroup`, `mergeChanges` and `apply` in [`groups.ts`](../apps/web/src/client/groups.ts). Please answer each with "holds", "does not hold" or "could not tell", and a sentence.

1. **Joining at the same moment:** can the [added rule](#the-added-rule) make somebody a member who did not agree, or with keys that are not theirs? Our first version had such a hole.
2. **Coming back:** can a removed member or a former administrator get in again through an older branch? "Being out wins over being in" should prevent it.
3. **One result:** do all apps reach the same list of members and administrators, in whatever order the changes arrive, and also if some arrive late or never?
4. **A removal that the server holds back:** members who have not heard of it go on writing to the removed person. Is it enough to say so, or should the app stop or warn?
5. **Two kinds of groups:** can somebody turn a small group into a large one, mix changes of both, or use the field `groups` in the profile to harm others?

To run the attacks that we know:

```sh
npx vitest run apps/web/test/large-groups.test.ts apps/web/test/groups.test.ts
```

**What counts as a review:** somebody who did not build AEGIS looked at the code of one exact commit, wrote down what they did not look at, and answered these questions. The [form for the calls](CALLING_REVIEW_PACKAGE.md#the-findings) can be used here too. A reading of the documents alone does not count, and neither does an answer by an AI or by us. The result is published with everything that was found.
