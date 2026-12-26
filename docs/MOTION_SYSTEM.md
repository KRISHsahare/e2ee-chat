# AEGIS: the motion system

How things move in AEGIS, and why. Read this before you add or change an animation.

The app uses CSS and the browser's own animation function (`element.animate()`, called WAAPI here). There is
**no animation library**, and it does not need one: the only gesture is the swipe to reply, and React removes
elements that have to leave with motion in one place only. Paths start at `apps/web/src/`.

## Principles

They follow Emil Kowalski's rules.

1. **Most things stay still.** What people do a hundred times a day does not move: changing the chat, sending,
   searching, tabs, filters, the command palette.
2. **Every motion has a purpose:** feedback, where something came from, a change of state, or, in the Lab, an
   explanation. "It looks good" is not one.
3. **Fast.** In the app, motion takes at most 200 ms. The exceptions are notices, which come by themselves
   (400 ms), and a photo that grows from its preview (300 ms).
4. **It never makes anyone wait.** The state changes with the click. Motion only shows it, and can be interrupted.
5. **Only `transform`, `scale`, `translate`, `opacity` and `clip-path` move.** So nothing is laid out again. A few
   colours fade in place.
6. **Motion never claims more than the app knows.** It starts after the real result. It is never proof that
   something is secure.

## Tokens

All of them are in `styles/tokens.css`.

### Curves

| Token           | Value                             | Use it for                                                                |
| --------------- | --------------------------------- | ------------------------------------------------------------------------- |
| `--ease-out`    | `cubic-bezier(0.23, 1, 0.32, 1)`  | Everything that appears, leaves or answers a press                        |
| `--ease-in-out` | `cubic-bezier(0.77, 0, 0.175, 1)` | What goes from one place on the screen to another: the message in the Lab |
| `ease`          | Built in                          | Colours, icons that change in their place, and the entry of notices       |
| `linear`        | Built in                          | Only the progress of a voice message                                      |

Never `ease-in`: it starts slowly, just when people are looking.

### Durations

| Token      | Value  | Use it for                                        | Why this long                                            |
| ---------- | ------ | ------------------------------------------------- | -------------------------------------------------------- |
| `--fast`   | 120 ms | The answer to a press, icons of the voice player  | Seen tens of times a day                                 |
| `--leave`  | 150 ms | Dialogs that close, the bar above the message box | Whoever closes something is done with it                 |
| `--normal` | 180 ms | A change in its place, small fades                | Long enough to notice, too short to wait for             |
| `--enter`  | 200 ms | Dialogs and the details column                    | Larger, so a little slower. Leaving is always faster     |
| `--notice` | 400 ms | Notices that come in                              | Nobody asked for them, so they should not startle anyone |

`ui/motion.ts` reads the curve, `--normal` for small fades and `--enter` for a notice that leaves from the tokens. Only
the 300 ms of the photo are written there. The build turns `180ms` into `.18s`, so look at the unit. The Lab has its own times, because it explains something. They are in `lab/animate-step.ts`.

## Which tool

| Situation                                                        | Tool                                                         | Example                         |
| ---------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------- |
| Something changes between two states                             | CSS transition. It turns round from where it is              | `.button:active`, `.copy-icons` |
| Something appears                                                | CSS transition with `@starting-style`                        | Dialogs, `.composer-context`    |
| A fade that plays once, or only after a while                    | CSS animation `appear`                                       | `.loading`, `.skeleton`         |
| React has to compare before and after, or the element is removed | WAAPI, as a hook in `ui/motion.ts`                           | `useArrival`, `leaveOnRemoval`  |
| Several things in an order, with pause                           | WAAPI. All animations are made at once, with delays          | `lab/animate-step.ts`           |
| It follows a finger                                              | Styles written directly, without a transition while it moves | `ui/swipe.ts`                   |

A library would only make sense for springs, or for several lists whose items leave with motion.

## Rules

- **Name the properties.** Never `transition: all`.
- **Start near the end:** `scale(0.95)` to `scale(0.97)`, never from 0. Dialogs grow from their centre, because they
  do not belong to one button. A photo grows from its preview.
- **Out the same way as in,** and faster.
- **Hover** only inside `@media (hover: hover) and (pointer: fine)`. On phones, it would stay after a tap.
- **Reserve the space.** Text that comes later must not push buttons away.
- **What leaves with motion has to stay in the page meanwhile.** A closed dialog that React removes at once cannot fade.
  Give the next one a new `key`, so that it can open while the one before is leaving.
