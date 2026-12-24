# AEGIS: motion in the chat

This report looks at eleven moments of the chat and says what should move, what should stay still, and
why. It only contains suggestions. No code was changed.

- **Checked:** commit `fe9958e`, on the branch `feat/swipe-to-reply`. Paths start at `apps/web/src/`.
- **Built since then:** numbers 1 to 7, with browser tests. Their descriptions show the state before.
  Number 1 uses WAAPI in `ui/motion.ts` instead of CSS, because only the code knows which message is new.
  In number 6, the first reaction still moves the older messages, but less than 20 px instead of 36 px:
  without any extra room it would cover the next message. In number 7, everything changes at once with
  reduced motion, like the other fades that use `--fast` and `--normal`.
- **Method:** Emil Kowalski's rules. An idea has to pass four questions: how often people see it, why it
  moves, whether it stays fast, and whether motion helps there.
- **See also:** [AEGIS_ANIMATION_OPPORTUNITIES.md](AEGIS_ANIMATION_OPPORTUNITIES.md) covers the whole
  app. This report goes deeper into the chat and does not repeat its dialogs and press feedback.

## Result

A chat feels fast when messages are simply there. AEGIS does not need more motion in the message list, it
needs **less**. The biggest gains are the three corrections, which are now built: a quiet arrival, sending without a flash, and a
status that does not make the bubble change its width. After that, four small additions are worth it.

| Moment                    | Advice                                                                 | Priority |
| ------------------------- | ---------------------------------------------------------------------- | -------- |
| Receiving a message       | **Reduce.** Fade in only the first message of a group, in an open chat | High     |
| Sending a message         | **Reduce.** No entrance, and no pale flash on a fast connection        | High     |
| Delivery status           | **No motion.** Stop the bubble from changing its width                 | High     |
| Replying                  | **Add.** The reply bar rises from the message box, 150 ms              | Medium   |
| Photo preview             | **Add.** The photo grows out of its preview, 300 ms                    | Medium   |
| Reactions                 | **Add.** Only a new reaction fades in, 180 ms                          | Medium   |
| Voice messages            | **Add.** Softer progress and a crossfade between play and pause        | Optional |
| Message menu              | **Keep** the short fade, from the centre                               | -        |
| Scroll to the newest      | **No smooth scrolling.** But a button is missing                       | -        |
| Notifications             | **Done.** Built in `fe9958e`                                           | -        |
| Changing the conversation | **No motion.** Remove the one that is there                            | -        |

## High priority

### 1. Receiving a message

**Today.** The rule `.transcript > .entry:last-child` (`styles/message.css:10-19`) lets the newest entry
fade in and rise for 180 ms. It cannot tell a new message from an old one. Five messages in a row
played it five times. It also plays when a chat opens, when you send something, and for an **old**
message when you delete the one after it.

**Suggestion.** A message may fade in only if all of this is true:

1. It came from someone else while this chat was open.
2. It is the first of a group. The app already knows that: `startsGroup` in `ui/Conversation.tsx:435`
   starts a new group for another sender or after five minutes.
3. The reader is at the bottom of the chat.

All other messages appear at once.

| Detail         | Value                                                                                                                                                                          |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Enter          | From `opacity: 0; transform: translateY(0.375rem)`, the distance used today                                                                                                    |
| Exit           | None. A deleted message is replaced by a text or disappears at once.                                                                                                           |
| Time           | `--normal` (180 ms) with `--ease-out`                                                                                                                                          |
| Tool           | CSS transition with `@starting-style`, on a class that only new messages get. Today the fade stops when the next message arrives. A transition on the message itself finishes. |
| Reduced motion | Only the fade                                                                                                                                                                  |

**Why it deserves to exist.** It answers one question for someone who is looking at the chat: "did
something change, and where?" The second message of the same person answers nothing new, so it does not
need it.

**Existing messages.** They have to move up to make room (44 px for one line). That should stay instant.
A slow slide would move the text while someone reads it, and with several messages it would never stop.

**A small bounce to fix.** After each new message, the older ones move 44 px up and one frame later 4 px
down. This does not come from the animation. The browser first reserves 2.75rem for a new message
(`styles/message.css:3-4`), but a short one is only 40 px high. With `content-visibility: visible` for
the last entry, the bounce was gone in my test.

### 2. Sending a message

**Today.** Your own message plays the same entrance. In addition, the bubble starts in a pale yellow with
"Sending" (`styles/message.css:220-223`), and becomes strong yellow about 100 ms later. On a fast
connection, that is a flash with every message.

