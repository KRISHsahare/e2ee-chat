# Plan: moving to larger groups

- **Status, 27 December 2026: the owner approved step 1, and it is built and switched off.** The [migration report](GROUP_MIGRATION_REPORT.md) says where it differs from this plan. Step 2 is only a design. See [the decision](GROUP_PROTOCOL_DECISION.md) and [the research](GROUP_SCALABILITY_RESEARCH.md).
- Before any step is built, the owner has to approve it. The steps with new cryptography also need a review from outside.
- **On the same day the owner brought a reading of this plan, and the open decisions were settled with it:** [what was decided](#decided-on-27-december-2026). **Step 2 is approved as a design only. No code for it may be written yet.**

## The rule for all steps

**A larger group is a new kind of group beside today's.** Existing groups stay what they are, keep working, and are never changed on their own.

| Kind  | Protocol                                | People  | State                          |
| ----- | --------------------------------------- | ------- | ------------------------------ |
| **1** | One-to-one sessions, signed list `v: 1` | 20      | Today. Stays for good          |
| **2** | The same, with other limits, `v: 2`     | 50      | Step 1. Built, switched off    |
| **3** | MLS                                     | not set | Step 2. Only with the triggers |

- **The kind is fixed at the first change** and is part of what gets signed. The group's ID comes from that change, so nobody can turn one kind into another later.
- **In kind 3 the ID is random,** as the standard recommends (RFC 9420, 11). Kind and version go into the group context, on which all members have to agree.
- **Never a silent fallback.** If somebody cannot take part in the kind that was chosen, they cannot be invited, and the app says why.

## How apps know what others can do

- Each app says which kinds it understands, inside the encrypted profile message, so that the server does not learn it. Whoever says nothing understands only kind 1.
- **A claim can be old or missing, but it must not be forged.** It comes through the existing session, so only the contact can make it. If a device is added that does not understand the kind, that device is left out, and its owner sees it.
- **For kind 3, each device proves what it can do with its KeyPackage.** Those are signed, name versions and suites, and expire. The profile only says that it is worth asking for one. A second list of suites in the profile could contradict the first, so there is none.
- If only some devices of a person can take part, the app names them and asks before it goes on. Later it still shows which devices are missing.
- `oldestApp` is a help and no protection: an old page can stay open. What protects is that old apps are not invited, and drop what they do not know.
- The app offers more than 20 people only if everybody chosen can take part. Otherwise it offers a group of kind 1.
- What an app of today does with a list `v: 2`: it does not accept any change of it, so no group appears. **It must therefore never be invited,** because nobody would see that something is missing. This has to be tried with the real old app, as with [the padding](MESSAGE_PADDING_DESIGN.md).
- `oldestApp` can ask old pages to reload before the first such group exists ([how](DEPLOYMENT.md#asking-old-pages-to-reload)).

## Step 1: up to 50 people without new cryptography

| Part     | Change                                                                                                                                     |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Format   | `v: 2` for the list of a new group, with a limit of 50. The rules stay                                                                     |
| Sending  | Several copies at once, or many in one message to the server. Each still has its own confirmation                                          |
| Joining  | A new member tells only the person who invited them, who passes the change on in bundles. That replaces most of the (people − 1)² messages |
| Receipts | Only "delivered to all" and "read by all", or none from 20 people on                                                                       |
| Server   | Limits that fit 149 copies. **This also lets somebody who misuses the server send more,** so it needs numbers for attacks first            |
| Database | None at the server. In the browser the kind is already in the first change                                                                 |

**Done when** a group of 50 × 3 reaches the [targets](GROUP_SCALABILITY_RESEARCH.md#targets), all tests of kind 1 pass unchanged, and the old app was tried.

## Step 2: MLS

Only after [triggers 1 and 2](GROUP_PROTOCOL_DECISION.md#when-to-look-again), and with a library. **No part of MLS is written by us.**

### Parts

| Part                   | Design                                                                                                                                                                                                                                                                                                                                         |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Suite                  | **`MLS_128_DHKEMP256_AES128GCM_SHA256_P256` for every group.** The standard wants every MLS app to have the one with X25519 as well, so the library has to have it. AEGIS does not choose between them for each group: it only talks to itself, and a choice could be forced down                                                              |
| Keys                   | A new signing key for each device, only for MLS. The device's existing key signs it once, with a label of its own, together with the device's ID, the purpose, the protocol and version, and the time it was made and ends. **Existing keys do nothing else in MLS**                                                                           |
| KeyPackages            | Used once and then deleted. A small supply is kept up, and asking for them is limited. One last package is for when they run out, and is replaced after use                                                                                                                                                                                    |
| Checking identities    | The app accepts a member only if that signature leads to the identity it knows, **each time** a member or a new key appears. A changed identity stops sending, as today. Safety numbers stay as they are                                                                                                                                       |
| Who may do what        | MLS does not decide this. Our roles are part of the state on which all members agree, and each app checks them before it accepts a change. The word of the server or a hidden button is not enough                                                                                                                                             |
| Order of changes       | Each change names the step it builds on. **The server accepts exactly one for each step, in one transaction,** and refuses the others. Their authors take over the accepted one and make theirs again, after a random wait against repeated collisions. An app does not take over its own change before it was accepted                        |
| Different views        | A lying server can split a group, and **MLS alone does not notice** (RFC 9750, 5.2). Members can compare a code of 8 words, made from the epoch authenticator. It changes with every step, so it only counts for the step that both see. It is **not** a proof that the server is honest                                                       |
| Offline                | The server keeps every change until all devices have it, or for 30 days, including the 30th. An app never skips a missing change: it stops, and says so. Whoever was away for longer joins again as a new device, with new keys, and sees that messages may be missing. The 30 days are our rule, not one of MLS                               |
| Healing                | An active device renews its key every 30 days, and at once after a suspected theft or a replaced device. **It only helps if the thief no longer has the device.** Apart from that, a device that was away for more than 30 days is removed, after a warning                                                                                    |
| Removing a device      | The signed device list is the source. **An app that knows of the removal sends nothing more in the old step.** The next administrator online removes the device from every group. Whoever does not know of it cannot stop: see [the tests](#tests-that-decide-if-it-works)                                                                     |
| The same message twice | IDs are remembered as today, together with group, step, sender and number from MLS. A copy shows nothing, notifies nobody and changes nothing                                                                                                                                                                                                  |
| Storage                | The state of the library, encrypted under the passphrase like all other data. The new state and the message are saved in one transaction, **and only then is anything sent or shown.** Otherwise a key could be used twice                                                                                                                     |
| Private keys           | **Open, and it stops step 2.** A WebAssembly library holds keys in its own memory. Today they cannot be read out of the browser. M2 has to try if the library can work with keys that stay in the browser. If not, only the owner can accept the step back, after it is in the threat model. A worker is no protection against changed scripts |
| Padding                | The same seven sizes. MLS has a place for padding, but does not choose the size: the app does. Changes of the group and the times stay visible                                                                                                                                                                                                 |
| Receipts               | "Delivered to all" can be switched on: at least one device of each member has it. **"Read by all" does not exist at the start**                                                                                                                                                                                                                |
| Backups                | The history only. The state of a group never goes into a backup, because an old state would use keys again                                                                                                                                                                                                                                     |

### What the server would learn

**The server would know each group's ID, when it changes, and which devices belong to it.** Today it can only guess. This is the price for sending once instead of 149 times, and has to be in the threat model before anybody decides.

### New at the server

- `key_packages`: used once each, with one last one for emergencies, and limits on asking for them
- `mls_groups`: ID, current step
- `mls_events`: the changes and messages of a group, each once, with who still has to get them

These are new tables. **No existing table or row is changed.** The database gets a new version number, and an older server refuses it, so a backup comes first, as always.

## Moving an existing group

There is no conversion. An administrator starts a successor.

1. The administrator chooses "Continue in a larger group". The app shows who cannot take part yet.
2. The app makes the new group and invites everybody. **Each member accepts,** as with every invitation.
3. Both groups show a line with a link to the other one. It is only shown if the same administrator signed both sides.
4. The old group stays readable, with its history. Nothing is copied into the new one, and new members do not see old messages.
5. The administrator can close the old group later. Nothing closes on its own.

| Question                     | Answer                                                  |
| ---------------------------- | ------------------------------------------------------- |
| Somebody does not accept     | They stay in the old group. The app says who is missing |
| Somebody uses an old app     | They cannot be invited until it is updated              |
| Two administrators start one | Two groups. The app shows both, and people choose       |
| Timers, name and picture     | Taken over by the administrator's app, as new changes   |
| Messages on their way        | Arrive in the old group                                 |

## Going back

- **Before the first group of the new kind:** switch it off at the server, as with calls and devices. Nothing is left.
- **After that:** the switch stops new ones. Existing ones stay readable. An administrator can start a successor of kind 1 with at most 20 people.
- **Never** by reading a group of a new kind with old code.
- Going back to an older server means restoring the backup, and losing what came after.

## Gates

Each one has to be passed before the next begins.

| Gate   | What                                                                                                                                            | Who                  |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| **M1** | A real need, and the owner's approval of step 1 or 2                                                                                            | Owner                |
| **M2** | Library: licence, versions, advisories, size, content policy, and the official test vectors in Chrome, Firefox and Safari                       | Us, then owner       |
| **M3** | A trial outside the app: 50 and 250 devices, on a real phone, with the times for sending, changes and joining, and the size of the stored state | Us                   |
| **M4** | Threat model with what the server learns and where private keys are                                                                             | Us, then owner       |
| **M5** | **Review from outside** of the binding of keys, the roles, the order of changes and the storage                                                 | Somebody independent |
| **M6** | Built and switched off. All tests of kind 1 pass unchanged                                                                                      | Us                   |
| **M7** | Real phones, Safari, and the real old app beside the new one                                                                                    | Owner and us         |
| **M8** | Switched on for new groups                                                                                                                      | Owner                |

**The state on 27 December 2026.** M1 is passed for step 1 only. M2, M3 and M4 are open for step 2. **M5 is open: the reading of this plan does not count for it.** It looked at one document and at no code, and says so itself. M6 is done for kind 2. M7 and M8 are open for both.

**For M5, in kind 3,** the reviewer gets the exact commit and the results of the tests, and is asked about: the binding of keys to identities, the roles, changes at the same moment, membership, KeyPackages, removing devices, saving and crashes, backups, different views, and what the server learns.

## Tests that decide if it works

- **Removed, and known:** an app that has learnt of a removal sends nothing more that the removed person or device can read.
- **Removed, and held back:** if the server hides the removal, whoever does not know of it goes on writing to them. **No app can prevent that.** The test is that nobody accepts two different states silently, and that the app says something is wrong as soon as it has seen evidence.
- Two changes at the same moment end in one state for all, and the one that lost is made again on top. All members joining at once does, too.
- A device that was away for 29 days, or exactly 30, catches up if nothing is missing. One that was away for 31 days, or for whom a change is missing, is told that it has to join again.
- The app is closed before, during and after saving, before and after sending, and before the confirmation is saved. The storage is full. **No key is used twice.**
- The server sends changes twice, in the wrong order, for the wrong step, or different ones to two members. No app accepts them silently.
- An app of today is not invited, and its own groups work as before, also in a page that was open all the time.
- A member without the right adds, removes or promotes somebody, or changes the group, with a modified app. All others refuse it.
- After restoring a backup, no old state of a group is used.

## Decided on 27 December 2026

The owner brought a written reading of this plan, and asked to settle the decisions with it. Whoever wrote it had only this plan, not the code or the other documents. We compared it with both, and with RFC 9420 and RFC 9750.

| Question                       | Decision                                                                                                                                                                |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Which library?                 | **OpenMLS 0.10.0 is tried first.** It is not approved as a dependency. Its review left out the cryptography and the storage ([research](GROUP_SCALABILITY_RESEARCH.md)) |
| How large may an MLS group be? | **At most 250 devices,** if the trial in M3 reaches the targets. With three devices each that is about 83 people                                                        |
| How often are keys renewed?    | **Every 30 days** for active devices. A first value, to be measured                                                                                                     |
| Receipts in large groups?      | At most "delivered to all". No "read by all" in kind 3 at the start                                                                                                     |
| When does MLS begin?           | Only if 50 people are really not enough, and after M2 to M5                                                                                                             |
| Kinds 1 and 2                  | Kind 1 stays for good. Kind 2 stays, and is switched on only after the points below                                                                                     |

### Where we do not follow it

| It says                                                | We keep                                                                                                                                                                                                                                         |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Changes at the same moment have to wait for each other | Right for kind 3. **In kind 2, everybody who accepts at the same moment counts.** The owner approved that [rule](GROUP_PROTOCOL_REPORT.md#the-added-rule), because without it 50 people did not finish. It is the first question for a reviewer |
| Send all copies as one batch, checked by the server    | Single messages, 10 at a time. **A batch would tell the server who is in a group.** It cannot check the members either, because it does not know that there is a group                                                                          |
| Choose a suite that all have in common                 | One suite, see above                                                                                                                                                                                                                            |
| Limits for making and changing groups at the server    | Not possible for kinds 1 and 2, for the same reason. Limits for messages, size, what waits for one person and for one sender exist ([measured](GROUP_PROTOCOL_REPORT.md#misuse))                                                                |

### Before kind 2 is switched on

These came out of the comparison, and are **not built**:

1. **"Read" in groups of more than 20.** Today whoever writes learns from each member that they have read it. Each person can switch that off, but only for all chats at once, and it is on at the start. In large groups it should be off at the start.
2. **An old statement about what an app understands could come back.** The app takes over each profile in the order of arrival, without comparing the time. A server that holds one back can deliver it later. Somebody could then be invited whose app no longer shows large groups. Found by reading, not tried.
3. **The two groups should link to each other,** signed by the same administrator, with a visible difference if there are two new ones. It was left out in step 1.
4. **50 × 3 on separate devices.** On one computer it is only partly proven. The limit of three devices for each person is enforced by the server.
5. **A review from outside** of the added rule, with [these questions](GROUP_PROTOCOL_REPORT.md#questions-for-a-reviewer).
