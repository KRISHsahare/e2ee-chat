# Report: from small to large groups (part 11B)

- **Status, 27 December 2026: step 1 of the [plan](GROUP_MIGRATION_PLAN.md) is built and switched off.** What it does and how it was tested: [protocol report](GROUP_PROTOCOL_REPORT.md).

## What happens to existing groups

**Nothing.** They keep 20 members, their format and their rules. No group is ever changed into another kind.

## Data

| Where           | Change                                                                                                                                                                                 |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Server database | None                                                                                                                                                                                   |
| In the browser  | **Version 7 to 8**, although nothing stored is changed ([why](#going-back)). For each contact, two optional fields: the kind of group they understand, and whether they were told ours |
| Messages        | An optional field `groups` in the profile. Old apps ignore it. Lists with `v: 2`, only for large groups                                                                                |
| Backups         | Large groups are in them like small ones. Not tried: an older app restoring such a backup. Restored groups can only be read, never written to                                          |

**After this update, each app sends one extra profile message to every contact,** once, also if large groups are switched off. Without it, nobody would know who can be invited later.

## Moving a group

1. In the details of a small group, an administrator chooses "Start a larger one with these people".
2. The name and all members who are contacts are filled in. The app names those who are not contacts, and those who need a newer version.
3. Everybody gets an invitation and accepts it. The old group stays, with its history.

**Simpler than planned:** the two groups do not link to each other, and timers are not taken over. Administrators can say in the old group that a new one exists. The rest can follow if somebody misses it.

## Old apps

Tried with two real old versions beside the new one, from before linked devices, and the last one before this change:

- They chat with new apps, also in small groups.
- **They are not invited to large ones.** The app says who needs an update, and makes nothing.
- If a changed app sends them the list anyway, they show no group and no error, and later messages arrive.
- After the update they say what they understand, and can be invited.

## Switching it on

1. If possible, let somebody independent look at [the added rule](GROUP_PROTOCOL_REPORT.md#the-added-rule) first. The owner has approved it, but that is not a review.
2. Update the server, and give people some days to open the new version. `oldestApp` can [ask old pages to reload](DEPLOYMENT.md#asking-old-pages-to-reload).
3. Set `LARGE_GROUPS=on` and restart.

## Going back

- **`LARGE_GROUPS=off` stops new ones.** Existing ones go on, also with new invitations, but at the lower limits: a text to 50 people with three devices each can then take longer.
- **The app cannot go back to an older version once it was opened.** The older one then says that the data is newer, and does not open. Nothing is deleted, and the newer app opens it again. The plan expected no change here. We found that the last version before this one reads the stored list of a large group by the rules of small ones. It would get other members, and could go on writing to somebody who was removed.
- The server can go back, because its database is unchanged.

## Gates of the plan

| Gate                              | State                                                                                                  |
| --------------------------------- | ------------------------------------------------------------------------------------------------------ |
| M1: need and approval             | Approved by the owner. The reason was left open                                                        |
| M2, M3: library and trial of it   | Do not apply to step 1                                                                                 |
| M4: threat model                  | [Updated](THREAT_MODEL.md)                                                                             |
| M5: review from outside           | **Open.** The plan asks for it only for new cryptography. We recommend it here too, for the added rule |
| M6: built and switched off        | Done                                                                                                   |
| M7: real phones, Safari, old apps | Old apps done. **Phones and Safari open**                                                              |
| M8: switched on                   | **Open.** The owner's decision                                                                         |