**Suggestion.**

- No entrance. The message is there in the frame after Enter.
- The pale colour appears only if sending takes longer than **300 ms**. The app has the same rule for
  "Loading" (`styles/controls.css:268-272`).

| Detail         | Value                                                                                                           |
| -------------- | --------------------------------------------------------------------------------------------------------------- |
| Enter          | Strong colour first, with `@starting-style`. After 300 ms, `background-color` to pale in `--normal` with `ease` |
| Exit           | Back to the strong colour at once when it is sent                                                               |
| Tool           | CSS transition on `.is-sending .message-body`. Only a colour changes, and only for one bubble.                  |
| Reduced motion | The same, because nothing moves                                                                                 |

**Why it deserves to exist.** Sending is done with the keyboard, many times a day, so an entrance only
makes it feel slower. The delayed colour is different: it appears only when something is really slow, and
then it is useful information. In my test, a fast message never became pale, and one sent offline did.

A message that flies out of the message box would show where it came from, but everybody knows that. It
would be the first thing people get tired of.

### 3. Delivery status

**Today.** The newest message shows its status as a word (`ui/Message.tsx:145-150`,
`styles/message.css:213-218`), and an invisible copy keeps the space for it (`:161-165`). The words have
different lengths. So the bubble of a short message changes its width **with every step**:

| Status    | Width of the bubble for "ok" |
| --------- | ---------------------------- |
| Sending   | 180 px                       |
| Sent      | 158 px                       |
| Delivered | 187 px                       |
| Read      | 161 px                       |

The first three happened within 250 ms. The left edge, and with it the text, jumps back and forth by up
to 29 px. This is the most restless thing in the whole chat, and it is not even an animation.

**Suggestion.** No motion. Reserve the width of the longest normal word ("Delivered") for the last
message, so that the text and the edge of the bubble stay where they are. The time moves a little next to a
shorter word. Otherwise an empty gap would stay on the right.

**Why no motion.** The status changes several times for each message, in the corner of the eye. A fade or
a check mark that draws itself would pull the eye away from the answer that is being written. A failed
message must be clear at once: the red border and the text "Not sent" are complete in the first frame.
It should not shake.

## Medium priority

### 4. Replying to a message

**Today.** The swipe is already good (`ui/swipe.ts`). It follows the finger, resists at the end, answers
to a flick, and can be caught on its way back. But then the reply bar (`ui/Composer.tsx:155-166`)
appears in one frame, and the messages move 50 px up in the same frame.

**Suggestion.** The bar rises a little out of the message box. The messages keep moving at once.

| Detail         | Value                                                                                             |
| -------------- | ------------------------------------------------------------------------------------------------- |
| Enter          | From `opacity: 0; transform: translateY(var(--space-2))`, with `@starting-style`                  |
| Exit           | None. Sending and Escape are quick keyboard actions.                                              |
| Time           | 150 ms `--ease-out`                                                                               |
| Origin         | From below, because it belongs to the message box                                                 |
| Interruption   | Choosing another message only changes the text in the bar. The bar stays and does not move again. |
| Reduced motion | Only the fade                                                                                     |

**Why it deserves to exist.** It leads the eye from the message that was chosen to the place where the
answer is written. The focus was in the message box from the first frame in my test, so nobody has to wait.

The same bar shows "Edit your message", and gets the same motion.

### 5. Opening a photo

**Today.** Pressing a preview opens a viewer that fades in at the centre (`ui/Attachment.tsx:137-173`,
`styles/media.css:242-248`). The preview and the photo are not connected.

**Suggestion.** A _shared element transition_: the photo starts at the place and size of its preview and
grows to its final place.

| Detail         | Value                                                                                                                             |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Enter          | `transform` from the place of the preview to `none`. The background fades as today.                                               |
| Exit           | Start without one: close at once, as today. The way back needs extra code, because React removes the viewer as soon as it closes. |
| Time           | 300 ms `--ease-out`. That is inside Emil's range for large dialogs (200 to 500 ms).                                               |
| Tool           | WAAPI on the image, after it is decoded. The start position is only known at that moment.                                         |
| Origin         | The preview. This is the one place in the chat where the origin carries real information.                                         |
| Interruption   | Escape and "Close" have to work during the movement                                                                               |
| Reduced motion | Only the fade                                                                                                                     |

**Why it deserves to exist.** In a chat with ten photos, it shows which one was opened, and where the eye
has to return. It happens occasionally and always on purpose.

