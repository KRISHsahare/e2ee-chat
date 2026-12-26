# User journeys

Part 7, 25 December 2026. Twenty journeys were checked against one rule: every operation gives an answer at once, shows that it is working, has a result, has a way out of an error, and asks before something is lost.

The check was done by reading all of the interface code, by tests, and by looking at the screens at eight widths in both themes. **Nobody outside the project was watched using it**, and real phones, Safari and screen readers were not tried.

## What was wrong, and is fixed

Each of these had a test that failed before the change (`apps/web/e2e/journeys.e2e.ts`).

| #   | Found                                                                                                             | Now                                                                                                       |
| --- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 1   | **A double click on "Create group" made two groups**, and invited everyone twice                                  | The button says "Creating the group", and a second press does nothing                                     |
| 2   | **"Decline" deleted the messages of a request at once**, and nothing could bring them back                        | It asks first, in the chat and under Contacts                                                             |
| 3   | Removing a contact or a group member, or taking back an invitation, happened with one press                       | Each asks, and says what follows                                                                          |
| 4   | Throwing away a voice message of up to 10 minutes took one press                                                  | From 10 seconds on, recording pauses and the app asks. Shorter ones go at once                            |
| 5   | "Copy text" and "Forward" said nothing when they worked. **When copying was blocked, the app blamed a full disk** | A short message says "Copied" or "Forwarded to …". The error names the real reason                        |
| 6   | Deleting a chat was only announced to screen readers                                                              | Everybody sees it                                                                                         |
| 7   | "First steps" were missing on phones                                                                              | They are under the list of chats. As soon as there is a chat, they fold into one line                     |
| 8   | "Set it" and "Make one" led to the top of the long security page. The user had to look for the right part         | They lead to the part itself, also with the keyboard. The command palette knows "Passphrase" and "Backup" |
| 9   | "Find" showed nothing while it asked the server, and "The search failed" did not say why                          | "Looking", and without a connection the app says that                                                     |
| 10  | A contact whose chat was deleted could not be found by the search or the palette                                  | Both find them                                                                                            |
| 11  | A search without a result was a dead end for people who had typed a new username                                  | It offers "Find someone new"                                                                              |
| 12  | After "Accept", "Unblock" or "Join", the button was gone and the keyboard started at the top of the page again    | The focus goes to the message box, or to the title of the list. On touch screens no keyboard pops up      |
| 13  | "Check again" for the logins gave no sign that anything had happened                                              | "Checking", then "Read at 10:29"                                                                          |
| 14  | A group name of only spaces was ignored without a word                                                            | "Give the group a name.", and the field has the focus                                                     |
| 15  | Forms for passphrase and restore said what was wrong, but not where                                               | The field is marked and has the focus. Restore names the one thing that is missing                        |
| 16  | Linking a device: checking the passphrase took a moment without a sign. "Remove" too                              | "Checking" and "Removing"                                                                                 |
| 17  | The keyboard shortcuts were written down nowhere                                                                  | The empty page names Ctrl K (⌘ K), and "Keyboard shortcuts" in the palette lists all of them              |
| 18  | "Archived" did not show that it can be opened                                                                     | It has the usual triangle                                                                                 |

Two gaps that were [known before](AEGIS_GAP_ANALYSIS.md) belong here and are closed as well:

- **UX-01:** a chat said "You cannot write to each other" although the server did not know about the block yet. Now it says so until the server knows. **The test for it found an older fault:** if the request failed while the live connection survived, the app only told the server at the next connection, which could take hours. Until then the server still passed messages on, and the app threw them away. Now it tries again as soon as the browser says that the network is back, when the page is looked at again, and every hour.
- **UX-03:** a notice disappeared after 8 seconds, also under the mouse or with the keyboard on it. Now it waits.

Number 16 has no test of its own that failed first: it is visible for less than a second. The linking tests cover the steps around it.

## The twenty journeys

"Asks" is the question before something is lost. A dash means that nothing is lost.

