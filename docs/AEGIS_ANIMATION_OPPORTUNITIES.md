# AEGIS: animation opportunities

This report looks for the few places where motion would make AEGIS better, and names the places
where it would make it worse. It changes no code.

- **Checked:** commit `e82e9db`, on the branch `feat/swipe-to-reply`. Line numbers refer to it.
- **Method:** Emil Kowalski's rules for motion. Each idea had to pass four questions, in this order:
  how often people see it, why it moves, whether it stays fast, and whether motion helps there.
- **Built since then:** number 1 and the correction for arriving messages, in `ui/motion.ts`, number 3 (dialogs) in `styles/controls.css`, and number 4 (details) in `styles/layout.css`, but only from 76rem. Later also number 2 (press feedback), number 5 (copy buttons) and all four corrections. Number 6 was replaced by a plain fade. [MOTION_SYSTEM.md](MOTION_SYSTEM.md) has the current state. Their descriptions below show the state before.
- **Paths** start at `apps/web/src/`, unless they say something else.

## Result

AEGIS is already close to right. It has little motion, and what it has is short. **Six additions are
enough**, and four corrections to motion that exists. No library is needed: CSS does most of it, and
the browser's own animation function (WAAPI) does the rest.

The strongest single change is the way notices leave the screen (number 1).

## Priorities

### High impact

| #   | Where                                        | Today                                                            | Purpose                                          | How often    | Suggested motion                                                                                                      |
| --- | -------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------ | ------------ | --------------------------------------------------------------------------------------------------------------------- |
| 1   | Notices, `ui/Notices.tsx:69-97`              | They fade in, but vanish in one frame, and the others jump 71 px | Preventing a jarring change, spatial consistency | Occasional   | In from the right edge, 400 ms `ease`. Out through the same edge, 200 ms `--ease-out`, while the others close the gap |
| 2   | Icon and small buttons, `styles/base.css:74` | They dim at once, and do not move like `.button` does            | Feedback                                         | Tens per day | `scale(0.95)` or `scale(0.97)` while pressed, `--fast` with `--ease-out`                                              |
| 3   | Dialogs, `styles/controls.css:220-223`       | They fade in and vanish in one frame                             | Preventing a jarring change                      | Occasional   | In: opacity and scale from 0.97, 200 ms. Out: the same way back, 150 ms                                               |

### Medium impact

| #   | Where                                           | Today                                                              | Purpose             | How often  | Suggested motion                                                       |
| --- | ----------------------------------------------- | ------------------------------------------------------------------ | ------------------- | ---------- | ---------------------------------------------------------------------- |
| 4   | Details on wide screens, `styles/layout.css:75` | A 304 px column appears in one frame, and the conversation shrinks | Spatial consistency | Occasional | In: opacity and 1rem from the right, 200 ms `--ease-out`. Out: nothing |
| 5   | Copy buttons, `ui/CopyButton.tsx:33`            | The icon changes in one frame                                      | State indication    | Occasional | Crossfade of both icons, `--normal` with `ease`                        |

### Optional delightful detail

| #   | Where                                                 | Today                               | Purpose                   | How often              | Suggested motion                                                    |
| --- | ----------------------------------------------------- | ----------------------------------- | ------------------------- | ---------------------- | ------------------------------------------------------------------- |
| 6   | Safety number verified, `ui/Conversation.tsx:175-186` | The shield turns green in one frame | State indication, delight | Rare, once per contact | The check mark in the shield draws itself once, 300 ms `--ease-out` |

### Animations that should deliberately be avoided

The five closest candidates and the question that stopped them:

