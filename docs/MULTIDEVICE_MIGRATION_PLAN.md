# Several devices: migration plan

- **Status: steps 2 to 7 are built and tested, but not released, and several devices are switched off.** Date: 25 December 2026.
- The [decision](MULTIDEVICE_CRYPTO_DECISION.md) for path A was made on 25 December 2026. **Step 0 is only half done: the reviewer is missing.** The owner had step 3 built first. This is safe: apps of today work with it, and it accepts one device for each account. **More need the review.** Step 1 (SAFE-02) is built, but not released, so old pages are not gone yet. [Path B](#path-b-instead) has its own section.

## What must stay

1. No account, message, contact or group gets lost, and no safety number changes.
2. Private keys stay where they are.
3. Messages in format 3 that are on their way can still be read.
4. Someone who never links a second device notices nothing.

## The most dangerous point

**An app of today throws away a message in format 4 for good.** It treats an unknown version as damaged, confirms it, and the server deletes it. We tried it with the present code: "Unsupported
message version: 4".

The rule against it: **format 4 goes only to accounts that have a signed device list.** Only an app that understands format 4 can create one. So there is no guessing and no version number that the server could
make up. An account without a list gets format 3, as today.

> **The gap in this rule is closed, on one condition.** For a short time, linking existed without format 4. That code was never committed or released, so every list in use comes from an app that reads format 4.
> **Linking and format 4 must be released together.** While `devicesPerUser` is 1, accounts sign no list, and everything goes out in format 3 as before.

**Tried with the real old app:** the app of commit `9f8f041`, from before several devices, chatted with the new one through the new server, in both directions. Nothing was lost, and the safety number stayed the same ([how to repeat it](TESTING.md#several-devices)).

## Steps

Each step is a change of its own, with its tests, and can be used on its own. **Up to step 4 nobody sees anything new.**

| #   | Step                                                                                                         | Can be undone                                      | Goes on when                                                                                              |
| --- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 0   | Answer D1 to D8. Someone outside reads architecture and threat model                                         | Yes                                                | Decision and review are written down                                                                      |
| 1   | SAFE-02: the server tells old pages to reload                                                                | Yes                                                | It is in use, and old pages are gone                                                                      |
| 2   | `packages/crypto`: device list, format 4, linking, recovery. Not used by the app yet                         | Yes                                                | All tests pass, also the [mistakes of others](MULTIDEVICE_THREAT_MODEL.md#mistakes-of-others-to-test-for) |
| 3   | Server: new tables and endpoints. Existing accounts become accounts with one device. Old requests still work | Only with the database copy                        | Old and new app both work with it                                                                         |
| 4   | App: each account signs a list with one device. Format 4 between such accounts                               | **No.** Contacts have seen lists and never go back | It ran for a while without trouble. All tests also pass in Firefox and WebKit                             |
| 5   | Linking and copies for each device, behind a switch                                                          | The switch can be turned off                       | A review of the **code** is done. Tried on real phones                                                    |
| 6   | Removing devices, history, groups with several devices                                                       | The switch                                         | A removed device gets nothing more, shown by tests                                                        |
| 7   | Recovery. The switch is on for everyone                                                                      | Hardly. Files with recovery keys exist             | The documents and texts in the app are right                                                              |
| 8   | Format 3 is no longer sent. Later no longer read                                                             | No                                                 | No account without a list was active for 60 days                                                          |

**Before steps 3 and 4:** a copy of the database with the existing backup command, tried out by restoring it.

## The database of the server

**Built on 25 December 2026** as version 6, in [database.ts](../apps/server/src/database.ts). `users` keeps its rows, IDs and identity keys. All steps run in one transaction: if one fails, the database stays at version 5.

```sql
CREATE TABLE devices (
  id                       INTEGER PRIMARY KEY AUTOINCREMENT, -- Never used twice
  user_id                  INTEGER NOT NULL REFERENCES users (id),
  public_id                BLOB    NOT NULL, -- First 16 bytes of a hash of its keys
  is_first                 INTEGER NOT NULL,
  identity_key             BLOB    NOT NULL,
  identity_key_signature   BLOB    NOT NULL,
  signing_key              BLOB    NOT NULL,
  signed_prekey_id         INTEGER, -- Null until the device has uploaded one
  signed_prekey            BLOB,
  signed_prekey_signature  BLOB,
  signed_prekey_created_at INTEGER,
  removed_at               INTEGER, -- Its keys stay, so that it is never added again
  UNIQUE (user_id, public_id)
) STRICT;

CREATE TABLE device_lists (
  user_id   INTEGER NOT NULL REFERENCES users (id),
  number    INTEGER NOT NULL,
  body      TEXT    NOT NULL, -- Exactly as it was signed
  signature BLOB    NOT NULL,
  PRIMARY KEY (user_id, number)
) STRICT;
```

| Table              | Change                                                                                                         |
| ------------------ | -------------------------------------------------------------------------------------------------------------- |
| `one_time_prekeys` | Belongs to a device now. All rows are copied, also which were used. The name stays, because the backup uses it |
| `sessions`         | New column `device_id`. Logins go on working                                                                   |
| `messages`         | New column `device_id`, filled with the first device. New index for the queue                                  |
| `login_challenges` | Made anew, for devices. They live for one minute only                                                          |
| `users`            | The four columns of the signed prekey moved to `devices`. They were copied first, in the same transaction      |

**Tried out:**

- The old server made a database with real clients, and the new one opened it. The login from before still worked, the keys were the same, and the waiting message arrived.
- A database of 218 MB with 2,000 accounts, 400,000 prekeys and 100,000 messages took 3.4 seconds on this computer, and had 293 MB afterwards. **The disk needs that room.**
- A step that fails halfway leaves everything as it was.
- An older server refuses the new database.

**Not tried:** the real database of anyone. **Make a backup before the update.** Going back means restoring it, and losing what came after.

**After going back to a backup,** the server has an older device list. A device that was removed since then can log in again, until the first device sends its newer list. The server accepts that list although numbers are
missing in between. The first device does it at its next login, which is tested.

## The database in the browser

Version 6 is built. It comes from version 5 in one transaction. The plan was:

| Store      | Change                                                                                                  |
| ---------- | ------------------------------------------------------------------------------------------------------- |
| `account`  | Its keys become the account identity **and** the first device. Nothing is made anew                     |
| `sessions` | The key becomes user, device and ID. Existing ones belong to the contact's first device and to format 3 |
| `contacts` | New: the last list, and its number. Old keys, marks and dates stay                                      |
| `outbox`   | One entry for each device. What was already encrypted in format 3 is sent as it is                      |
| `devices`  | New: names of the own devices, and which of them did what                                               |

- An app with an older version closes the database when a newer one asks for it. This exists today.
- With a passphrase, new readable fields have to be part of the authenticated data, as for all others.
- **Chats, files, groups and backups do not change.** Old backup files can still be read.

**Different from the plan:** the outbox keeps one entry for each message, with all its copies inside, so that they are saved or lost together. Names of devices are not stored, because devices have none, only IDs. A new store `later` keeps
messages in formats that this version does not know, 1,000 at most.

## While both formats are in use

| Sender | Recipient           | What happens                                                                      |
| ------ | ------------------- | --------------------------------------------------------------------------------- |
| Old    | Old                 | Format 3, as today                                                                |
| New    | Old, without a list | Format 3 to the one device. The sender's other devices get their copy in format 4 |
| Old    | New                 | Format 3 to the first device. **It passes the message on to the others**          |
| New    | New                 | Format 4 to each device                                                           |

- Format 4 starts new sessions. The old ones stay for 30 days to read late messages, and are then deleted.
- 30 days after the first list of a contact was seen, format 3 from them is refused.
- **Server from before with a new app:** the app asks which version the server has, and waits with lists until it knows version 6.

## Tests that decide

- Every row of the table above, in both directions, with real browsers.
- Upgrade in the browser with data from version 5: chats, group, passphrase, waiting messages, compared contact. The safety number before and after is the same.
- Crash in the middle of each upgrade, and between saving and sending copies.
- 1, 2 and 3 devices for each side, with some offline, in private chats and in a group of 20.
- The time and memory for a message to a group of 20 with 3 devices each, on a real phone. The [measured numbers](MULTIDEVICE_CRYPTO_DECISION.md#costs-that-were-measured) are only for encryption on a computer.
- The existing tests, unchanged.

## When to stop

Any of these stops the work until the owner has decided:

- The review finds a mistake in the design.
- A safety number changes, or an account or message is missing after an upgrade.
- An old app loses a message.
- A step needs a cryptographic choice that D1 to D8 do not cover.

## Path B instead

The steps 1 and 3 and the queues for each device are needed as well. What differs:

| Topic      | Path B                                                                                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| First step | The trial from the [master plan](AEGIS_MASTER_PLAN.md#the-gate-before-phase-7), on a branch of its own. It has to show size, security policy and server work       |
| Identities | New for everybody. The old signing key could sign the new identity, so that contacts see who it belongs to. **Safety numbers change, and everyone compares again** |
| Sessions   | All end. Waiting messages have to be collected first, or are lost                                                                                                  |
| Groups     | Made anew, with new invitations                                                                                                                                    |
| History    | Stays in the browser, readable or under the passphrase. The library has a store of its own beside it                                                               |
| Lab        | Keeps the own protocol, and has to say that the chat uses another                                                                                                  |
| Updates    | Someone has to follow the advisories and update quickly, for as long as AEGIS runs                                                                                 |
| Undo       | Not possible once people have new identities                                                                                                                       |

## Effort

The [roadmap](AEGIS_IMPLEMENTATION_ROADMAP.md) lists MDEV-01 to MDEV-04 as three large tasks and a medium one. This research confirms that and adds two: recovery, and the review. **It is the largest and least
reversible change in the plan.**