- **React does not animate the first load.** A hook that shows news has to know the state before.

## Accessibility

- **Reduced motion** (`prefers-reduced-motion: reduce`) removes what moves and keeps what fades. The durations stay
  the same. So put each movement into `no-preference`, or limit the transition to `opacity` in `reduce`.
- **Keyboard:** dialogs, the details and confirmations are there at once. A notice closed with the keyboard or a screen
  reader is gone at once, and the others do not slide. The rule is
  `:root:has(:focus-visible) … { transition-duration: 0s }`. In the Lab, "Next step" does the same, but "Play" always
  shows the motion, because it was asked for. "Verified" always fades, because browsers do not agree on when
  `:focus-visible` applies after a dialog closes, and a fade in its place moves nothing.
- **Focus** never waits for motion. When a focused button disappears, the focus goes to the title of its panel.
- **Words carry the meaning.** Without any motion or colour, everything is still said.
- **Nothing flashes, pulses or repeats.**

## Security

- Warnings, errors, safety numbers and recovery codes are **complete in the first frame**.
- A warning never replaces another one silently. The notice counts them: "2 security warnings".
- A busy button does not answer a press, because nothing would happen.
- A confirmation appears only after the work is finished. "This login has ended" also waits for the new list from
  the server.
- The change to "Verified" fades once, after it was saved. No check mark draws itself: a person compared the
  numbers, not the app.
- Locking the app has no animation. Private text has to be gone at once.
- No progress bars, because the app does not know how far it is.
- The travelling message exists only in the Lab. Real chats and warnings must never look like it.

## Components

| Component                                                            | Motion                                                                                             | Where                                    |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Buttons with text                                                    | Paler and `scale(0.97)` while pressed, `--fast`                                                    | `styles/controls.css`                    |
| Buttons with only an icon, emojis, bytes and step numbers in the Lab | Paler and `scale(0.95)` while pressed, `--fast`                                                    | `styles/controls.css`                    |
| Wide rows, links, tabs                                               | Only paler. Their edges would visibly jump                                                         | `styles/base.css`                        |
| Copy button                                                          | The two icons fade into each other, `--normal`. "Copied" is there at once                          | `styles/layout.css`                      |
| Dialogs                                                              | In `--enter`, out `--leave`, from `scale(0.97)`. Out only in browsers that support `overlay`       | `styles/controls.css`                    |
| Photo viewer                                                         | The same, but only the fade                                                                        | `styles/controls.css`                    |
| Message menu                                                         | Fades in `--fast`, because it opens many times a day. It closes at once                            | `styles/controls.css`                    |
| Command palette                                                      | None, also for the backdrop                                                                        | `styles/controls.css`                    |
| Next or previous picture                                             | None. The one before closes only when the next one is there, so the chat cannot be seen in between | `ui/Attachment.tsx`                      |
| Names of icons                                                       | None. The first one waits 500 ms. With the mouse, the next one within 300 ms is there at once      | `ui/Tooltip.tsx`                         |
| Narrow column, "New chat or group"                                   | None. A moving width would lay out the whole chat in every frame                                   | `styles/layout.css`                      |
| Button to the newest message                                         | Fades in, `--fast`. It goes at once                                                                | `styles/conversation.css`                |
| Photo                                                                | Grows from its preview, 300 ms. At once with the keyboard                                          | `useGrowth`                              |
| Details, from 76rem                                                  | Slide in 1rem from the right, `--enter`. They leave at once                                        | `styles/layout.css`                      |
| Pages and details on phones                                          | Fade in, `--normal`. A chat is there at once                                                       | `styles/layout.css`                      |
| Notices                                                              | In from the right, `--notice`. Out the same way, 200 ms, while the others close the gap            | `styles/layout.css`, `leaveOnRemoval`    |
| New message                                                          | Only the first of a group from someone else, at the end of the chat, 180 ms                        | `useArrival`                             |
| Sending                                                              | Turns pale after 300 ms, so fast messages do not flicker                                           | `styles/message.css`                     |
| Reactions                                                            | A new emoji from someone else, 180 ms                                                              | `useNewReactions`                        |
| Swipe to reply                                                       | Follows the finger, and goes back in `--normal`. Its arrow fades in with the distance              | `ui/swipe.ts`                            |
| Reply and edit bar                                                   | Rises out of the message box, `--leave`                                                            | `styles/conversation.css`                |
| Voice messages                                                       | Icons fade in `--fast`. The bars fill up in `--normal`                                             | `styles/media.css`                       |
| "Verified"                                                           | Icon and text fade in once, 180 ms                                                                 | `useVerifiedFade`                        |
| Confirmations on the Security page                                   | Fade in, `--normal`                                                                                | `.confirmation` in `styles/controls.css` |
| "Copied" and other short messages                                    | Fade in, `--normal`. They leave without motion                                                     | `.result` in `styles/layout.css`         |
| Steps in the Security Lab                                            | See below                                                                                          | `lab/animate-step.ts`                    |

