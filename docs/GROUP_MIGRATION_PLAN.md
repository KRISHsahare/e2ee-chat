# Plan: moving to larger groups

- **Status, 27 December 2026: the owner approved step 1, and it is built and switched off.** The [migration report](GROUP_MIGRATION_REPORT.md) says where it differs from this plan. Step 2 is only a design. See [the decision](GROUP_PROTOCOL_DECISION.md) and [the research](GROUP_SCALABILITY_RESEARCH.md).
- Before any step is built, the owner has to approve it. The steps with new cryptography also need a review from outside.

## The rule for all steps

**A larger group is a new kind of group beside today's.** Existing groups stay what they are, keep working, and are never changed on their own.

| Kind  | Protocol                                | People  | State                          |
| ----- | --------------------------------------- | ------- | ------------------------------ |
| **1** | One-to-one sessions, signed list `v: 1` | 20      | Today. Stays for good          |
| **2** | The same, with other limits, `v: 2`     | 50      | Step 1. Built, switched off    |
| **3** | MLS                                     | not set | Step 2. Only with the triggers |

- **The kind is fixed at the first change** and is part of what gets signed. The group's ID comes from that change, so nobody can turn one kind into another later.
- **Never a silent fallback.** If somebody cannot take part in the kind that was chosen, they cannot be invited, and the app says why.

## How apps know what others can do

- Each app says which kinds it understands, inside the encrypted profile message, so that the server does not learn it. Whoever says nothing understands only kind 1.
- **A claim can be old or missing, but it must not be forged.** It comes through the existing session, so only the contact can make it. If a device is added that does not understand the kind, that device is left out, and its owner sees it.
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

| Part                   | Design                                                                                                                                                                                                                |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Suite                  | `MLS_128_DHKEMP256_AES128GCM_SHA256_P256`, the curve that AEGIS uses. X25519 is the alternative, and the one every MLS app must have                                                                                  |
| Keys                   | A new signing key for each device, only for MLS. The device's existing key signs it once, with a label of its own. **Existing keys do nothing else in MLS**                                                           |
| Checking identities    | The app accepts a member only if that signature leads to the identity it knows. A changed identity stops sending, as today. Safety numbers stay as they are                                                           |
| Who may do what        | MLS does not decide this. Our roles are checked by each app before it accepts a change                                                                                                                                |
| Order of changes       | The server accepts the first change for each step and refuses the others. Their authors make them again, after a random wait                                                                                          |
| Different views        | A lying server could split a group. Members can compare a short code of the current step                                                                                                                              |
| Offline                | The server keeps every change until all devices have it, or for 30 days. Whoever missed one joins again as a new device, and sees that messages may be missing                                                        |
| Healing                | Each device renews its key regularly. Devices that were away for longer than 30 days are removed by an administrator's app                                                                                            |
| Removing a device      | The signed device list is the source. The next app of an administrator that is online removes the device from every group. **Until then it can read on,** which is worse than today, so sending waits for the removal |
| The same message twice | IDs are remembered as today, because MLS leaves repeats by members to the app                                                                                                                                         |
| Storage                | The state of the library, encrypted under the passphrase like all other data. Saving it and saving a message have to be one transaction, or a key could be used twice                                                 |
| Private keys           | **Open problem:** a WebAssembly library holds keys in its own memory. Today they cannot be read out of the browser. This would be a step back, and has to be accepted or solved                                       |
| Padding                | The same seven sizes, with the padding that MLS has                                                                                                                                                                   |
| Backups                | The history only. The state of a group never goes into a backup, because an old state would use keys again                                                                                                            |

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

## Tests that decide if it works

- Somebody removed, or a removed device, cannot read the next message, also when the server holds back the change.
- Two changes at the same moment end in one state for all. All members joining at once does, too.
- A device that was away for 29 days catches up. One that was away for 31 days is told that it has to join again.
- The app is closed between saving and sending, and no key is used twice.
- The server sends changes twice, in the wrong order, or different ones to two members. No app accepts them silently.
- An app of today is not invited, and its own groups work as before.
- A member without the right does something that only administrators may do, and all others refuse it.
- After restoring a backup, no old state of a group is used.

## Not decided here

Which library, how large an MLS group may be, how often keys are renewed, and whether receipts exist in large groups. These need the trial in M3.