| Candidate                                                                             | Stopped by | Reason                                                                                                                                               |
| ------------------------------------------------------------------------------------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Moving from chat to chat, `ui/ChatScreen.tsx:182`                                     | Frequency  | This is the main navigation, often with the keyboard. A slide would delay every switch.                                                              |
| Locking the app, `App.tsx:50`                                                         | Function   | Messages must be gone at once. A closing animation would keep private text on the screen.                                                            |
| The warning about changed keys, `ui/KeyChangeWarning.tsx:21`                          | Function   | A security warning has to be complete in the first frame. Motion would make it look like decoration.                                                 |
| Counting numbers and growing bars, `ui/Security.tsx:290`, `ui/SecurityEvents.tsx:234` | Function   | People read this data. Moving numbers show wrong values for a moment, and make the screen look like a show.                                          |
| Text that scrambles or a lock that closes while encrypting                            | Purpose    | It would be invented. The app would show a "security process" that does not exist. That breaks the project's rule against simulated security claims. |

More places that should stay still:

| Place                                                                                | Reason                                                                                           |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| Sending, the message box, search results, `ui/Composer.tsx:96`, `ui/Sidebar.tsx:187` | Done with the keyboard, many times a day.                                                        |
| "is writing" and "Online", `ui/Conversation.tsx:161-165`                             | Text is enough. Moving dots or a pulse pull the eye away from the messages.                      |
| The red recording mark, `styles/media.css:224`                                       | The time and the sound bars already show that it records.                                        |
| Unread numbers, `ui/Sidebar.tsx:282`                                                 | They change often, in the corner of the eye.                                                     |
| Message tools on hover, `styles/message.css:96-105`                                  | They must be there when the mouse arrives.                                                       |
| The tooltip in the event chart, `styles/security.css:266-288`                        | People move along the bars. The next tooltip has to be instant.                                  |
| Tabs, filters and new list rows on the security pages, `ui/Security.tsx:82`          | Used in quick succession. A row that arrives late could hide an alert.                           |
| QR code and digits of the safety number, `ui/SafetyNumber.tsx:30-35`                 | People compare or scan them. They may never move.                                                |
| A wrong passphrase that shakes the field, `ui/LockScreen.tsx:62-64`                  | The text says what is wrong, and is read aloud. Shaking adds nothing and can cause dizziness.    |
| "Show earlier messages" and jumps to a message, `ui/Conversation.tsx:228`, `:390`    | A smooth scroll over hundreds of messages is slow. The focus ring already marks the target.      |
| `<details>` for archived chats, `ui/Sidebar.tsx:159`                                 | Opening needs an animated height, which moves the whole list. The arrow already shows the state. |
| Sign-up form with a staggered entrance, `ui/SignUpScreen.tsx`                        | It is a form. People want to type, not wait. Key creation is honest as text.                     |
| Light and dark theme, `ui/Settings.tsx:87-90`                                        | A fade over the whole page repaints everything and shows unreadable colours in between.          |
| Holding a button to delete                                                           | Every deletion already has a dialog that explains it. Two safety steps would be one too many.    |
| Shimmer in the grey loading boxes, `styles/controls.css:274`                         | They only appear after 300 ms, because the data is stored locally.                               |

## Shared values

The app has two durations and no easing curve of its own (`styles/tokens.css:65-66`):

| Token        | Value                                             | State                                |
| ------------ | ------------------------------------------------- | ------------------------------------ |
| `--fast`     | 120 ms                                            | Exists. Right for press feedback.    |
| `--normal`   | 180 ms                                            | Exists. Right for small fades.       |
| `--ease-out` | `cubic-bezier(0.23, 1, 0.32, 1)`, Emil's standard | **To add.** The only new token here. |

The built-in `ease-out` that the app uses now is weaker, so motion starts less clearly. Durations
that are not tokens come from Emil's table: dialogs and side panels 200 to 500 ms, notices 400 ms
with `ease`, and an exit is always faster than its entrance.

## The six suggestions in detail

### 1. Notices leave the way they came