| #   | Journey                  | Works on it                                             | Result                                                  | If it fails                                                                                                                          | Asks                                             |
| --- | ------------------------ | ------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| 1   | First visit              | A loading line                                          | Sign-up, with an example of what the server sees        | A page that says why, with "Reload"                                                                                                  | –                                                |
| 2   | Registration             | "Creating your keys"                                    | The empty page and the first steps                      | Taken, server full, too many tries, or no connection. The name stays                                                                 | –                                                |
| 3   | Account creation         | The same press as 2: there is no e-mail and no password | "Connected"                                             | As 2                                                                                                                                 | –                                                |
| 4   | Initial security setup   | "Encrypting"                                            | A sentence that says what is encrypted, and what is not | The field with the mistake                                                                                                           | Removing needs the passphrase                    |
| 5   | Adding a contact         | "Looking"                                               | The chat opens                                          | Nobody has that name, no connection, or too many searches                                                                            | Decline, remove, block                           |
| 6   | Verifying a contact      | –                                                       | "Verified", only after the user said so                 | "The numbers are different", and what to do                                                                                          | Accepting new keys                               |
| 7   | Starting a conversation  | "Loading messages"                                      | The message box has the focus                           | The chat says why nothing can be sent                                                                                                | Deleting the chat                                |
| 8   | Sending messages         | A clock at the message                                  | Sent, delivered, read                                   | The reason and "Send again". Offline messages wait                                                                                   | Deleting, for me or for everyone                 |
| 9   | Attachments              | "Preparing" for each file, then "Loading"               | The file in the chat                                    | The reason at the file. The others can still be sent                                                                                 | –                                                |
| 10  | Voice messages           | Time and level                                          | A player                                                | Blocked, missing or busy microphone, and what to do                                                                                  | Deleting from 10 seconds on                      |
| 11  | Creating a group         | "Creating the group"                                    | The group opens                                         | A name or a contact is missing                                                                                                       | –                                                |
| 12  | Group members            | "Joining", "Declining"                                  | A line in the chat                                      | The reason                                                                                                                           | Removing, taking back an invitation, leaving     |
| 13  | Linking a device         | Each step has a title                                   | "The device is linked", after its first answer          | Expired, wrong code, wrong number, no network. "Start again"                                                                         | The number is typed, not only confirmed          |
| 14  | Revoking a device        | "Removing"                                              | "It can no longer log in."                              | It may still log in, and the app tries again                                                                                         | Yes, and says what stays on it                   |
| 15  | Security alerts          | –                                                       | Open warnings, each with a button to the place          | They stay until the cause is gone                                                                                                    | –                                                |
| 16  | Making a backup          | "Encrypting"                                            | The file and a code that is shown once                  | Wrong passphrase, or the file could not be made                                                                                      | "Done" needs a tick: file and code are kept      |
| 17  | Restoring a backup       | "Restoring"                                             | How many chats and messages                             | Wrong code, or not a backup. Nothing was changed                                                                                     | Chats that are here are never replaced           |
| 18  | Security Lab             | Every step                                              | A summary of what happened                              | "Try again" ([report](SECURITY_LAB_COMPLETION_REPORT.md))                                                                            | Isolated from the account                        |
| 19  | Privacy settings         | –                                                       | The switch itself                                       | A notice, and the switch stays as it was                                                                                             | –                                                |
| 20  | Recovering from an error | –                                                       | –                                                       | Without a connection the app reconnects by itself. An old page, a lost key, a full disk and a second tab each have their own message | Deleting only here, if the server did not answer |

13 and 14 are built and tested, but **switched off** until someone outside the project has reviewed the design ([decision](MULTIDEVICE_CRYPTO_DECISION.md)). On a normal server nobody sees them.

## What was left out on purpose

- **No new settings**, no tour, no pop-ups and no percentage. The first steps follow what was really done.
- **No question before harmless things**: unblock, unpin, mute, archive, "Undo verification", ending a login. They can be done again, or make things safer.
- **No success message where the result can be seen**, for example after a switch or a sent message.
- No new shortcuts. The palette reaches everything.
- No new dependency, no change to the server, the database or the encryption.

## Known limits

- A recording is lost without a question if another chat is opened. Written text is kept.
- Pressing a button in a dialog for the second time while it fades out was only tried in Chrome.
- While someone reads the list of shortcuts, a success message can lie behind it.

## Tests

| File                               | Journeys                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------ |
| `journeys.e2e.ts` (new, 15 tests)  | 1–5, 7–12, 15–17, 20, and everything in the first table except 16 and 18 |
| `chat.e2e.ts`, `messaging.e2e.ts`  | 2, 5–8, 11, 12                                                           |
| `media.e2e.ts`                     | 9, 10                                                                    |
| `linking.e2e.ts`, `devices.e2e.ts` | 13, 14                                                                   |
| `security.e2e.ts`                  | 4, 6, 15–17, 20                                                          |
| `lab.e2e.ts`                       | 18                                                                       |
| `media.e2e.ts`, `interface.e2e.ts` | 19, 20                                                                   |
| `responsive.e2e.ts`                | All screens at eight widths, with four new states                        |

On the final code: 1035 unit tests passed, 31 were skipped and none failed. All 152 browser tests passed in Chrome on Windows. Firefox and WebKit only run on GitHub, and did not test this part yet.

The full browser run before that had one failure, in the test of the photo that grows out of its preview. The test pressed the button by script, so the focus stayed in the message box, and the app did not animate because it took that for keyboard use. Only the test was changed.
