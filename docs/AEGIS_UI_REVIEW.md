# AEGIS: screenshot review of part 2C

Part 2C brought every screen into the [design system](AEGIS_DESIGN_SYSTEM.md). This page shows the result of each batch, what was wrong in the pictures, and what was not checked.

All pictures come from the running app with real accounts, chats and events of a test database. They are taken by the test
[`responsive.e2e.ts`](../apps/web/e2e/responsive.e2e.ts), which opens 31 states of the screens at 320, 375, 430, 768, 1024, 1280, 1440 and 1920 px, in light and dark. At each width it fails
if the page scrolls sideways, or if a control is outside the window, covered or smaller than 24 px. To make new ones:

```
PICTURES=<folder> npx playwright test responsive # in apps/web
```

Nothing changed in the encryption, the format of messages, the database or the server.

## Batch 1: the frame

![Batch 1: first steps, command palette and the narrow column](images/review-1.png)

- One row for the brand, the command palette, Contacts, Security and the width of the column. The open page is marked.
- One search field. "Find someone by username" and "New group" are behind the plus, and open by themselves for someone without chats.
- The command palette opens with Ctrl K or ⌘ K and works with the keyboard alone. It holds the chats, the pages and actions such as "Lock".
- The column of chats can be made narrow, and stays so after a reload.

**Found in the pictures and fixed:** at 768 px the header of a chat was squeezed into five lines, and the own name floated in the middle of the column.

## Batch 2: messages

![Batch 2: a chat with a quote, a file and reactions](images/review-2.png)

- A line above the first new message, and a button back to the newest one after scrolling up.
- "Today" and "Yesterday" instead of dates, and hours without a leading zero.
- Quotes have an edge, files a surface of their own, and names in groups a small avatar. The list says who is writing.
- The arrows lead from one picture of a chat to the next. Hidden pictures of strangers are left out.
- The search marks what it found, and says what to do when there is nothing.

**Found in the pictures and fixed:** on phones, an answer with a long quote was cut off at the right edge. The same rules were there before part 2C.

**Kept as it was:** the voice player and the recorder, which already show a waveform, the time and the speed.

## Batch 3: contacts and groups

![Batch 3: contacts, a new group and its details](images/review-3.png)

- "Decline" stands beside "Accept" in the list of requests. Empty lists have a button that leads to the lookup.
- "Create group and invite 2" says what happens. From nine contacts on, the list can be searched.
- Members and invited people are listed apart, and administrators have a badge.
- The details of a person show the history of their keys, taken from the real security events.

## Batch 4: security

![Batch 4: security, settings and privacy](images/review-4.png)

- Contacts whose keys were not compared have a "Compare" button in the list.
- The safety number says when it was compared. The result of comparing has an icon and words.
- The form for a new passphrase counts the missing characters. It does not rate the passphrase, because no such rating would be honest.
- "Restore a backup" can be closed again. Before, only leaving the page did that.

**Found by the test and fixed:** on phones, the days of the event chart were too narrow to tap. Now each week has a row.

## Batch 5: Security Lab

![Batch 5: the Security Lab and the sign-up](images/review-5.png)

- Each attack has a sentence in the list, and a mark after it was watched to the end.
- The steps are numbered and connected. The attacker's card has a red edge.
- The last step offers the same attack the other way round, and the next one.

**Found by tests and fixed:** on phones, the mark "Watched" moved the buttons that someone was pressing.

## Batch 6: sign-up and settings

The pictures are above, with batches 1, 4 and 5.

- "First steps" on the empty screen: find a friend, set a passphrase, compare a safety number, make a backup. Each is ticked only when it is really done.
- Sign-up says when a username fits the rule. Whether it is free, only the server knows.
- Settings have three pages: Account, Preferences and Privacy. Old links open Account.

**Found by a test and fixed:** deleting the account opened the home screen a moment too early. Its "First steps" then read from the storage while it closed, which caused an error in the
console. Now the address changes after the deletion.

## Tests on 25 December 2026

- 95 browser tests in Chrome passed, and so did 543 unit and integration tests. 17 were skipped.
- ESLint, Prettier, the type check and the search for secrets found nothing, and `npm audit` knows no vulnerabilities.
- Firefox and WebKit only run on GitHub. They did not test this part yet.

## Not checked

- A real phone, Safari on an iPhone, and a screen reader. The widths were tried in Chrome on Windows.
- "First steps" are not shown on phones, where the list of chats fills the screen. **Since part 7, on 25 December 2026, they are under the list** ([report](AEGIS_USER_JOURNEY_REPORT.md)).