**Limits.** The preview crops very long or wide photos (`ui/Attachment.tsx:122-123`), so the photo starts with the same
part cut off. Videos should keep the fade, because they start to play at once. Photos of
people who are not contacts have no preview, and should also keep it. The preview itself should not fade in
when the chat loads: it is part of the message.

### 6. Reactions

**Today.** A reaction from someone else appears in one frame (`ui/Message.tsx:245-282`). The first one also
adds a new row (`styles/message.css:280-285`), which pushes **all older messages 36 px up**.

**Suggestion.** Two parts, and the first matters more:

1. **Do not move the messages.** Let the reactions overlap the bottom edge of the bubble, so that the
   first one needs much less or no extra room. This is a change of the layout and needs a look at narrow
   screens.
2. **Fade in only a reaction that is new**, while the chat is open.

| Detail         | Value                                                                                                                   |
| -------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Enter          | From `opacity: 0; transform: scale(0.95)`                                                                               |
| Exit           | None. A reaction that was taken back is gone at once.                                                                   |
| Time           | `--normal` (180 ms) with `--ease-out`. No bounce.                                                                       |
| Origin         | Its own centre                                                                                                          |
| Tool           | WAAPI, started when an emoji is added. A plain CSS entrance would play for every old reaction each time the chat opens. |
| Repeated       | A second person with the same emoji only changes the number. Several new ones within a moment appear together.          |
| Reduced motion | Only the fade                                                                                                           |

**Why it deserves to exist.** A reaction appears at an old message, away from the place where people look. A
small movement is the only sign that something happened there. Your own reaction needs only the press
feedback from the first report.

## Optional

### 7. Voice messages

**Today.** The bars get darker in steps: every 265 ms, two or three of 31 bars change at once
(`ui/Player.tsx:143-168`, `styles/media.css:161-167`). The button changes from "Play" to a clock and to
"Pause" in one frame each (`ui/Player.tsx:82-87`).

**Suggestion.**

- **Bars:** `transition: opacity var(--normal) linear`, so that the steps flow into each other. Progress is
  the one case where `linear` is right, because time passes evenly.
- **Button:** a crossfade between play and pause, `--fast` with `ease`. The button already works in the
  first frame, and a second press turns the fade round.
- **Clock:** show it only if loading takes longer than 300 ms. A short voice message needed 35 ms, so the
  clock is a flicker.

| Detail         | Value                                                                                            |
| -------------- | ------------------------------------------------------------------------------------------------ |
| Enter and exit | Only `opacity`, nothing moves or grows                                                           |
| Interruption   | While someone drags the slider, the bars have to follow at once. Switch the transition off then. |
| Reduced motion | The same, because nothing moves                                                                  |

**Why it deserves to exist.** People look at the bars for the whole message, and even steps look calmer.
But the sound is what matters. That is why this is only optional.

Bars that dance to the sound would be decoration. They would show something that the app does not measure
while it plays.

## What should stay still

### Message menu

`ui/MessageActions.tsx:64` opens a dialog in the centre with a dark background. People open it many times a
day, so the fade of 180 ms that it has is the upper limit. It also closes at once, and that is right.

**About the origin:** a small menu should grow out of its button. This is not a small menu. It is a dialog
that blocks the page, and it can be 529 px high. For such dialogs, the centre is the correct origin. If it
grew out of the "More" button, it would promise a connection that its position does not keep. A real menu
next to the message would be a new design, and then `scale(0.97)` from the button with 150 ms would be
right.

The steps inside it ("Forward", "Delete for me") should also change at once. The dialog asks a serious
question there.

### Scroll to the newest message

**Today there is no button for it.** If you read older messages and a new one arrives, your place stays
where it is. That is right. But **nothing in the open chat tells you** that a message has arrived. After
you send something yourself, the chat jumps to the end (`ui/Conversation.tsx:111`).

- **Keep the jump instant.** In my test it was 588 px, and it can be thousands. A smooth scroll takes
  longer the further you are away, and shows text that nobody can read. The browser also decides the
  duration, not the app.
- **Consider a small button** "3 new messages" above the message box. This is a new function, not an
  animation, so it is your decision. It would solve a real problem.
- **If you build it:** it fades in with `translateY(var(--space-2))`, 180 ms `--ease-out`, and fades out
  in 120 ms. Further messages change only the number. After the press, the chat jumps at once.

### Notifications

Built in `fe9958e`: they come in from the right, leave the same way, and the others close the gap
(`ui/motion.ts`). Many messages in the same chat are already handled well: the notification keeps
its place and only its text changes. No further motion is needed. The text should not fade when it
changes, because it has to be readable at every moment.

