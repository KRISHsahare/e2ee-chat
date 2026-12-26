# Part 4D: messages and synchronization on several devices

- **Status: built and tested end to end, and switched off.** Date: 25 December 2026.
- `devicesPerUser` stays 1 until someone outside the project has reviewed the design (D8 in the [decision](MULTIDEVICE_CRYPTO_DECISION.md)). Until then, accounts sign no list and everything goes out in message format 3, as before.
- The design is in the [architecture](MULTIDEVICE_ARCHITECTURE.md). This report says what was built, what differs, how it was checked, and what is open.

## What was built

| Asked for                             | How it works                                                                                                                                          |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Routing to devices                 | One encrypted copy for each device in the recipient's signed list. If the list is older than the server's, the server refuses the copy                |
| 2. and 10. Sessions and ratchets      | Stored by user, device and session. Each pair of devices has its own ratchet                                                                          |
| 3. Device ID in authenticated headers | [Message format 4](MESSAGE_FORMAT.md#which-version-is-used): both device IDs, and the public keys of both devices and both accounts are authenticated |
| 4. Copies for all authorized devices  | All copies and ratchet states are saved in one transaction before the first is sent. If a list changes in between, only the missing copies are made   |
| 5. The sender's own devices           | They get what was sent, edited, deleted, reacted to, pinned and read, and also contacts, blocks and timers                                            |
| 6. Acknowledgements                   | Each device confirms its own copy. "Delivered" needs one device of the recipient, "read" also                                                         |
| 7. Offline                            | A queue for each device, 30 days                                                                                                                      |
| 8. Deduplication                      | All copies have the same message ID, and each device remembers the IDs                                                                                |
| 9. Order                              | In order from each device. See the [limits](#known-limits)                                                                                            |
| 11. Removal                           | A new list without the device. The server deletes its queue, prekeys and logins, and refuses copies for it                                            |
| 12. Notices                           | Own devices are told at once. Contacts see "added" or "removed" among their security events once they know the new list                               |
| 13. History                           | Only if the user chooses it while linking. Encrypted like a file, without files, keys and disappearing messages, then deleted from the server         |
| 14. Recovery                          | A file and a code. A new browser takes the account over with new keys, and all old devices are removed                                                |

**Groups** did not get a new protocol. They stay separate messages for each member, now for each of the member's devices, with the ratchet that the private chats use. The signed list of changes keeps its format and its order. Only the
first device can change a group, because changes are signed with the account's key. No group encryption was invented.

## Old and new versions

| Point                        | Result                                                                                                       |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Existing message format      | Format 3 is still read, also what was queued before the update                                               |
| New format                   | Has the number 4, and goes only to accounts with a signed list. Only an app that reads format 4 can make one |
| Messages nobody can read yet | Kept encrypted, shown as "needs a newer version", and read after an update                                   |
| Verified contacts            | Safety numbers and marks stay, because they belong to the account and not to a device                        |
| Contact with an old app      | Goes on with the first device, which passes the messages on. Linked devices say that they cannot write there |
| End of the old format        | 30 days after a contact's first list, format 3 from that contact is refused and its old sessions are deleted |

This was also tried with the **real old app** (commit `9f8f041`) against the new app and server: 7 tests, in both directions.

## Removal: what it can and cannot do

A removed device gets nothing that is sent after its removal takes effect. That is the moment when the server has the new list. **It keeps everything that it received or copied before. No one can delete that from outside,** also not
the keys of files that are still on the server. The dialog says so.

If the **server** is dishonest and holds the new list back, contacts go on writing to the removed device until a message from the user tells them that a newer list exists, or for 45 days at most.

## Database

| Where   | Change                                                                                                                                                                  |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Server  | Version 7: a table `recoveries` with the last list and the proof. **Make a backup before the update.** Older servers cannot open the database afterwards                |
| Browser | Version 6: sessions get the device in their key, contacts get the last list, the outbox entry holds all copies, and a new store keeps messages in formats not known yet |

Both run in one transaction, so a failure leaves everything as it was.

## API

New: `GET /api/recovery/:username`, `POST /api/recovery`, `GET /api/users/:username/recovery` ([API](API.md#recovery)). Nothing old was changed or removed.

## Tests

| Check                                            | Result                                                                                                                                   |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Unit and integration tests, all projects         | 912 passed, 31 skipped, none failed                                                                                                      |
| Browser tests in Chrome                          | 123. In the full run 121 passed and 2 failed. Both were faults of the tests. Corrected, both passed twice. The full run was not repeated |
| The real app from before part 4 with today's app | 7 passed                                                                                                                                 |
| Types, ESLint and the search for secrets         | No problems                                                                                                                              |

**Protections broken on purpose, one at a time.** A test has to notice each.

| Part                                    | Broken | Noticed at first | Now                                    |
| --------------------------------------- | ------ | ---------------- | -------------------------------------- |
| Messages, lists, groups, recovery (4D)  | 14     | 7                | 12, and 2 are covered twice, see below |
| Linking (4C), once more on today's code | 19     | 18               | 19                                     |

- **Five protections of 4D had no test that needed them:** the end of the old format for new sessions, two lists with the same number, keys that the server swaps for a device in the list, a recovery with a file that was replaced, and sending a block at once.
  The code was right in all five. Each has a test now that fails when the protection is taken out.
- **Two are covered twice,** so taking out one changes nothing. What only our own devices may say is refused on arrival, and ignored again when it is stored. The keys of both devices are bound to a message, and their IDs, which are made from the keys, are compared. With both checks of the
  keys taken out, a test fails. For the first case, only one of the two checks was taken out.
- **One test of part 4C had become useless without anyone noticing.** It tried a list that does not follow the known one, but with a fixed number, and 4D had moved the numbers. It takes them from the known list now.

## What the tests found

| Finding                                                                                                         | Now                               |
| --------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| A block reached the other own devices only with the next message                                                | It is sent at once                |
| Sessions of the old format were never deleted                                                                   | They end after 30 days            |
| Swapped keys together with a false list were only noted as "wrong list", without the warning about changed keys | The warning is shown              |
| One test counted waiting messages before all receipts had arrived                                               | The test waits. The app was right |

**Which tests came first:** those for messages were written before the code, but first run after it. Taken back to the old client, 27 of them failed. The tests for versions, groups and history were written after the code. To make up for that,
protections were broken on purpose, see above.

## Different from the request or the design

- **Contacts are not told about a new device by the server.** They learn it from the next message. The server could hide it anyway.
- **Not the same on all devices:** marks for compared contacts, archived and muted chats, settings, and messages deleted only on one device. Marks come along with the history.
- **Pinning in a group** also works on linked devices of administrators, because pins are ordinary messages.
- **While correcting the documents of part 4C,** three sections of the architecture had been deleted by mistake. They are back.

## Known limits

- **Nobody outside has reviewed the design or the code.** The tests show that it does what was planned, not that the plan is secure.
- **No common order.** Messages written at the same moment on two devices can stand in a different order on each device.
- **A group message written before a device has heard that someone joined** does not reach that new member. This was so before, but a linked device that was just opened meets it more easily.
- **A contact accepts messages from a removed device** until it knows the new list.
- **The server learns more:** how many devices an account has, when each is used, and which copies belong together.
- **Going back to a backup of the server from before a recovery** brings the old keys back. From reading the code, the recovered browser then cannot log in, and the recovery has to be done again with the same file. This was not tried.
- **A large group is a lot of messages.** With 20 members and 3 devices each, one message is 59 copies, and the server takes 600 a minute from one user.
- **History has no files,** and damaged history is not sent again. Remove the device and link it once more.
- Not tried: real phones, a real camera, Safari, screen readers, and linking over a slow network.

## Next

1. **D8:** find someone independent to review the design and the code. The [questions](MULTIDEVICE_THREAT_MODEL.md#questions-for-the-reviewer) are written down. **Several devices stay off until then.**
2. **SAFE-02** is built ([how it works](DEPLOYMENT.md#asking-old-pages-to-reload)). It still has to be released and in use for a while before format 4 is.
3. Linking and format 4 have to be released together.
