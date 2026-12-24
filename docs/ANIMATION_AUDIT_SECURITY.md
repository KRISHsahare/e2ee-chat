# AEGIS: motion in the Security Center

This report looks at the security screens: the Security page, comparing safety numbers, the warning about
changed keys, backups and security notices. It only contains suggestions. It changes no code itself.

- **Checked:** commit `4a75eee`, on the branch `feat/swipe-to-reply`. Paths start at `apps/web/src/`.
- **Built since then:** corrections A to E, and the suggested motion 1 and 2, with tests. Their descriptions show the state
  before. Correction F followed with AEGIS_ANIMATION_REVIEW.md. Number 3 was left out, because the list now stands at the end of the page.
- **Method:** Emil Kowalski's rules. An idea has to pass four questions: how often people see it, why it
  moves, whether it stays fast, and whether motion helps there. Your strict requirements come first.
- **See also:** [AEGIS_ANIMATION_OPPORTUNITIES.md](AEGIS_ANIMATION_OPPORTUNITIES.md) for the whole app. Where
  I changed my advice since then, this report says so.

## Result

**Fix a security bug first.** After a contact's keys change, the app can show "The numbers are the same. You
can accept the new keys." in green, although nobody compared the new number. This is
[correction A](#a-an-old-result-approves-new-keys). It matters more than everything else here.

**The Security Center needs very little motion.** I recommend three short fades of 180 ms. Nothing slides,
grows, counts or pulses. Warnings on the page do not move at all: they are complete in
their first frame. Only the notices at the edge keep the entry they have.

### What exists in AEGIS

| You asked about            | What AEGIS has                                                                        | Advice                              |
| -------------------------- | ------------------------------------------------------------------------------------- | ----------------------------------- |
| Device verification        | **Does not exist.** There is one browser for each account (`ui/Security.tsx:261-266`) | No motion                           |
| Contact verification       | People compare safety numbers, by eye or by typing (`ui/SafetyNumber.tsx`)            | **Fade**, number 1                  |
| Session establishment      | A number in the overview, and an everyday event. Nothing in the chat                  | Only the new row, number 3          |
| Device linking             | **Not built**, and the page says so (`ui/Security.tsx:413-415`)                       | No motion                           |
| Device revocation          | The closest thing: ending another login (`ui/Security.tsx:398-400`)                   | **Confirmation line**, number 2     |
| Encryption status          | The tile "Stored data", and the Passphrase panel                                      | **Confirmation line**, number 2     |
| Key lifecycle events       | Facts under "Your keys", and events in the timeline                                   | No drawing. The row fades, number 3 |
| Security notifications     | Notices at the right edge. Their motion is built                                      | **Keep**                            |
| Backup and recovery status | The Backup panel, and a tile with the time of the last one                            | **Confirmation line**, number 2     |
| Security activity timeline | "What happened" with 5 events, and the Events tab with all of them                    | **Fade everyday rows**, number 3    |

I did not invent motion for devices. A picture of a "linked device" would show something that is not there.

## Correct these first

These are not animations. Motion would make most of them worse, because it would confirm something untrue.

### A. An old result approves new keys

**What happens.** I saw this in Chrome, with the attack from the project's own tests
(`apps/server/demo/swap-keys.ts`):

1. Ann types Bob's safety number. The app says "The numbers are the same." She closes the dialog.
2. The keys for Bob change. The red warning appears, and it correctly says not to trust them yet.
3. Ann presses "Show new safety number".
4. The dialog shows the **new** number. Below it are still the **old** typed number and, in green: "The numbers
   are the same. **You can accept the new keys.**"

Pressing "Compare" again gives the right answer: "The numbers are different." But the screen gives Ann no
reason to press it. The app itself advises her to accept the keys of an attacker.

**Why.** The dialog stays in the page after it closes, and so does the result (`ui/SafetyNumber.tsx:78`). Only
typing clears it (`:95`). The second sentence is added as soon as the keys are new (`:104`).

**When it happens.** Ann has to use the box for typing, and stay in this chat until the keys change. After a
reload or after opening another chat, the result is gone. The existing browser test reloads the page before
this step (`apps/web/e2e/chat.e2e.ts`), so it did not notice.

**Suggestion.** A result belongs to one number. Start the form fresh whenever the safety number changes, for
example with `key={safetyNumber}` on `CompareForm`. Add a browser test without the reload.

### B. "You compared keys" can be written down without a verification

If the keys change at the moment someone marks a contact as verified, the app rightly keeps the contact
unverified (`client/key-store.ts:324`). But it still records "You compared keys with Bob. Both numbers were the
same." (`client/chat-client.ts:1179-1183`). I confirmed this with a unit test. In the app it needs an unlucky
moment, because the button disappears once the new keys are known.

**Suggestion:** `markVerified` in the store returns whether it saved something. Only then record the event.

### C. Four texts say more than the app knows, or the wrong thing

| Where                                 | What it says                                                               | What is true                                                                                                                                            |
| ------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New session, `ui/texts.ts:168`        | "Both sides agreed on fresh keys."                                         | For the person who writes first, it is recorded **before anything is sent** (`client/chat-client.ts:1524-1531`). The other side has not taken part yet. |
| "Mark as verified", `ui/texts.ts:105` | "Both numbers were the same."                                              | The app knows this only if the number was typed in. Otherwise the user said so.                                                                         |
| Backup tile, `ui/Security.tsx:280`    | "Made", with the time                                                      | The file was encrypted. The tile already says "Made" before anyone presses "Download the file".                                                         |
| "End" fails, `ui/Security.tsx:399`    | "That could not be saved in this browser. Check that the disk is not full" | The **server** refused. The other login is still active. The text comes from `ui/ChatScreen.tsx:55-57`.                                                 |

**Suggestion:** "Your browser made fresh keys for it", "You marked the numbers as the same", "Encrypted" with
"Did you save the file?", and "The server did not end this login. It is still active."

### D. Buttons move while you aim at them

At 1440 px, something arrived on the Security page while it was open:

| What happened                            | What moved                                                                                          |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------- |
| The first event arrived                  | "Check again" and "Make a backup" jumped down **198 px**                                            |
| The second event, with the page scrolled | The same buttons jumped **94 px**                                                                   |
| "Make a backup" was pressed              | "Your keys" changed from the right column to the left one, and Backup moved to the top on the right |

"End" and "Remove passphrase" stand on the same page. A click could hit the wrong button.

**Suggestion:** put "What happened" below the panels, so that everyday events move nothing. Real warnings may
still move the page, because they belong at the top. Give the panels two fixed columns instead of the CSS
`columns` that share them out again (`styles/security.css:46-50`). Do **not** animate the movement: a button
that slides is still not where you aimed.

### E. The focus is lost, and "End" is silent

- After "Done" in a backup, after setting a passphrase and after ending a login, the focus was on `BODY`. People
  with a keyboard start at the top again. **Suggestion:** move it to the title of the panel.
- I let the server take one second to end a login. During this time, **nothing on the screen changed**. The
  button still said "End", and could be pressed again. **Suggestion:** the button says "Ending" at once, like
  "Encrypting" in the backup.

### F. A second security notice replaces the first

All security notices share one place (`ui/Notices.tsx:50-54`). A new warning takes the place of the old one in
one frame, even if nobody has read it. Only three notices fit on the screen, so three newer ones about chats can
also push a warning out (`:53`). Every warning stays in the timeline. **Suggestion:** say it in words, for example
"2 security warnings", and never push a warning out. Motion alone would not tell anyone that something is missing.

## Recommended motion

| #   | Where                                                                             | Today                                     | Purpose                     | How often                  | Suggested motion                                    |
| --- | --------------------------------------------------------------------------------- | ----------------------------------------- | --------------------------- | -------------------------- | --------------------------------------------------- |
| 1   | A contact becomes verified: `ui/Details.tsx:63-66`, `ui/Conversation.tsx:186-199` | Text, icon and colour change in one frame | State indication            | Rare, about once a contact | The new state fades in, opacity 0 to 1, 180 ms      |
| 2   | Confirmation lines on the Security page                                           | Mostly missing                            | Feedback                    | Rare                       | The line fades in, 180 ms. Errors are there at once |
| 3   | A new everyday event in an open list: `ui/SecurityEvents.tsx:201-229`             | The row appears in one frame              | Preventing a jarring change | Occasional                 | Only this row fades in, 180 ms                      |

All three use `--ease-out`, which is `cubic-bezier(0.23, 1, 0.32, 1)` (`styles/tokens.css:68`), and change only
`opacity`. Nothing changes its place, so reduced motion needs no extra rule.

### 1. A contact becomes verified

**Purpose.** To show that the state changed, and where. The motion says "this is recorded". It must never say
"this is proven".

**Exact trigger.** All of these have to be true:

- The same contact was on the screen before, with `isVerified: false`.
- The app has read the contact again from the store after `markVerified` finished, and it says
  `isVerified: true` and `hasNewKeys: false`.

**Not a trigger:** the click on "Mark as verified", the closing of the dialog, a typed number that is still being
compared, opening a chat that was verified before, and a reload.

| Change                       | Motion                                                                                    |
| ---------------------------- | ----------------------------------------------------------------------------------------- |
| Not compared to verified     | The new icon and text fade in once                                                        |
| Verified to not compared     | None. It is an undo and has to be there at once                                           |
| Anything to **changed keys** | **None.** The red warning takes the place of the message box, complete in its first frame |
| Changed keys to accepted     | None. The contact is unverified again. A soft change would look like a success            |

**I changed my advice.** The first report proposed a check mark that draws itself (its number 6). I no longer
recommend it. A check mark that draws itself looks like a machine that finished checking something, but a
person compared the numbers. That is exactly what you want to avoid.

### 2. Confirmation lines

**Purpose.** To say what really happened, in the panel where the button was pressed. One line, one pattern, for
all of these:

| Action            | Exact trigger                                                                                   | The line                                                                |
| ----------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| End another login | `endLogin` has finished without an error, **and** the new list from the server no longer has it | "The server says this login has ended."                                 |
| Set a passphrase  | `setPassphrase` has finished, so everything stored is encrypted again                           | "What this browser stores is now encrypted. Your private keys are not." |
| Make a backup     | `makeBackup` has returned the encrypted file (`ui/Backup.tsx:33`)                               | "The file is ready. It is not saved yet."                               |
| Restore a backup  | `restoreBackup` has returned the number of chats (`ui/Backup.tsx:218`). The text exists already | "Restored 1 chat with 1 message."                                       |

**Rules**

- While the work is running, only the word on the button changes. It takes as long as it takes: I measured about
  0.03 s for a backup without a passphrase, 0.16 s with one, and 0.22 s for a new passphrase, on an almost empty
  account. **No progress bar:** the app does not know how far it is, and a bar would be invented.
- An error is there in the first frame, without motion.
- The app cannot see whether the download was saved. So no line may ever say "Backup complete".
- The recovery code appears in one frame, and disappears in one frame. A secret does not fade, move or stay
  half visible.
- Screen readers get the text from `role="status"`, at the same moment.

### 3. A new row in the timeline

**Purpose.** To show which row is new. Today, an everyday event that arrives while you watch has no mark at all:
the word "New" is only for warnings (`client/key-store.ts:274`).

**Exact trigger.** The list was already on the screen, and the store returned an event with a `seq` that was not
there before. The severity is "Normal" (`info`).

**Not a trigger:** the first load, a filter, a day in the chart, "Show older events", or changing the tab.

- **Warnings and serious events do not fade.** They are complete in the first frame, with the word "New".
- **No height animation.** The other rows take their place at once. Correction D is what makes this calm.
- **One row for each event.** If several arrive together, they fade together, without a delay between them.
- **A row is not a counter.** Repeats of a warning nobody has seen are not written down again
  (`client/key-store.ts:265`). So no row should flash "again".

## What already works: security notices

Built with the first report, and right as it is.

| Moment  | Exact trigger                                                                                                 | Motion                                     |
| ------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Entry   | A warning or serious event has been **saved**, and only then is it reported (`client/chat-client.ts:374-379`) | From the right edge, 400 ms `ease`         |
| Leaving | The user dismisses it, or opens the Security page                                                             | Back to the same edge, 200 ms `--ease-out` |
| Staying | No timer removes it (`ui/Notices.tsx:55`), but see F                                                          | None                                       |

With reduced motion, they only fade. This has a browser test.

## Every real event, and what may move

| Event                                                                                                   | When it is written down                                                                   | Motion                    |
| ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------- |
| New encrypted session                                                                                   | After the session is saved                                                                | Row fades                 |
| Key for new chats replaced                                                                              | After the new key is saved here. The upload comes later (`client/chat-client.ts:325-333`) | Row fades                 |
| Chat without a one-time key                                                                             | With the new session                                                                      | Row fades                 |
| Verified, mark removed, new keys accepted                                                               | After the store was asked to save it (see B)                                              | Row fades                 |
| Passphrase set, changed or removed. Backup made or restored. Login ended                                | After the action finished                                                                 | Row fades, and number 2   |
| Changed keys, a different safety number, another login, your keys replaced                              | After it was noticed                                                                      | **None.** Notice as built |
| Old key offered, missing messages, repeated message, damaged message, wrong passphrase, unknown account | After it was noticed                                                                      | **None.** Notice as built |

**Key lifecycle.** I suggest no animated picture of keys here. The panel "Your keys" states facts, such as the
age of a key. If you want to show more, use one still line: "Made on 20 December. The next one is due on
27 December." The Security Lab already shows how keys are made, used and deleted, with short fingerprints of
sample keys.

## Real or illustrative

- The Security page shows only real events of this account, and says that nothing from the Lab appears there
  (`ui/Security.tsx:110-114`). **Keep this sentence.**
- The Lab is a page of its own, with sample users. There, the label of a message travels
  between them in 450 ms (`lab/lab.css:420`). This explains something, so it belongs in the Lab and only there.
- **Never share the entry of a security notice with the Lab.** If a simulated attack looked like a real warning,
  people would learn to ignore the real one.
- The Security page must not play demonstrations, "scans" or sample activity. If nothing happened, it says so.

## Rejected

| Idea                                                      | Fails at | Why                                                                                                 |
| --------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------- |
| A lock that closes when a session starts                  | Purpose  | It would look like proof. The session exists, but nobody has compared the keys yet.                 |
| "Secure connection established" in the chat               | Function | Sessions start again from time to time. That is normal, and people would see it without a reason.   |
| Shaking or pulsing warnings and badges                    | Purpose  | Words, colour and an icon already say it. Movement would still be there when someone tries to read. |
| Bars that grow, numbers that count up                     | Function | For a moment they show wrong values.                                                                |
| The bar "Your contacts’ keys" shifting its shares         | Function | Its parts would be wrong during the motion. The list below it is what people use.                   |
| A row that collapses when a login has ended               | Function | The other "End" button would slide under the mouse.                                                 |
| Safety numbers or recovery codes appearing digit by digit | Function | People compare and copy them. They have to be complete.                                             |

## Reduced motion and accessibility

- Every state has a **word**, and warnings in the lists also have their own icon. Without any motion, nothing is lost.
- On phones, the button for the safety number shows only its icon (`styles/conversation.css:233-248`). With
  changed keys it is a shield with an exclamation mark, and the red warning stands below the chat. That is enough.
- With reduced motion, `--normal` is 0 ms (`styles/tokens.css:82-87`). If the fades use this token, the new state
  is simply there. That is fine, because the words carry the meaning.
- Opened with the keyboard, everything is there at once, as in the rest of the app.
- Measured colour contrast is only right after a fade. A warning that does not fade is readable immediately.

## How to build it

- **Tool:** `element.animate()` in `ui/motion.ts`, like the reactions (`useNewReactions`). It has to compare the
  state before and after. A CSS entrance would also play on the first load and claim news that is not new.
- **No new library**, and no new values: `--normal` is 180 ms.
- **Tests worth having:** no fade on the first load, no fade for a warning, no fade when the action fails, and
  correction A without a reload.

## Measured and not measured

I used the finished app in Chrome, in a separate copy with an empty database.

- **Seen in the browser:** correction A, all numbers in D and E, the tile that says "Made" before the download,
  and the wrong text when "End" fails. For the last two parts, the test played the server's answers.
- **Seen in a unit test:** correction B.
- **Read in the code only:** F, the texts about sessions and comparing, and when each event is written down.
- **Not tried:** the three suggested fades in their real place, and all corrections.
- **Not tested:** Firefox, Safari, real phones and screen readers.
- **My estimate:** how often people do something. The app collects no usage data.

This report is not a security review. I found A to C because motion needs an exact trigger, and there may be
more.

## Where to start

1. **Correction A**, now. It is small, and it can lead someone to accept an attacker's keys.
2. **Corrections B and C.** After them, every text says only what the app knows.
3. **Corrections D to F.** Fewer wrong clicks, and no lost focus.
4. **Suggestion 2**, the confirmation lines. They help more than the other two.
5. **Suggestions 1 and 3.** Optional. The Security Center is complete without them.