### Changing the conversation

A new chat is on the screen after about 50 ms. That is excellent, and motion could only make it slower.

- **Remove the entrance of the newest message.** It plays with every change of the chat and makes the last
  line readable 180 ms later than the others. Suggestion 1 does this.
- **No slide between chats.** The list is sorted by time and changes all the time, so "left" and "right" mean
  nothing.
- **Phones:** there the list and the chat replace each other. "Forward" and "back" have a meaning, so a
  direction would be possible. I would still keep the short fade (`styles/layout.css:105-109`): phones add
  their own movement when you swipe back, and two at once look broken.

### More that should not move

| Idea                                    | Why not                                                                     |
| --------------------------------------- | --------------------------------------------------------------------------- |
| Dots that bounce for "is writing"       | A loop next to the text that you are reading. The words are enough.         |
| Messages that enter one after another   | It delays the text people came for, every time they open a chat.            |
| Older messages that load with a fade    | The reader is scrolling. New content at the top must not draw attention.    |
| A text that scrambles while it encrypts | It would show a process that does not exist.                                |
| A flash on a message that you jump to   | The focus ring already marks it (`styles/message.css:57-60`), and it stays. |

## Many messages in a short time

This is the hardest test for motion in a chat. The rules from above, together:

| Situation                                 | What happens                                                                                                                            |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Five messages from one person             | The first one fades in. The others appear at once.                                                                                      |
| Several people write in a group           | Each change of the sender starts a group. While one fade still runs, the next message appears at once, so there is never more than one. |
| You read older messages                   | Nothing moves and nothing fades                                                                                                         |
| You are writing                           | The message box stays in its place. Only messages above it move up.                                                                     |
| Messages arrive after the app was offline | They appear together, without motion                                                                                                    |
| Another chat gets many messages           | One notification, whose text changes                                                                                                    |

## Interruptions

| Suggestion        | What someone may do in the middle | What has to happen                                           |
| ----------------- | --------------------------------- | ------------------------------------------------------------ |
| 1. Arrival        | Another message arrives           | The first fade finishes. The second message appears at once. |
| 2. Sending        | It is sent after 290 ms           | The pale colour never appears                                |
| 4. Reply bar      | Escape after 50 ms                | The bar is gone, and the messages are back in the same frame |
| 5. Photo          | Escape while it grows             | The viewer closes at once                                    |
| 6. Reaction       | It is taken back                  | It is gone at once                                           |
| 7. Play and pause | Two quick presses                 | The crossfade turns round from where it is                   |

No suggestion blocks a button or delays a result.

## Shared values

| Value                                                          | State                                                     |
| -------------------------------------------------------------- | --------------------------------------------------------- |
| `--fast` 120 ms, `--normal` 180 ms (`styles/tokens.css:65-66`) | Exist                                                     |
| `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`                   | Emil's standard curve. Now a token.                       |
| 150 ms (reply bar), 300 ms (photo)                             | From Emil's ranges for small panels and for large dialogs |
| 300 ms delay                                                   | Already used for "Loading"                                |

With reduced motion, `--fast` and `--normal` are 0 ms now (`styles/tokens.css:80-85`). The fades above then
disappear too. The first report explains why keeping them would be better.

No library is needed: CSS is enough for 1, 2, 4 and 7, and the browser's own animation function (WAAPI) does
5 and 6.

## Tested and not tested

I measured today's behaviour frame by frame in Chrome, in a separate copy of the app, and tried some of the
suggestions there:

| Tried                            | Result                                                              |
| -------------------------------- | ------------------------------------------------------------------- |
| 1. No bounce after a new message | Works: the older messages move once and stay                        |
| 2. Pale colour only after 300 ms | Works, with a fast message and offline                              |
| 4. Reply bar                     | Works, with the focus in the message box from the start             |
| 5. Photo out of its preview      | Works with the app's real security policy. No scroll bars appeared. |

**Not tried for this report:** the rule for the first message of a group, the fixed width of the status, the
reactions, the voice messages, closing a photo in the middle, and reduced motion. Firefox, Safari and real phones were not
tested. Whether the place really stays where it is while you read older messages should be checked in Safari,
because browsers handle that differently.

How often people do something is my estimate. The app collects no usage data. How motion feels can only be
judged by trying it: in slow motion in the browser's Animations panel, on a real phone, and again the next
day.

## Where to start

Numbers 1 to 7 are built. Decide on the button for new messages separately, because it is a new function.