### The steps in the Security Lab

One sequence for all 28 walkthroughs: **first the cause, then the way, then the effect.**

1. The changes on the sender's card fade in, 180 ms each, 120 ms apart.
2. The message travels to the next card in 700 ms, with `--ease-in-out`. Between Alice and Bob, it stops at the server
   for 250 ms, because the server holds every message in its hands.
3. The changes on the receiver's card fade in. A replaced value fades into the new one.
4. If the step has another message, it leaves only now, and 2 and 3 repeat. In "Device compromise", Bob's answer
   arrives before Alice writes again.
5. The result fades in.
6. After the last step, "That was the last step" fades in 120 ms after the result begins.

- **Nothing plays by itself.** "Next step" plays one step. "Play" goes through all of them, "Pause" stops exactly where
  it is. A second press never waits.
- **Reading time** with "Play": 300 ms for each word of the caption (at least 4 seconds, and as long as anything moves),
  and then for each word that changed on the cards or in the result.
- **Speed:** 0.5×, 1× or 2×, for everything in a step including the reading time. It can change while it plays.
- **A thin line** below the buttons fills while "Play" waits for you to read. Not with reduced motion.
- **"Watched"** appears when the last step was shown to its end, not when it starts. This is a guess, not measured with people.
- **"Previous step" and the marks** show the finished step. Messages do not fly backwards.
- **On phones**, the cards are below each other. The message does not travel there. It fades in between the cards, with
  an arrow up or down.
- **With reduced motion**, each step is there at once. "Play" still goes on by itself.
- When it ends or is interrupted, no style of it stays. It only shows what is on the page, and never sees a key.
- Three marks in the data change the order: `isSenderLast`, when the sender's card shows an answer to the message,
  `isDirect`, when the message does not go through the server, and `after`, for a row that appears after a certain
  message of the step.
- **Several messages** are a list in `move`. Each has its own line, and the simulation keeps room for the most lines from
  the start, so the cards stay where they are.

## Before you add motion

1. How often will people see it? If it is many times a day, leave it out.
2. What is its purpose, in one word?
3. Is there a pattern for it above?
4. Interrupt it, press quickly, use the keyboard, turn on reduced motion, and try 390 pixels.
5. Add a test for what must **not** move. The browser tests in `apps/web/e2e/` have examples.

## Measured

In Chrome on Windows, 25 December 2026, with the processor slowed down four times. A late frame took more than 25 ms.
This counts frames of the main thread. `transform` and `opacity` can go on without it.

| Motion                               | Frames | Late | Longest |
| ------------------------------------ | ------ | ---- | ------- |
| Lab, a step with two messages, 4.6 s | 271    | 2    | 85 ms   |
| Dialog opens                         | 10     | 4    | 97 ms   |
| Dialog closes                        | 11     | 1    | 47 ms   |
| Details column slides in             | 15     | 3    | 71 ms   |

- So on a slow device, the first frames of a dialog can be late. Without the slowdown this was not measured.
- React changes nothing on the page while a step of the Lab moves. A dialog changes two things when it opens, and one when it closes.
- When nothing happens, no animation runs. In a hidden tab, "Play" stops.

## Not built, on purpose

- New rows in the list of security events do not fade. The list is now at the end of the page, and "New" marks what matters.
- Motion for several devices, which AEGIS does not have.
- Three single messages in "Message suppression". They stay one label, because one after the other they would take too long.
- The rejected ideas are in the reports: [part 3A](AEGIS_MOTION_AUDIT.md), [app](AEGIS_ANIMATION_OPPORTUNITIES.md), [chat](ANIMATION_AUDIT_CHAT.md),
  [navigation](ANIMATION_AUDIT_NAVIGATION.md), [Security Center](ANIMATION_AUDIT_SECURITY.md) and
  [Security Lab](ANIMATION_AUDIT_SECURITY_LAB.md).
