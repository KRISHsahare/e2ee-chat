# Decision: the protocol for groups

- **Status: approved by the owner on 27 December 2026, and changed by the owner on the same day.**
  - First, S1 to S6 were approved with their defaults: 20 people.
  - **Then S1 and S2 were changed to option B, and step 1 of the [migration plan](GROUP_MIGRATION_PLAN.md) was approved.** The owner wrote that groups of up to 50 people are needed. The message left the reason open, so none is recorded here.
  - S3 and step 1 are built. **Large groups are switched off** ([protocol report](GROUP_PROTOCOL_REPORT.md), [migration report](GROUP_MIGRATION_REPORT.md)).
  - The text below is the recommendation as it was before that change.
  - **Later that day the open points for MLS were settled:** OpenMLS is tried first, at most 250 devices, keys renewed every 30 days, no "read by all" ([decisions](GROUP_MIGRATION_PLAN.md#decided-on-27-december-2026)). MLS is approved as a design only.
- **One rule goes beyond the plan. The owner approved it separately,** on 27 December 2026, after it was built and tested. Nobody outside has reviewed it. See [the added rule](GROUP_PROTOCOL_REPORT.md#the-added-rule).
- Task: part 11, requirement GRP-03.
- Decides: the owner. Reasons and measurements: [research](GROUP_SCALABILITY_RESEARCH.md). If the answer changes one day: [migration plan](GROUP_MIGRATION_PLAN.md).
- Written by the authors of AEGIS. Nobody outside has reviewed it.

## Recommendation

**Keep today's groups and the limit of 20 people.** No sender keys, no MLS, no new cryptography.

**Repair one fault that the research found:** when many people join at the same moment, the apps answer each other in a storm. This changes when an app sends, not what it sends.

Reasons:

- **The project does not need more.** Nobody has asked for larger groups, and everything works with 20 people on one device each, except the storm.
- **Today's groups give up nothing.** Each pair heals after a stolen key, removing somebody takes effect at once, and the server is not told that there is a group.
- **The alternative is not ready.** No MLS package for browsers was both reviewed by someone independent and meant for others to use.
- **Several devices and calls already wait for a review from outside.** A second new protocol would double what has to be reviewed.

## The options

| Option                               | Reaches                    | New cryptography                 | Cost                                                                           | Verdict                                                     |
| ------------------------------------ | -------------------------- | -------------------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| **A. Keep it, and repair the storm** | 20 people                  | None                             | Small, only in the app                                                         | **Recommended**                                             |
| B. Keep it, send faster, allow 50    | 50 people, 50 × 3 perhaps  | None                             | Medium. A new kind of group, other server limits, old apps have to be kept out | Only if somebody needs it. First step then                  |
| C. Sender keys                       | Hundreds                   | Yes, our own                     | Large                                                                          | **No.** Weaker after a theft, and we would have to write it |
| D. MLS with OpenMLS                  | Thousands, by the standard | A library, and our binding to it | Very large: server, storage, keys, WebAssembly, review                         | The right one for more than about 50. Not now               |
| E. MLS with ts-mls                   | The same                   | The same                         | Large                                                                          | **No,** as long as nobody has reviewed it                   |

## Points that were decided

The owner first approved all six defaults, then changed **S1 and S2 to option B**. That also brings **S4** forward, because sending several copies at once is part of step 1.

| No.    | Question                        | Default                                                                                          | Instead                                |
| ------ | ------------------------------- | ------------------------------------------------------------------------------------------------ | -------------------------------------- |
| **S1** | Which protocol?                 | Today's: a one-to-one session for each device                                                    | Prepare MLS (option D)                 |
| **S2** | How many people?                | 20, as today                                                                                     | 50 (option B)                          |
| **S3** | The storm when all join at once | Repair it now: wait a short random time before a lost change is made again. The test comes first | Only write it down as a known weakness |
| **S4** | Sending several copies at once  | Not now. Look at it when several devices are turned on, because 59 copies take about 3.7 seconds | Build it now                           |
| **S5** | If larger groups come one day   | As a new kind of group beside the old ones. Old groups are never changed on their own            | None that we would recommend           |
| **S6** | When do we look at MLS again?   | When one of the triggers below is true, and otherwise not                                        | At a fixed date                        |

**S3 in more detail.** In a trial in a copy, a wait of 0.3 to 3.3 seconds brought 20 people from no result after 90 seconds to complete lists after 17 seconds. What was built is described [below](#what-was-built-for-s3). Accepting an invitation can take some seconds longer until everybody sees it. The format, the rules and old apps stay as they are. With old and new apps mixed, it only helps in part.

## When to look again

1. Somebody has a real use for groups of more than 20 people.
2. OpenMLS or another library has an official, tested package for browsers, with a licence that fits, and a review that covers what runs there.
3. Several devices are reviewed and turned on, and groups of 20 × 3 are too slow in spite of S4.

**Number 1 alone leads to option B. MLS needs numbers 1 and 2.**

## What must never happen

- **The number 20 must not simply be raised.** Today's apps would come to a different list, and could go on writing to somebody who was removed ([tried out](GROUP_SCALABILITY_RESEARCH.md#an-old-app-in-a-larger-group)).
- No group changes its protocol without its members being told.
- No group falls back to a weaker protocol without a word.

## Risks that stay

- **Nobody checks that all members got the same text.** A changed app can send each member a different one. MLS would not allow this within one message.
- **Changes of members use up the list.** After 1,000 the group needs a successor.
- **The server can guess groups from the timing,** and learns more easily if pushes are on.
- **With several devices, sending slows down** before it reaches the target of 2 seconds.
- Our signed list of members is our own design on top of known signatures, and has not been reviewed outside.

## After the approval

- S3 was built first, and step 1 after the change of S1 and S2.
- MLS still waits for the triggers above.

### What was built for S3

- **An app whose change lost waits a random time before it makes the change again:** up to 0.2 seconds for each member, so 0.6 seconds in a group of 3 and 4 seconds in one of 20.
- **If the app is closed meanwhile,** it looks for lost changes at its next start.
- The format, the rules, the server and the databases are unchanged.

Measured once each with 20 people who all accept at the same moment. One after another they would need 361 messages.

| Conditions               | Before                                     | Now                  |
| ------------------------ | ------------------------------------------ | -------------------- |
| No delay, no limits      | More than 6,867 messages, not over in 90 s | 1,349 messages, 13 s |
| 50 ms delay, no limits   | Not measured                               | 1,976 messages, 25 s |
| The server's real limits | Not measured                               | 1,368 messages, 14 s |

- **Until the change is made again, that person does not count as a member.** They cannot write in the group, get no messages from it, and see the invitation again. Accepting a second time does no harm. This was so before, and usually shorter when only two people collided.
- Starting the wait again with each piece of news saved about a third of the messages, but took 33 instead of 25 seconds with a delay. We left it out.
- Old apps still answer at once. In a mixed group the repair only helps in part, which was not measured.
