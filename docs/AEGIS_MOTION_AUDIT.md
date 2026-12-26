# AEGIS: motion system audit (part 3A)

- **Date:** 25 December 2026. **State of the code:** commit `9f8f041` plus the uncommitted work of part 2C.
- **Nothing was changed** by the audit. This page only describes and recommends.
- **Status, 25 December 2026, part 3B:** all nine findings are fixed. The text below still describes the app before that. Three things are different from the recommendation:
  - **Finding 4:** only the mouse gets the next name at once. With the Tab key, each name still waits 500 ms.
  - **Finding 7:** in the step marks, only the circle gets smaller. If the whole button did, the line between the marks would break.
  - **Finding 8:** the 300 ms of the photo stay in `ui/motion.ts`, because nothing else uses them.
- **Paths** start at `apps/web/src/`. **Rules for new motion** are in [MOTION_SYSTEM.md](MOTION_SYSTEM.md).
- **Older report:** the [strict review](AEGIS_ANIMATION_REVIEW.md) checked the app before part 2C. This audit looks again at everything, and most of all at what part 2C added.

## Result

The motion of AEGIS is sound. It has one set of curves and times, no library, no bounce, no loops, and it respects reduced motion. **Three places break its own rules, and part 2C brought in all three:**

| #   | Severity | Problem                                                               | What to do                                 |
| --- | -------- | --------------------------------------------------------------------- | ------------------------------------------ |
| 1   | High     | The command palette fades and grows, also after Ctrl K                | **Remove** the motion                      |
| 2   | High     | Going to the next picture with the mouse makes the chat flash through | **Remove** the motion between pictures     |
| 3   | Medium   | In the Lab, "That was the last step" stands there before the result   | Let it appear after the result             |
| 4   | Medium   | Every tooltip waits half a second, also right after another one       | Show the next one at once, without motion  |
| 5   | Low      | Opening a chat on a phone fades each time                             | **Remove** it for the chat, keep for pages |
| 6   | Low      | Two dialogs vanish, while the others leave in 150 ms                  | Let them leave in the same way             |
| 7   | Low      | Step marks and byte buttons in the Lab do not get smaller             | Same press as other small buttons          |
| 8   | Low      | Curve and times are written twice                                     | Read them from the tokens                  |
| 9   | Low      | Two documents do not match the app                                    | Correct them together with the code        |

