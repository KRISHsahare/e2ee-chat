# AEGIS: strict review of all motion

- **Checked:** commit `ab7dda8` on the branch `feat/swipe-to-reply`: every transition, animation, press and hover style
  in the app and in the Security Lab. "Where" gives the lines of that commit. Paths start at `apps/web/src/`.
- **Method:** Emil Kowalski's rules, your 15 points, and the running app in Chrome, where I measured the doubtful cases.
- **State when it was written:** findings 1 to 7 are fixed. Findings 8 to 11 are optional, and nothing was changed for them.
- **State on 25 December 2026:** all findings are closed. See [below](#status-of-25-december-2026-part-3b).
- **The rules for new motion** are in [MOTION_SYSTEM.md](MOTION_SYSTEM.md).

## Status of 25 December 2026, part 3B

The text below this section is from the day of the review. This is what happened to the open points:

| #   | What was done                                                                                                                                                                                       | Test in `apps/web/e2e/`                    |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| 8   | `ui/motion.ts` reads the tokens. The build writes `180ms` as `.18s`, so the code looks at the unit                                                                                                  | `messaging`: time and curve of a reaction  |
| 9   | A notice closed with the keyboard is gone at once. The review feared that a rule with `:focus-visible` would switch the motion off for nearly everyone. So the code asks how the button was pressed | `messaging`: "notifications leave the way" |
| 10  | A chat on a phone is there at once. Pages and details still fade in, because they are opened rarely                                                                                                 | `workspace`: "phones: a chat is there"     |
| 11  | Byte buttons and step numbers get smaller while pressed                                                                                                                                             | `lab`: "small buttons answer a press"      |

The [audit of part 3A](AEGIS_MOTION_AUDIT.md) found nine more points in newer code, and all are fixed. Part 3B also added
to the Security Lab:

- **Several messages in one step.** In "Device compromise", Bob's answers can now be seen.
- **Forward secrecy.** The key is deleted in the first step, and the thief comes in the second.
- **Playback.** "Watched" comes after the last step, not at its start, and "Play" also leaves time for the text on the cards.

**Still not done:** nobody has tried the motion on a real phone, in Safari or with a screen reader.

## Verdict

**The code as I found it did not pass.** One problem was serious: a second security warning silently replaced the
first one. Three more broke the app's own rules, and three were smaller.

With the fixes, I approve the motion for Chrome. What I could not judge is [at the end](#not-checked).

| #   | Severity     | Problem                                                | Your point | State                                   |
| --- | ------------ | ------------------------------------------------------ | ---------- | --------------------------------------- |
| 1   | **Critical** | A second security warning hides the first              | 15         | Fixed                                   |
| 2   | Medium       | A photo grows although it was opened with the keyboard | 1, 12      | Fixed                                   |
| 3   | Medium       | Busy buttons answer a press, but nothing happens       | 12         | Fixed                                   |
| 4   | Medium       | The swipe arrow grows from nothing, and vanishes       | 5, 6, 12   | Fixed                                   |
| 5   | Medium       | The bar with an error fades in                         | 12, 15     | Fixed                                   |
| 6   | Low          | The message menu is as slow as a rare dialog           | 3, 4       | Fixed                                   |
| 7   | Low          | The list of chats fades with every movement            | 1, 14      | Fixed                                   |
| 8   | Optional     | Curve and times are written twice                      | 12         | Fixed, 25 December                      |
| 9   | Optional     | Notices leave with motion after a key press            | 1          | Fixed, 25 December                      |
| 10  | Optional     | Pages on phones fade in each time                      | 1, 14      | Chats fixed, 25 December. Pages keep it |
| 11  | Optional     | Small controls in the Lab only turn paler              | 12         | Fixed, 25 December                      |

## Critical

### 1. A second security warning hides the first

**Where:** `ui/Notices.tsx:50-54` and `:137`.

**Problem.** All security warnings share one place. When a second one came, its text replaced the first in one frame.
Nothing showed that there had been two. Three newer notices about chats could also push a warning out completely. So
the screen showed "one problem" or "no problem" when there were more. Notifications of the operating system had the
same problem. The list on the Security page was always complete.

**The worst case is a real attack.** Someone logs in with stolen keys and replaces the keys on the server. In my test,
"There is another login to your account" disappeared behind "The server has other keys for your account".

**Correction.** Words, not motion:

- The notice now says "2 security warnings. Open the Security page to see all of them."
- Other notices never push a warning out. The oldest notice about a chat goes instead.
- System notifications about security no longer replace each other.

**Checked** with a unit test, and with a browser test of that attack, which fails with the old code. The system
notifications have no test. The same warning about the same contact still appears only once until it was seen, so that
an attacker cannot fill the screen.

## Medium

### 2. A photo grows although it was opened with the keyboard

**Where:** `ui/motion.ts:139`, `ui/Attachment.tsx:152-153`.

**Problem.** The rule of the app is: opened with the keyboard, a dialog is there at once. The viewer followed it, but the
photo inside still grew for 300 ms.

**Correction.** No growth if `:focus-visible` matches before the viewer is shown. Checked with a test that failed before.

### 3. Busy buttons answer a press, but nothing happens

**Where:** `styles/controls.css:74`, `styles/base.css:75`.

**Problem.** While the app works, buttons such as "Encrypt my data" keep the focus, so they have `aria-disabled` and not
`disabled`. The press style only looked for `disabled`. The button became smaller (`scale(0.97)`) and paler, which means
"understood", but the press was ignored.

**Correction.** The press styles now leave out `[aria-disabled='true']` too. Checked with a test that failed before.

### 4. The swipe arrow grows from nothing, and vanishes

**Where:** `styles/message.css:39-40`, `ui/swipe.ts:43` and `:90`.

**Problem.** Three things at once:

- It grew from `scale(0)`. Nothing real appears from nothing.
- Its state was a CSS variable on the message. Such a variable is inherited, so each movement of the finger made the
  browser check the styles of everything inside the message.
- When letting go, the message slid back in 180 ms, but the arrow was gone at once.

**Correction.** The arrow only fades: `opacity` follows the finger, written directly on the arrow. When letting go, it
fades out in `--normal` (180 ms) with `--ease-out`, together with the message. With reduced motion, it goes at once,
like the message. The swipe test now also checks how visible the arrow is. I did not measure whether this is faster.

### 5. The bar with an error fades in

**Where:** `styles/layout.css:96`.

**Problem.** The bar says, for example, that something could not be saved. The rule is that warnings and errors are
complete in the first frame. This one took 180 ms, and used the same soft entry as harmless parts.

**Correction.** The animation is deleted.

## Low

### 6. The message menu is as slow as a rare dialog

**Where:** `styles/controls.css:252`.

**Problem.** People open this menu many times a day. The chat report allowed at most 180 ms. The common value for all
dialogs made it 200 ms.

**Correction.** 120 ms (`--fast`), also for the dark background. It still closes at once.

### 7. The list of chats fades with every movement

**Where:** `styles/sidebar.css:67`.

**Problem.** Each row faded its background in 120 ms. The mouse crosses this list all day, and left a trail of fading
rows. The same fade also ran when changing the chat, which must not move at all. No other row or button does this. In the
navigation report, I had accepted it as the upper limit. I was too generous.

**Correction.** The transition is deleted. The colour is there at once.

## Optional polish

8. **Curve and times are written twice** (`ui/motion.ts:3-5`, `:91`, `:107`, `:129`, `:158`). The values are the same as
   in `styles/tokens.css` today, but someone could change only one. **Correction:** read the tokens with
   `getComputedStyle`, as `lab/animate-step.ts:49` does. I left it, because nobody sees a difference.
9. **Notices leave with motion after a key press** (`ui/motion.ts:32-37`). Strictly, it should be instant. But the message
   box has the focus most of the time, and browsers treat that like the keyboard. The obvious rule would switch the
   motion off for nearly everyone. The focus already moves on at once.
10. **Pages on phones fade in for 180 ms** each time (`styles/layout.css:156-160`). This is often, so it is close to the
    limit. I keep it, because one page replaces the whole screen. **Correction, if it feels slow on a real phone:** delete
    the rule.
11. **The step marks and the byte buttons in the Lab** (`lab/lab.css:541`, `:151`) turn paler, but do not get smaller like
    other small buttons. **Correction:** add them to the list in `styles/controls.css:61-67`. People see them rarely.

## Your 15 points

| Point                          | Result                                                                                                                                                                                  |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Unnecessary animations      | Findings 2 and 7. Tabs, filters, search, sending and locking do not move                                                                                                                |
| 2. Incorrect easing            | None. No `ease-in`. `linear` only for the progress of a voice message. Notices use `ease` on purpose                                                                                    |
| 3. Sluggish transitions        | Finding 6                                                                                                                                                                               |
| 4. Excessive durations         | Finding 6. In the app, only notices (400 ms) and a photo (300 ms) take longer than 200 ms. In the Lab, the longest of 53 steps took 2.5 s, the middle one 1.2 s                         |
| 5. Incorrect transform origins | Finding 4 (`scale(0)`). Dialogs grow from their centre, which is right. The photo starts exactly at its preview                                                                         |
| 6. Expensive properties        | Finding 4 (inherited variable). Otherwise `transform`, `scale`, `translate`, `opacity` and one `clip-path`. Colours fade for slow sending, and borders in the Lab. No `transition: all` |
| 7. Unnecessary springs         | None exist                                                                                                                                                                              |
| 8. Cannot be interrupted       | None. States are CSS transitions. A photo can be closed while it grows, a message can be caught while it slides back, and a second press in the Lab never waits                         |
| 9. Excessive stagger           | None in the app. In the Lab, rows follow each other after 120 ms. That is slower than usual (30 to 80 ms), but at most 3 rows do, and the order is the explanation                      |
| 10. Reduced motion             | Complete. Movement goes, and fades stay                                                                                                                                                 |
| 11. Hover                      | Complete for motion and colours. One exception on purpose: the numbers of a day in the event chart also open with a tap, because there is no other way to see them there                |
| 12. Inconsistent motion        | Findings 2, 3, 4 and 5                                                                                                                                                                  |
| 13. Layout shifts              | None from motion. Tests watch the buttons of the Lab and of the Security page                                                                                                           |
| 14. Distracting repetition     | Finding 7. Nothing pulses or loops                                                                                                                                                      |
| 15. Misleading security states | Findings 1 and 5. "Verified" fades only after it was saved. Warnings about changed keys do not move                                                                                     |

## Suspected, but fine

- **Dialogs with a text field.** The browser marks the field as if the keyboard was used, so the fade could be missing
  with a mouse. In Chrome it is not: the fade starts before the field gets the focus.
- **Buttons becoming smaller for 120 ms, tens of times a day.** It is short, subtle and an answer to a press. Keep it.
- **The bars of a voice message.** Up to a few dozen small fades, but only while a message plays.

## Noticed, but not about motion

If "show names" is switched off, notifications of the operating system about security still contain the name of the
contact. A comment in `ui/texts.ts:70` says that this name only appears inside the app. I read this in the code and did
not try it. It is not changed here.

## Not checked

- Real phones, real touches in Safari, and screen readers.
- The feel. Speed and order can be measured, but whether something feels right has to be tried: in slow motion, on a real
  phone, and again the next day.