| Field                    | Answer                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Component**            | `Notices`, `ui/Notices.tsx:69-97`. Styles: `styles/layout.css:113-131`                                                                                                                                                                                                                                                                                            |
| **Now**                  | Each notice fades in for 180 ms. It disappears without any transition: after 8 seconds (`:48-51`), when dismissed (`:64-66`) or when its chat opens (`:71`). The others jump up 71 px in the same frame, so the next "Dismiss" button lands under the mouse. A second message from the same person moves the notice to the end (`:46`) and starts the fade again. |
| **Proposed**             | _Slide in_ and _fade in_ from the right edge, _exit_ through the same edge, and a _layout animation_ for the ones that stay.                                                                                                                                                                                                                                      |
| **Purpose**              | Preventing a jarring change, and spatial consistency: the notice belongs to the right edge.                                                                                                                                                                                                                                                                       |
| **Frequency**            | Occasional. At most three at once.                                                                                                                                                                                                                                                                                                                                |
| **Enter**                | From `opacity: 0; transform: translateX(calc(100% + var(--space-4)))` to its place, with `@starting-style`. Replaces the keyframes in `layout.css:130`.                                                                                                                                                                                                           |
| **Exit**                 | The same path back. At the start, the notice gets `position: absolute` and `pointer-events: none`. The others then slide into the gap **at the same time**, not afterwards.                                                                                                                                                                                       |
| **Duration and easing**  | Enter 400 ms `ease` (Emil's value for notices). Exit and closing the gap 200 ms `--ease-out`.                                                                                                                                                                                                                                                                     |
| **Properties**           | `transform` and `opacity`                                                                                                                                                                                                                                                                                                                                         |
| **Tool**                 | CSS transition for the entrance. **WAAPI** for the exit and the gap, because React removes the element and CSS cannot animate that. Motion would work, but a library for one list is too much.                                                                                                                                                                    |
| **Accessibility**        | With reduced motion: only the fade, nothing slides. A notice that is leaving must not take clicks or focus. If the focus was on its "Dismiss" button, it has to go to a sensible place. Screen readers hear the news from `ChatScreen`, so nothing changes for them.                                                                                              |
| **Expected improvement** | People see that a notice left and which one. The next one no longer jumps under the mouse, so wrong clicks become less likely.                                                                                                                                                                                                                                    |

Security notices stay until someone handles them (`:47`). That must not change. When a notice only
gets new text, it should keep its place and not play its entrance again.

### 2. Every button answers a press in the same way

| Field                    | Answer                                                                                                                                                                                                                                                                                  |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Component**            | Shared rule `styles/base.css:74-77`. For `.icon-button` (`styles/controls.css:95`), `.safety-button` (`styles/conversation.css:48`), `.emojis button` (`styles/message.css:332`), `.reactions button` (`styles/message.css:287`), `.play` and `.speed` (`styles/media.css:100`, `:176`) |
| **Now**                  | Two different answers. `.button` shrinks to 0.98 over 120 ms (`controls.css:51-64`). All the others only change to 60% opacity, in one frame, and back in one frame.                                                                                                                    |
| **Proposed**             | _Press feedback_: a small scale down for the others too.                                                                                                                                                                                                                                |
| **Purpose**              | Feedback. On phones it matters most, because the grey flash of the browser is switched off.                                                                                                                                                                                             |
| **Frequency**            | Tens of times per day, so it has to stay almost invisible.                                                                                                                                                                                                                              |
| **Enter**                | While pressed: `scale(0.95)` for square buttons with only an icon, `scale(0.97)` for buttons with text.                                                                                                                                                                                 |
| **Exit**                 | Back to 1 with the same transition. It turns round smoothly after a very quick tap.                                                                                                                                                                                                     |
| **Duration and easing**  | `--fast` (120 ms) with `--ease-out`. Emil's range is 100 to 160 ms.                                                                                                                                                                                                                     |
| **Properties**           | `transform` and `opacity`                                                                                                                                                                                                                                                               |
| **Tool**                 | CSS transition                                                                                                                                                                                                                                                                          |
| **Accessibility**        | With reduced motion: keep the opacity, drop the scale. The size that can be pressed stays 44 px. No hover rule is involved.                                                                                                                                                             |
| **Expected improvement** | The whole app reacts as one thing, and a press feels heard before the result arrives.                                                                                                                                                                                                   |

Not for wide rows: chats in the list, `.pinned`, `.action`, `.quote`, `.document` and `.tabs a`.
At 300 px, a scale of 0.97 moves the edges by 4 to 5 px, and that looks like a jump. They keep the
opacity.

### 3. Dialogs open softly and close quickly

| Field                    | Answer                                                                                                                                                                                                                                                  |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Component**            | All `<dialog>` elements through `styles/controls.css:209-227`: `ui/ConfirmDialog.tsx:25`, `ui/SafetyNumber.tsx:20`, `ui/DeleteAccount.tsx:29`, `ui/GroupDetails.tsx:172` and `:246`, `ui/Timer.tsx:126`, `ui/SendFiles.tsx:70`, `ui/Attachment.tsx:154` |
| **Now**                  | Dialog and background fade in with keyframes for 180 ms. On closing, both are gone in one frame, and the page flashes from dark to light.                                                                                                               |
| **Proposed**             | _Scale in_ with a fade, and a short _exit_.                                                                                                                                                                                                             |
| **Purpose**              | Preventing a jarring change                                                                                                                                                                                                                             |
| **Frequency**            | Occasional                                                                                                                                                                                                                                              |
| **Enter**                | From `opacity: 0; scale: 0.97` with `@starting-style`. The background only fades. The origin stays in the centre: a dialog does not belong to one button.                                                                                               |
| **Exit**                 | Back to `opacity: 0; scale: 0.97`. Needs `allow-discrete` for `display` and `overlay`.                                                                                                                                                                  |
| **Duration and easing**  | Enter 200 ms, exit 150 ms, both `--ease-out`                                                                                                                                                                                                            |
| **Properties**           | `scale` and `opacity`                                                                                                                                                                                                                                   |
| **Tool**                 | CSS transition instead of keyframes. A dialog that is reopened while it closes then continues from where it is.                                                                                                                                         |
| **Accessibility**        | With reduced motion: only the fade. `dialog:not([open])` and its background need `pointer-events: none`, so that the page works at once. Focus and Escape stay native and do not wait for the motion.                                                   |
| **Expected improvement** | No flash after "Cancel" or "Close". Serious questions, such as deleting an account, feel calm.                                                                                                                                                          |

Three limits:

- **The exit only works in Chrome and Edge.** Firefox and Safari do not support `overlay`, so the
  closing dialog would lose its place above the page. Put the exit inside `@supports (overlay: auto)`.
  Elsewhere, dialogs close at once, as they do today.
- **Some dialogs will still close at once.** React removes the message actions, the timer, the file
  dialog and the photo viewer as soon as they close (for example `ui/Conversation.tsx:328`). I would
  leave that. Extra code to delay it is not worth it.
- **The message actions** (`ui/MessageActions.tsx:64`) open many times a day. Leave out the scale
  there and keep the fade it has.

### 4. The details slide out from their side

| Field                    | Answer                                                                                                                                                                                                |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Component**            | `Details` and `GroupDetails`, `ui/Details.tsx:41`, `ui/GroupDetails.tsx:34`. Styles: `styles/layout.css:75-89`                                                                                        |
| **Now**                  | Phones have a fade (`layout.css:105-109`). From 48rem upwards there is nothing: at 1440 px, a 304 px column appears in one frame, and the conversation shrinks from 1120 to 816 px in the same frame. |
| **Proposed**             | A short _slide in_ with a fade, only for the panel itself.                                                                                                                                            |
| **Purpose**              | Spatial consistency: the panel belongs to the right side, below the button that opens it.                                                                                                             |
| **Frequency**            | Occasional                                                                                                                                                                                            |
| **Enter**                | From `opacity: 0; transform: translateX(var(--space-4))` with `@starting-style`                                                                                                                       |
| **Exit**                 | None. The person wants the conversation back, and it should have its full width at once.                                                                                                              |
| **Duration and easing**  | 200 ms `--ease-out`                                                                                                                                                                                   |
| **Properties**           | `transform` and `opacity`. **Not** `grid-template-columns`: that would lay out every message again in each frame.                                                                                     |
| **Tool**                 | CSS transition, inside `@media (width >= 48rem)`                                                                                                                                                      |
| **Accessibility**        | With reduced motion: only the fade. The focus moves to the heading at once, as now (`Details.tsx:37`).                                                                                                |
| **Expected improvement** | It is clear where the panel came from, although the messages next to it move.                                                                                                                         |

This needs `overflow-x: clip` on `.chat`. Without it, the page was up to 16 px too wide during the
slide, and a scrollbar can flash.

### 5. "Copy" turns into "copied"

| Field                    | Answer                                                                                                                                                     |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Component**            | `CopyButton`, `ui/CopyButton.tsx:32-36`. Used for the username (`ui/Settings.tsx:53`, `ui/ChatScreen.tsx:179`) and the recovery code (`ui/Backup.tsx:183`) |
| **Now**                  | The copy icon becomes a check mark in one frame, and "Copied" appears next to it. Both go away in one frame after 2.5 seconds.                             |
| **Proposed**             | A _crossfade_ of the two icons in the same place.                                                                                                          |
| **Purpose**              | State indication. For the recovery code it matters, because the code is shown only once.                                                                   |
| **Frequency**            | Occasional to rare                                                                                                                                         |
| **Enter**                | Check mark from `opacity: 0; transform: scale(0.95)` to full                                                                                               |
| **Exit**                 | The copy icon does the opposite at the same time. After 2.5 seconds, the same in reverse.                                                                  |
| **Duration and easing**  | `--normal` (180 ms) with `ease`, Emil's choice for a small change in place                                                                                 |
| **Properties**           | `opacity` and `transform`                                                                                                                                  |
| **Tool**                 | CSS transition. Both icons have to be in the page, in one grid cell.                                                                                       |
| **Accessibility**        | With reduced motion: only the crossfade. The text in `aria-live` stays the real message and appears at once. If copying fails, nothing moves.              |
| **Expected improvement** | The eye connects the press with the result, without reading.                                                                                               |

### 6. The moment a contact is verified

| Field                    | Answer                                                                                                                                                                                                                                   |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Component**            | The safety button, `ui/Conversation.tsx:174-187`. Styles: `styles/conversation.css:48-72`. Started by "Mark as verified", `ui/SafetyNumber.tsx:43-52`                                                                                    |
| **Now**                  | The dialog closes, and the button changes from "Check safety number" (186 px) to a green "Verified" (101 px) in one frame. It is the most important thing a person can do for their security here, and it is easy to miss.               |
| **Proposed**             | _Line drawing_: the check mark inside the shield draws itself once.                                                                                                                                                                      |
| **Purpose**              | State indication, and the one moment of delight in this report.                                                                                                                                                                          |
| **Frequency**            | Rare: once for each contact                                                                                                                                                                                                              |
| **Enter**                | `stroke-dashoffset` from 1 to 0 on the check mark, with `pathLength="1"`. It starts 150 ms later, when the dialog is gone.                                                                                                               |
| **Exit**                 | None. "Undo verification" and changed keys take effect at once.                                                                                                                                                                          |
| **Duration and easing**  | 300 ms `--ease-out`                                                                                                                                                                                                                      |
| **Properties**           | `stroke-dashoffset`. It repaints a 24 px icon, once. That is acceptable, but not a pattern for bigger things.                                                                                                                            |
| **Tool**                 | **WAAPI**, because it must play only when the state changes from unverified to verified. A CSS entrance would play each time the chat opens. The shield and the check mark are one path now (`ui/Icon.tsx:41`) and would have to be two. |
| **Accessibility**        | With reduced motion: no drawing. The words "Verified" and the green colour appear at once in every case, because colour or motion alone is never enough.                                                                                 |
| **Expected improvement** | A small, honest reward for careful behaviour. No confetti, no sound.                                                                                                                                                                     |

It may only start after the app has saved the result. The button already changes at exactly that
moment. The animation must never suggest a check that did not happen.

## Corrections to motion that exists

These are not new animations. The first one is worth more than numbers 4 to 6.

1. **The newest message animates too often** (`styles/message.css:10-12`). The rule means "a message
   has arrived", but it also plays when a chat opens, and for each message you send. When you delete
   the newest message, the **old message before it** plays the arrival. On phones, opening a chat
   plays it together with the fade of the whole page, so there are two entrances at once. It should
   play only for a message from someone else that arrives while the chat is open. If that needs too
   much code, deleting the rule is better than keeping it.
2. **Reduced motion removes too much** (`styles/tokens.css:80-85`). Both durations become 0 ms, so the
   harmless fades disappear too. Better: keep the fades and remove only the movement. `.button:active`
   still shrinks then, but in a jump (`styles/controls.css:62-64`).
3. **In the lab, the packet moves in the wrong direction on phones** (`lab/lab.css:435-448`). Below
   44rem, the three people stand below each other (`:590-604`), but the packet still travels sideways.
   There, a plain fade is more honest. On wide screens this animation is good: it explains who sends
   to whom.
4. **One curve for everything.** The seven rules with the built-in `ease-out` should use the new
   token: `styles/controls.css:222`, `styles/layout.css:68`, `:108`, `:130`, `styles/message.css:11`,
   `:27` and `lab/lab.css:420`.

**Keep as it is:** the swipe to reply (it follows the finger, resists at the end and can be caught),
the delayed "Loading" text, the connection message on phones, the error message at the top and the fade
between pages on phones.

## Every section at a glance

| Section                    | Motion it needs                                                                   |
| -------------------------- | --------------------------------------------------------------------------------- |
| Sign-up and unlocking      | None beyond the press feedback (2)                                                |
| Main screen                | Notices (1), press feedback (2), copy button (5)                                  |
| Conversations              | Press feedback (2), dialogs (3), details (4), verified (6), and correction 1      |
| Contacts                   | None. Rows change section after "Accept", but the new heading says what happened. |
| Groups                     | Dialogs (3) and details (4)                                                       |
| Device management          | None                                                                              |
| Security Center            | None. Security notices use number 1.                                              |
| Encrypted vault and backup | Copy button for the recovery code (5)                                             |
| Privacy settings           | None. Switches show their state at once.                                          |
| Security Operations Center | None, on purpose                                                                  |
| Interactive Security Lab   | Only correction 3                                                                 |
| Notifications and profile  | None                                                                              |

## What was measured, and what was not

I measured the current behaviour frame by frame in Chrome, in a separate copy of the app with an empty
database. In the same copy I tried the suggested values:

| Tried                                          | Result                                                                                                                         |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 1. Notice in from the right                    | Works, and the page does not get wider                                                                                         |
| 1. Notice out while another one closes the gap | Works on the finished page, both at the same time. Now built, with a browser test.                                             |
| 2. Press feedback on an icon button            | Works                                                                                                                          |
| 3. Dialog in and out                           | Works. Closing and reopening in the middle continues without a jump. Clicks reach the page while it closes.                    |
| 4. Details at 1440 and 900 px                  | Works at both widths. The page got 16 px wider at both. `overflow-x: clip` fixed that at 1440 px, and was not tried at 900 px. |
| 6. Drawing the check mark                      | Works with the app's real security policy. Not tried in its real place.                                                        |

Not tried: number 5, the corrections, and everything with reduced motion. Firefox and Safari were not
tested. Their support comes from
[MDN's browser data](https://github.com/mdn/browser-compat-data/blob/main/css/properties/overlay.json).

**How it feels cannot be judged from code or numbers.** Before keeping any of this, slow it down in the
browser's Animations panel, try it on a real phone, and look again the next day. How often people do
something is my estimate, because the app collects no usage data.

## Verdict

AEGIS needs very little motion. People use it every day, and it has to look trustworthy, so calm and
fast are right. Number 1 and correction 1 are built. Next is number 2. If you stop there, most of the
improvement is done. Numbers 3 to 5 round it off, and number 6 is a gift.

To turn a row into a plan that can be built: `improve-animations plan <suggestion>`, for example
`improve-animations plan every button answers a press in the same way`.