**No new animation is recommended.** Every candidate failed the test for frequency, purpose or function. They are listed [below](#rejected-ideas).

## Method

- **Skills used:** Emil Kowalski's "improve animations" with its audit playbook, "find animation opportunities" and "animation vocabulary".
- **Skill not used:** "review animations" is installed, but only the user can start it. It was **not** run. The playbook of "improve animations" has the same rules for curves, times, origins and interruption.
- **Read:** every `transition`, `animation`, `@keyframes`, `@starting-style`, `:active` and `:hover` rule, and every `element.animate()`.
- **Measured** in Chrome on Windows, in a copy of the app with test accounts: which animations start, for how long, and what can be seen frame by frame. In the tables, **measured** marks what was seen there. The rest was read in the code.

## Tokens

| Token           | Value                             |     | Token      | Value  |
| --------------- | --------------------------------- | --- | ---------- | ------ |
| `--ease-out`    | `cubic-bezier(0.23, 1, 0.32, 1)`  |     | `--fast`   | 120 ms |
| `--ease-in-out` | `cubic-bezier(0.77, 0, 0.175, 1)` |     | `--leave`  | 150 ms |
|                 |                                   |     | `--normal` | 180 ms |
|                 |                                   |     | `--enter`  | 200 ms |
|                 |                                   |     | `--notice` | 400 ms |

They are the values that the skills recommend, so none has to change.

## The findings

### 1. The command palette moves

- **Where:** `styles/controls.css:301-337`. The rules for all dialogs also match `.palette`. The part itself is `ui/CommandPalette.tsx:68`.
- **Measured:** `opacity` and `scale` run for 200 ms when it is opened with the button, **and with Ctrl K after a click with the mouse**. With Ctrl K from the message box, nothing moves. So the same shortcut behaves in two ways.
- **Cause:** the rule "at once with the keyboard" asks for `:focus-visible`. At the moment the palette opens, nothing has the visible focus yet, and Ctrl K alone does not change that.
- **Why it matters:** a palette is opened many times a day, by people who are in a hurry. Emil Kowalski's rule is "no animation, ever". The [design system](AEGIS_DESIGN_SYSTEM.md) already says that it is never animated, which is not true today.
- **Recommended:** `transition: none` for `.palette` and its backdrop, open and closed. It already closes at once.

### 2. The next picture flashes and flies

- **Where:** `ui/Attachment.tsx:154-176` and `useGrowth` in `ui/motion.ts:138`.
- **Measured** after a click on "Next picture":
  - The old viewer is gone in one frame. The new one starts at `opacity: 0`. So the dark background goes from 1 to 0 at once, and is back at 0.93 after about 80 ms. **The chat flashes through.**
  - The new photo grows out of its preview, which lay 304 px further down behind the viewer. It seems to fly in from nowhere, for 300 ms.
  - The flash is the same with reduced motion.
  - With the arrow keys, nothing moves, which is right.
- **Why it matters:** a large area that jumps from dark to light and back is tiring, most of all in a dark room, and people look through several pictures in a row. The growth tells a wrong story: the photo came from the button, not from the chat.
- **Recommended:** between two pictures, nothing moves and the background stays. The growth remains for opening a photo from the chat.

### 3. The end of a simulation comes before its result

- **Where:** `lab/Player.tsx:236` and `lab/animate-step.ts:24`.
- **Measured** in "Replay": the box "That was the last step." with its two buttons is there after 39 ms. The result starts to appear after 1056 ms.
- **Why it matters:** the order of the Lab is "cause, way, effect". The box says that it is over while the message is still on its way.
- **Recommended:** the box is the last part of the same sequence: `opacity` from 0 to 1, 180 ms, `--ease-out`, 120 ms after the result starts to appear. It keeps its place from the start, so nothing jumps, and it can be pressed at any time. With reduced motion or the keyboard it is there at once, like the step.

### 4. Every tooltip waits again

- **Where:** `ui/Tooltip.tsx:5` and `:36-42`.
- **Measured:** the first name appears after 511 ms, and the one beside it after another 558 ms.
- **Why it matters:** the first wait avoids tooltips by accident. After that, the person is reading names, and each wait feels slow. Since part 2C, the top of the sidebar has four icons without text.
- **Recommended:** if a tooltip was visible in the last 300 ms, show the next one at once. No motion.

### 5. A chat fades in on phones

- **Where:** `styles/layout.css:256-260`.
- **Today:** the conversation, the details and all pages fade in for 180 ms. Going back to the list is immediate (**measured**).
- **Why it matters:** opening a chat is the most frequent thing on a phone. "Frequently used interactions should remain immediate."
- **Recommended:** delete `.conversation-view` from this rule. The pages and the details stay, because they are opened rarely. The strict review kept this as the upper limit (its number 10). With your principle it is over the limit.

### 6. Two dialogs vanish

- **Where:** `ui/Timer.tsx:45` and `:79`, `ui/Composer.tsx:239`.
- **Measured:** the dialog for safety numbers can be seen for 7 frames after closing, the one for the timer for 0. "Send files" is built like the timer, but was not measured.
- **Cause:** React removes these dialogs when they close, so there is nothing left that could fade.
- **Recommended:** leave them in the page like the other dialogs, so that the existing 150 ms work. The photo viewer, the message menu and the palette should go on closing at once.

### 7. Small buttons in the Lab

- **Where:** `lab/lab.css:590` and `:158`. **Measured:** a pressed step mark has `opacity: 0.6`, but no `transform`.
- **Recommended:** add both to the list in `styles/controls.css:90-111`, with `scale(0.95)`. This was optional in the strict review and is still open.

### 8. Values written twice

- **Where:** `ui/motion.ts:3-5`, and 180 ms or 300 ms at four places in the same file.
- **Recommended:** read the tokens, as `lab/animate-step.ts` does for the curves. Nobody sees a difference today.

### 9. Documents

- `AEGIS_DESIGN_SYSTEM.md` says that the palette is never animated.
- `MOTION_SYSTEM.md` does not know the parts from part 2C: palette, button to the newest message, arrows between pictures, narrow column and the end box of the Lab. It also says that all dialogs leave in 150 ms.

## Animations to remove

| Animation                                        | Finding | Reason                                         |
| ------------------------------------------------ | ------- | ---------------------------------------------- |
| Fade and growth of the command palette           | 1       | Opened with a shortcut, many times a day       |
| Fade of the viewer from one picture to the next  | 2       | It makes the chat flash through                |
| Growth of the photo from one picture to the next | 2       | It shows a place the picture did not come from |
| Fade of the conversation on phones               | 5       | The most frequent action on a phone            |

## The 18 areas

In all tables, `transform` includes the separate properties `scale` and `translate`. "At once" means without any motion.

### 1. Buttons and press feedback

|                       | Buttons with text                                                                        | Icons, emojis, "Play"               | Links, tabs, wide rows       |
| --------------------- | ---------------------------------------------------------------------------------------- | ----------------------------------- | ---------------------------- |
| **Component**         | `.button`, `.safety-button`, `.speed`, `.reactions`                                      | `.icon-button`, `.play`, `.emojis`  | `a`, `button`                |
| **Where**             | `styles/controls.css:90-108`                                                             | `styles/controls.css:110`           | `styles/base.css:75`         |
| **Trigger**           | Press                                                                                    | Press                               | Press                        |
| **Current behaviour** | Paler and smaller. **Measured**                                                          | Paler and smaller. **Measured**     | Paler                        |
| **Recommended**       | Keep                                                                                     | Keep. Add the Lab's marks and bytes | Keep                         |
| **Enter state**       | `opacity: 0.6`, `scale(0.97)`                                                            | `opacity: 0.6`, `scale(0.95)`       | `opacity: 0.6`               |
| **Exit state**        | `opacity: 1`, no transform                                                               | The same                            | `opacity: 1`                 |
| **Duration, easing**  | 120 ms, `--ease-out`                                                                     | 120 ms, `--ease-out`                | At once                      |
| **Properties**        | `transform`, `opacity`                                                                   | `transform`, `opacity`              | `opacity`                    |
| **Interruptible**     | Yes, a transition                                                                        | Yes                                 | Nothing to interrupt         |
| **Accessibility**     | Busy buttons (`aria-disabled`) do not answer. Reduced motion keeps only the paler colour | The same                            | The focus ring stays visible |

"Copy" has its own answer, and it stays: in `styles/layout.css:96-120`, the two icons **crossfade** for 180 ms with `ease`, from `scale(0.95)`. It is interruptible, at once with the keyboard, and "Copied" is written beside it and read out.

### 2. Hover interactions

|                       | Backgrounds of buttons, rows and tabs                          | Buttons beside a message                | Names of icons                                          |
| --------------------- | -------------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------- |
| **Component**         | About 20 rules in eight files                                  | `.message-tools`                        | `Tooltip`                                               |
| **Where**             | For example `styles/controls.css:82`, `styles/sidebar.css:101` | `styles/message.css:102`                | `ui/Tooltip.tsx`                                        |
| **Trigger**           | Mouse over it                                                  | Mouse over the message, or focus inside | Mouse over it, or visible focus, for 500 ms             |
| **Current behaviour** | Colour at once                                                 | Visible at once                         | At once after the wait, which starts anew for each icon |
| **Recommended**       | Keep                                                           | Keep                                    | **Finding 4**                                           |
| **Enter state**       | `--hover` as background                                        | `opacity: 1`                            | Visible                                                 |
| **Exit state**        | No background                                                  | `opacity: 0`                            | Gone                                                    |
| **Duration, easing**  | 0 ms                                                           | 0 ms                                    | 0 ms                                                    |
| **Properties**        | Background                                                     | `opacity`                               | None                                                    |
| **Interruptible**     | Nothing to interrupt                                           | Nothing to interrupt                    | Yes. Any press, key or scrolling hides it               |
| **Accessibility**     | Behind `(hover: hover) and (pointer: fine)`                    | Always visible without a mouse          | Also with the keyboard. Screen readers know the name    |

One hover is not behind the media query, on purpose: the numbers of a day in the event chart (`styles/security.css:274`). A tap opens them, because phones have no other way to see them.

### 3. Navigation transitions

|                       | Pages and chats, wide screens | Pages and details on phones                   | Chats on phones                                                  |
| --------------------- | ----------------------------- | --------------------------------------------- | ---------------------------------------------------------------- |
| **Component**         | `ChatScreen`, `PageHeader`    | `.settings`, `.details`                       | `.conversation-view`                                             |
| **Where**             | `ui/PageHeader.tsx`           | `styles/layout.css:256-260`                   | The same rule                                                    |
| **Trigger**           | Link, tab or back             | Link                                          | Tap on a chat                                                    |
| **Current behaviour** | At once                       | Fade in. Back is at once. **Measured**        | Fade in                                                          |
| **Recommended**       | Keep                          | Keep                                          | **Finding 5: at once**                                           |
| **Enter state**       | None                          | `opacity: 0`                                  | None                                                             |
| **Exit state**        | None                          | None                                          | None                                                             |
| **Duration, easing**  | 0 ms                          | 180 ms, `--ease-out`                          | 0 ms (today 180 ms)                                              |
| **Properties**        | None                          | `opacity`                                     | None                                                             |
| **Interruptible**     | Nothing to interrupt          | Yes. Going back removes the page              | Nothing to interrupt                                             |
| **Accessibility**     | The title gets the focus      | The same. A fade may stay with reduced motion | The focus goes to the message box where there is a real keyboard |

Tabs never move, also not on phones (**measured** for Security and Settings).

### 4. Sidebar expansion

|                       | Narrow column                                                          | "New chat or group"                              |
| --------------------- | ---------------------------------------------------------------------- | ------------------------------------------------ |
| **Component**         | `Sidebar`, `ChatScreen`                                                | `Sidebar`, `FindUser`                            |
| **Where**             | `ui/ChatScreen.tsx:86`, `styles/layout.css:154`                        | `ui/Sidebar.tsx:160`                             |
| **Trigger**           | "Hide the names" or "Show the names"                                   | The plus button                                  |
| **Current behaviour** | At once. Only the button answers the press. **Measured**               | At once                                          |
| **Recommended**       | Keep                                                                   | Keep                                             |
| **Enter, exit state** | Wide, narrow                                                           | Closed, open                                     |
| **Duration, easing**  | 0 ms                                                                   | 0 ms                                             |
| **Properties**        | None. A moving width would lay out the whole chat again in every frame | None                                             |
| **Interruptible**     | Nothing to interrupt                                                   | Nothing to interrupt                             |
| **Accessibility**     | `aria-expanded`, and the focus stays on the button                     | `aria-expanded`, and the focus goes to the field |

### 5. Popovers and dropdowns

|                       | Message menu                                                                                              | Command palette                           |
| --------------------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| **Component**         | `MessageActions`                                                                                          | `CommandPalette`                          |
| **Where**             | `styles/controls.css:318-322`                                                                             | `ui/CommandPalette.tsx:68`                |
| **Trigger**           | "More about this message"                                                                                 | Ctrl K, ⌘ K or the button                 |
| **Current behaviour** | Fades in, closes at once. **Measured**                                                                    | Fades and grows. **Measured**             |
| **Recommended**       | Keep                                                                                                      | **Finding 1: at once**                    |
| **Enter state**       | `opacity: 0`                                                                                              | None (today `opacity: 0`, `scale: 0.97`)  |
| **Exit state**        | At once                                                                                                   | At once                                   |
| **Duration, easing**  | 120 ms, `--ease-out`                                                                                      | 0 ms (today 200 ms)                       |
| **Properties**        | `opacity`                                                                                                 | None                                      |
| **Transform origin**  | None. It stands in the middle of the screen, not at the button, so growing from the button would be wrong | None                                      |
| **Interruptible**     | Yes, Escape works at any time                                                                             | Nothing to interrupt                      |
| **Accessibility**     | At once with the keyboard. The focus goes back                                                            | Arrow keys and Enter. The focus goes back |

There are no other popovers. Choices use the fields of the browser.

### 6. Dialogs

|                       | Confirm, safety number, group, delete account                                                                        | Timer, send files                                            |
| --------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| **Component**         | `ConfirmDialog`, `SafetyNumber`, `GroupDetails`, `DeleteAccount`                                                     | `TimerDialog`, `SendFiles`                                   |
| **Where**             | `styles/controls.css:301-360`                                                                                        | The same, `ui/Timer.tsx:45`, `ui/Composer.tsx:239`           |
| **Trigger**           | Button                                                                                                               | Button, or choosing files                                    |
| **Current behaviour** | Fades and grows, and leaves the same way. **Measured**                                                               | Comes the same way, but vanishes. **Measured** for the timer |
| **Recommended**       | Keep                                                                                                                 | **Finding 6: leave the same way**                            |
| **Enter state**       | `opacity: 0`, `scale: 0.97`                                                                                          | The same                                                     |
| **Exit state**        | `opacity: 0`, `scale: 0.97`                                                                                          | The same                                                     |
| **Duration, easing**  | In 200 ms, out 150 ms, `--ease-out`                                                                                  | The same                                                     |
| **Properties**        | `opacity`, `transform`                                                                                               | The same                                                     |
| **Transform origin**  | Centre, which is right for dialogs                                                                                   | Centre                                                       |
| **Interruptible**     | Yes. A closed dialog no longer takes clicks                                                                          | Yes                                                          |
| **Accessibility**     | At once with the keyboard. Reduced motion keeps only the fade (**measured**). Escape closes, and the focus goes back | The same                                                     |

Browsers that do not know `overlay` close every dialog at once. That is a good fallback.

### 7. Message appearance

|                       | From someone else                                                         | Your own, and the rest                            | Slow sending                 |
| --------------------- | ------------------------------------------------------------------------- | ------------------------------------------------- | ---------------------------- |
| **Component**         | `Conversation`, `useArrival`                                              | `Message`                                         | `.is-sending`                |
| **Where**             | `ui/motion.ts:70`                                                         | `ui/Message.tsx`                                  | `styles/message.css:228`     |
| **Trigger**           | The first message of a group arrives while the end of the chat is visible | Sending, older messages, second and third message | Not sent after 300 ms        |
| **Current behaviour** | Rises 6 px and fades in                                                   | At once. **Measured** with three quick messages   | Turns pale                   |
| **Recommended**       | Keep                                                                      | Keep                                              | Keep                         |
| **Enter state**       | `opacity: 0`, `translateY(0.375rem)`                                      | None                                              | Colours of a sent message    |
| **Exit state**        | None. Deleted messages go at once                                         | None                                              | Back to full colour at once  |
| **Duration, easing**  | 180 ms, `--ease-out`                                                      | 0 ms                                              | 180 ms, `ease`, after 300 ms |
| **Properties**        | `opacity`, `transform`                                                    | None                                              | Two colours                  |
| **Interruptible**     | Yes. Nothing waits for it                                                 | Nothing to interrupt                              | Yes, a transition            |
| **Accessibility**     | Only a fade with reduced motion. The list is a `log`, so it is read out   | The same                                          | "Sending" is also written    |

"New messages" is a line that is there at once. The round button to the newest message (`styles/conversation.css:103`) fades in for 120 ms with `--ease-out` when someone scrolls away, and goes at once. Keep it: it comes by itself, and the fade is short. If someone scrolls to and fro at exactly 400 px, it fades again each time (**measured**: 3 times in 5 jumps), which is too rare to matter.

### 8. Message reactions

|                       | A new emoji from someone else         | Your own, or one more of the same |
| --------------------- | ------------------------------------- | --------------------------------- |
| **Component**         | `useNewReactions` in `Message`        | `Message`                         |
| **Where**             | `ui/motion.ts:97`                     | `ui/Message.tsx:266`              |
| **Trigger**           | It arrives while the message is shown | Press, or arrival                 |
| **Current behaviour** | Fades in and grows a little           | At once                           |
| **Recommended**       | Keep                                  | Keep                              |
| **Enter state**       | `opacity: 0`, `scale(0.95)`           | None                              |
| **Exit state**        | At once                               | At once                           |
| **Duration, easing**  | 180 ms, `--ease-out`                  | 0 ms                              |
| **Properties**        | `opacity`, `transform`                | None                              |
| **Interruptible**     | Yes. It can be pressed meanwhile      | Nothing to interrupt              |
| **Accessibility**     | Only a fade with reduced motion       | The count is written              |

### 9. Reply interfaces

|                       | Bar above the message box                                                                  | Swipe to reply                                                                           |
| --------------------- | ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| **Component**         | `.composer-context` in `Composer`                                                          | `useSwipe` in `Message`                                                                  |
| **Where**             | `styles/conversation.css:350-376`                                                          | `ui/swipe.ts:36`, `styles/message.css:16-46`                                             |
| **Trigger**           | "Reply" or "Edit"                                                                          | A finger moves a message to the right                                                    |
| **Current behaviour** | Rises 8 px. Goes at once. Changing to another message does not play it again. **Measured** | Follows the finger, resists after 56 px, and goes back                                   |
| **Recommended**       | Keep                                                                                       | Keep                                                                                     |
| **Enter state**       | `opacity: 0`, `translateY(0.5rem)`                                                         | The place of the finger                                                                  |
| **Exit state**        | At once                                                                                    | `translateX(0)`, the arrow at `opacity: 0`                                               |
| **Duration, easing**  | 150 ms, `--ease-out`                                                                       | While moving: none. Back: 180 ms, `--ease-out`                                           |
| **Properties**        | `opacity`, `transform`                                                                     | `transform`, `opacity`                                                                   |
| **Interruptible**     | Yes, a transition                                                                          | Yes. It can be caught on its way back                                                    |
| **Accessibility**     | Only a fade with reduced motion. The focus is in the message box at once                   | The menu does the same. With reduced motion it follows the finger, but goes back at once |

A spring is not needed: the way back is short, and nothing is thrown. A quick flick replies too.

### 10. Attachment previews

|                       | Opening a photo                                                        | Next or previous picture                                 |
| --------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------- |
| **Component**         | `Viewer`, `useGrowth`                                                  | `Viewer`                                                 |
| **Where**             | `ui/motion.ts:138`, `ui/Attachment.tsx:175`                            | `ui/Attachment.tsx:154-176`                              |
| **Trigger**           | Click on the preview                                                   | Button in the viewer. The arrow keys are at once         |
| **Current behaviour** | The photo grows out of its preview, the background fades. **Measured** | The viewer flashes, and the photo flies in. **Measured** |
| **Recommended**       | Keep                                                                   | **Finding 2: at once, and the background stays**         |
| **Enter state**       | Place, size and crop of the preview                                    | None                                                     |
| **Exit state**        | At once                                                                | At once                                                  |
| **Duration, easing**  | Photo 300 ms, background 200 ms, `--ease-out`                          | 0 ms (today 300 ms and 200 ms)                           |
| **Properties**        | `transform`, `clip-path`, `opacity`                                    | None                                                     |
| **Transform origin**  | Centre, with the way calculated from the preview                       | None                                                     |
| **Interruptible**     | Yes. It can be closed while it grows                                   | Nothing to interrupt                                     |
| **Accessibility**     | At once with the keyboard. No growth with reduced motion               | Today the flash is there with reduced motion too         |

This is a **shared element transition**, the only one in the app. It may take longer than others, because it explains where the photo came from.

### 11. Voice message controls

|                       | Icon of "Play"                         | Progress                                       | Recorder                                          |
| --------------------- | -------------------------------------- | ---------------------------------------------- | ------------------------------------------------- |
| **Component**         | `.play` in `Player`                    | `Waveform`                                     | `Recorder`                                        |
| **Where**             | `styles/media.css:125-140`             | `styles/media.css:188`                         | `ui/Recorder.tsx:59`                              |
| **Trigger**           | Play, pause, loading                   | The position changes                           | The microphone button                             |
| **Current behaviour** | The icons crossfade                    | The bars fill up one after another             | At once. The bars show the real level             |
| **Recommended**       | Keep                                   | Keep                                           | Keep                                              |
| **Enter state**       | `opacity: 0`                           | `opacity: 0.4`                                 | None                                              |
| **Exit state**        | `opacity: 0`                           | `opacity: 0.4`                                 | None                                              |
| **Duration, easing**  | 120 ms, `ease`. The clock waits 300 ms | 180 ms, `linear`                               | 0 ms                                              |
| **Properties**        | `opacity`                              | `opacity`                                      | None                                              |
| **Interruptible**     | Yes                                    | Yes. Moving the slider shows the place at once | Nothing to interrupt                              |
| **Accessibility**     | The name of the button changes with it | The slider has a text value                    | The state is written. The red mark does not pulse |

### 12. Security status changes

|                       | "Verified"                                                      | Confirmations                                                 | Warnings, changed keys, errors | Connection                               |
| --------------------- | --------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------ | ---------------------------------------- |
| **Component**         | `useVerifiedFade` in `Conversation` and `Details`               | `.confirmation` in `Security`, `Backup`, `PassphraseSettings` | `KeyChangeWarning`             | `.connection-pill`                       |
| **Where**             | `ui/motion.ts:118`                                              | `styles/controls.css:446-458`                                 | `ui/KeyChangeWarning.tsx:16`   | `styles/conversation.css:292`            |
| **Trigger**           | The store has saved the verification                            | The work is really finished                                   | The app notices it             | No connection for 500 ms, on phones only |
| **Current behaviour** | Fades in once                                                   | Fades in                                                      | At once                        | Fades in                                 |
| **Recommended**       | Keep                                                            | Keep                                                          | Keep. **Never animate them**   | Keep                                     |
| **Enter state**       | `opacity: 0`                                                    | `opacity: 0`                                                  | None                           | `opacity: 0`                             |
| **Exit state**        | At once                                                         | At once                                                       | At once                        | At once                                  |
| **Duration, easing**  | 180 ms, `--ease-out`                                            | 180 ms, `--ease-out`                                          | 0 ms                           | 180 ms, `ease`, after 500 ms             |
| **Properties**        | `opacity`                                                       | `opacity`                                                     | None                           | `opacity`                                |
| **Interruptible**     | Yes. Undoing it is there at once                                | Yes, a transition                                             | Nothing to interrupt           | Yes. It goes when the connection is back |
| **Accessibility**     | Written, not only a colour. A fade may stay with reduced motion | `role="status"`. At once with the keyboard                    | Read out                       | `aria-live="polite"`                     |

### 13. Device linking

|                                                                 | Device linking                                                                                                                  |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| **Component**                                                   | **Does not exist.** `ui/Security.tsx:419` says so to the user                                                                   |
| **Where**                                                       | Only an explanation in the Lab, "Device linking" in `lab/topics.ts`, marked as a plan                                           |
| **Trigger, states, duration, easing, properties, interruption** | None. The Lab's plan uses the sequence of area 15                                                                               |
| **Recommended**                                                 | Build no motion for it. If it is ever built, it follows area 12: words first, and a fade only after both devices have confirmed |
| **Accessibility**                                               | The text must go on saying that it does not work                                                                                |

### 14. Security timeline

|                       | List of events                         | Chart of the last two weeks                    |
| --------------------- | -------------------------------------- | ---------------------------------------------- |
| **Component**         | `SecurityEvents`                       | `.bars` in `SecurityEvents`                    |
| **Where**             | `ui/SecurityEvents.tsx:92`             | `styles/security.css:225-290`                  |
| **Trigger**           | Opening the tab, a new event, a filter | Opening the tab, pressing a day                |
| **Current behaviour** | At once                                | At once                                        |
| **Recommended**       | Keep                                   | Keep. Growing bars would move data people read |
| **Enter, exit state** | None                                   | None                                           |
| **Duration, easing**  | 0 ms                                   | 0 ms                                           |
| **Properties**        | None                                   | None                                           |
| **Interruptible**     | Nothing to interrupt                   | Nothing to interrupt                           |
| **Accessibility**     | "New" is a word                        | Each day has its numbers as text               |

### 15. Security Lab visualizations

|                       | One step                                                                                     | End box                                                    | Previous step, step marks               |
| --------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | --------------------------------------- |
| **Component**         | `animateStep`                                                                                | `.finished` in `Player`                                    | `Player`                                |
| **Where**             | `lab/animate-step.ts:24`                                                                     | `lab/Player.tsx:236`                                       | `lab/Player.tsx`, `lab/lab.css:590`     |
| **Trigger**           | "Next step" or "Play"                                                                        | The last step                                              | Press                                   |
| **Current behaviour** | Sender's card, the message travels, receiver's card, then the result                         | At once, before the result. **Measured**                   | The finished step at once. **Measured** |
| **Recommended**       | Keep                                                                                         | **Finding 3: after the result**                            | Keep. Press: **finding 7**              |
| **Enter state**       | `opacity: 0`, message at the sender                                                          | `opacity: 0`                                               | None                                    |
| **Exit state**        | A replaced value fades out                                                                   | At once                                                    | None                                    |
| **Duration, easing**  | Fades 180 ms, `--ease-out`. Way 700 ms, `--ease-in-out`, with a stop of 250 ms at the server | 180 ms, `--ease-out`, 120 ms after the start of the result | 0 ms                                    |
| **Properties**        | `transform`, `opacity`, one border colour                                                    | `opacity`                                                  | None                                    |
| **Interruptible**     | Yes. "Pause" stops it, and a second press never waits                                        | Yes. It can be pressed meanwhile                           | Nothing to interrupt                    |
| **Accessibility**     | At once with the keyboard and with reduced motion. The caption is read out                   | The same                                                   | `aria-current="step"`                   |

The rows follow each other after 120 ms. This **stagger** is slower than the usual 30 to 80 ms, and it stays: at most three rows do this, and the order is what the Lab explains. The experiments on the first tab have no motion.

### 16. Toast notifications

|                       | Coming                                                                       | Leaving                                 | The others close the gap                |
| --------------------- | ---------------------------------------------------------------------------- | --------------------------------------- | --------------------------------------- |
| **Component**         | `Notices`                                                                    | `leaveOnRemoval`                        | `useClosingGaps`                        |
| **Where**             | `styles/layout.css:281-297`                                                  | `ui/motion.ts:12`                       | `ui/motion.ts:46`                       |
| **Trigger**           | A message or a security event                                                | Close, open, or time is up              | A notice leaves                         |
| **Current behaviour** | Slides in from the right                                                     | Slides out to the right                 | They slide up                           |
| **Recommended**       | Keep                                                                         | Keep                                    | Keep                                    |
| **Enter state**       | `opacity: 0`, `translateX(100% + 1rem)`                                      | Where it is now                         | The old place                           |
| **Exit state**        | In its place                                                                 | `opacity: 0`, `translateX(100% + 1rem)` | The new place                           |
| **Duration, easing**  | 400 ms, `ease`                                                               | 200 ms, `--ease-out`                    | 200 ms, `--ease-out`                    |
| **Properties**        | `opacity`, `transform`                                                       | `opacity`, `transform`                  | `transform`                             |
| **Interruptible**     | Yes, a transition                                                            | Yes. It starts from where the notice is | Yes. A second one is added to the first |
| **Accessibility**     | Only a fade with reduced motion. Security notices stay until they are closed | The copy that leaves is `inert`         | No movement with reduced motion         |

### 17. Loading indicators

|                       | Whole page, part of a page                        | Busy buttons                                    |
| --------------------- | ------------------------------------------------- | ----------------------------------------------- |
| **Component**         | `.loading` in `App`, `.skeleton` in `Loading`     | `.button[aria-disabled='true']`                 |
| **Where**             | `styles/controls.css:428-444`                     | `styles/controls.css:115`                       |
| **Trigger**           | Loading takes longer than 300 ms                  | The work runs                                   |
| **Current behaviour** | Fades in, then stays still                        | Paler at once, with another text                |
| **Recommended**       | Keep. No **shimmer**: it would loop without a use | Keep. No spinner                                |
| **Enter state**       | `opacity: 0`                                      | Full colour                                     |
| **Exit state**        | At once                                           | Full colour                                     |
| **Duration, easing**  | 180 ms, `ease`, after 300 ms                      | 120 ms, `--ease-out`                            |
| **Properties**        | `opacity`                                         | `opacity`                                       |
| **Interruptible**     | Yes. The content replaces it at any time          | Yes                                             |
| **Accessibility**     | Has a text for screen readers                     | It keeps the focus, and does not answer a press |

### 18. Expandable content

|                       | Archived chats, forgotten passphrase                                                     | Details column from 1216 px                                                          |
| --------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| **Component**         | `<details>` in `Sidebar` and `LockScreen`                                                | `.details` in `Details` and `GroupDetails`                                           |
| **Where**             | `ui/Sidebar.tsx:219`, `ui/LockScreen.tsx:69`                                             | `styles/layout.css:209-230`                                                          |
| **Trigger**           | Press                                                                                    | "Details"                                                                            |
| **Current behaviour** | At once                                                                                  | Slides in 1rem from the right, goes at once. **Measured**                            |
| **Recommended**       | Keep. A moving height would lay out the list in every frame, for something opened rarely | Keep                                                                                 |
| **Enter state**       | None                                                                                     | `opacity: 0`, `translateX(1rem)`                                                     |
| **Exit state**        | None                                                                                     | At once, so that the chat has its width back immediately                             |
| **Duration, easing**  | 0 ms                                                                                     | 200 ms, `--ease-out`                                                                 |
| **Properties**        | None                                                                                     | `opacity`, `transform`                                                               |
| **Interruptible**     | Nothing to interrupt                                                                     | Yes, a transition                                                                    |
| **Accessibility**     | The browser's own part, works with the keyboard                                          | At once with the keyboard. Only a fade with reduced motion. The title gets the focus |

## Your principles

| Principle                             | Result                                                                                       |
| ------------------------------------- | -------------------------------------------------------------------------------------------- |
| Purposeful movement                   | Yes, except findings 1 and 2                                                                 |
| Appropriate easing                    | Yes. No `ease-in` anywhere                                                                   |
| Correct transform origins             | Yes. Dialogs from the centre, photos from their preview, except between pictures (finding 2) |
| Spatial consistency                   | Yes, except findings 2 and 6                                                                 |
| Interruptible transitions             | Yes. States are transitions, and nothing locks the page                                      |
| No excessive bounce                   | There is none                                                                                |
| Avoid unnecessary stagger             | Only in the Lab, where the order is the explanation                                          |
| Prefer transform and opacity          | Yes. Also one `clip-path`, two colours of slow messages, and one border colour in the Lab    |
| Avoid unnecessary layout shifts       | No size or place in the layout is animated                                                   |
| Respect `prefers-reduced-motion`      | Movement goes and fades stay. The flash of finding 2 stays too, and should not               |
| Gate hover effects                    | Yes, with one exception on purpose (area 2)                                                  |
| Do not animate every incoming message | Yes. Only the first of a group, and only at the end of the chat                              |
| Frequent interactions stay immediate  | Yes, except findings 1, 2 and 5                                                              |

## Rejected ideas

| Idea                                             | Why not                                                                                                   |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| Animate the width of the narrow column           | Function: it lays out the whole chat again in every frame                                                 |
| Smooth scrolling to the newest message           | Function: people want to be there. In a long chat it would take long or blur                              |
| A sliding line below the tabs                    | Frequency: tabs should answer at once                                                                     |
| Tick marks in "First steps" that draw themselves | Purpose: people come back to this page when the step is already done, so nothing changes in front of them |
| Growing bars in the event chart                  | Function: moving data is harder to read                                                                   |
| Pulsing dot while recording or connecting        | Purpose: it repeats without telling anything new. The state is written                                    |

## Suggested order for part 3B

1. Findings 1, 2 and 5. They mostly delete something.
2. Finding 3 in the Lab, and 4 for tooltips.
3. Findings 6, 7 and 8.
4. Finding 9: both documents, together with the code.

Each needs a test for what must **not** move: the palette after Ctrl K with nothing focused, the background between two pictures, and a chat on a phone. A test for the Lab should check that the end box is not visible before the result. No server, database, encryption or new dependency is involved.

## Not checked

- **The feel.** Order and times can be measured. Whether they feel right has to be tried by a person, in slow motion and again the next day.
- **Real phones, Safari, Firefox and screen readers.** Everything was measured in Chrome on Windows, phones only as a small window with touch.
- **Dropped frames.** The animated properties are cheap, but the frame rate on a slow device was not measured.
- **Reduced motion** was measured for the palette, the pictures and the safety number. The other places were read in the code, and existing browser tests cover several of them.
