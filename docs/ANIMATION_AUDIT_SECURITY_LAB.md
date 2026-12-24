# AEGIS: motion in the Security Lab

This report suggests educational animations for the ten topics you listed. It only contains suggestions. It
changes no code itself.

- **Checked:** commit `371d18d`, on the branch `feat/swipe-to-reply`. Paths start at `apps/web/src/lab/`.
- **Built since then:** corrections A to D, the shared sequence, "Play" and "Pause", with browser tests. From correction E,
  only the texts. Everything uses the same times, so the special gaps for single topics are not built. The descriptions
  show the state before.
- **Method:** Emil Kowalski's rules. In normal screens, motion stays under 300 ms. Explanations that people
  start themselves may take longer. That is the case here, and only here.
- **See also:** [ANIMATION_AUDIT_SECURITY.md](ANIMATION_AUDIT_SECURITY.md) for the real security screens.

## Result

**The Lab already has the right structure.** Every attack is a list of steps, computed with the real crypto
code and sample users. Each step says what the sender, the server and the receiver have. What is missing is the
order inside a step: today the message, its effect and the result all appear in the same frame.

**One rule explains all ten topics: first the cause, then the way, then the effect.** So I recommend one shared
sequence in the player, and not ten different animations:

1. What the sender does changes on the sender's card.
2. The message travels from that card to the next one.
3. Only then does the effect appear on the receiving card.
4. The result ("blocked" or "succeeded") comes last.

Add a "Play" button that goes through the steps by itself, with a pause. Nothing plays until someone asks for it.

**The phone layout came first, and is fixed.** On phones, the three cards shrank to as little as 145 of 358 pixels
([correction A](#a-on-phones-the-cards-are-too-narrow)).

### What exists in AEGIS

| You asked about              | What the Lab has                                                                  | Advice                                      |
| ---------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------- |
| 1. Initial key agreement     | 5 steps (`topics.ts:35-112`)                                                      | Shared sequence                             |
| 2. Public-key exchange       | The first 2 of these steps (`topics.ts:68-83`)                                    | Part of number 1, not a new walkthrough     |
| 3. Encryption and decryption | 5 steps (`topics.ts:171-235`)                                                     | Shared sequence, with one row at a time     |
| 4. Double Ratchet            | 5 steps (`topics.ts:237-301`), and a table to try (`KeyRatchet.tsx`)              | Shared sequence, with a crossfade of values |
| 5. Forward secrecy           | **No topic of its own.** It is the first step of an attack (`attacks.ts:481-500`) | One more step there                         |
| 6. Man in the middle         | 5 steps (`attacks.ts:76-143`), and an experiment (`ManInTheMiddle.tsx`)           | Shared sequence                             |
| 7. Replay                    | 3 steps (`attacks.ts:145-201`), and an experiment (`Replay.tsx`)                  | Shared sequence                             |
| 8. Message tampering         | 3 steps (`attacks.ts:203-274`), and an experiment (`Tampering.tsx`)               | Shared sequence                             |
| 9. Message suppression       | 4 steps, or 3 without protection (`attacks.ts:276-348`)                           | Three messages, and one of them stops       |
| 10. Multi-device keys        | **AEGIS does not have this.** 5 steps show the plan (`topics.ts:438-480`)         | Shared sequence, always marked as a plan    |

## Correct these first

### A. On phones, the cards are too narrow

`lab.css:596-599` puts everything into one column below 44rem. But the rules for the direction of a message
(`lab.css:397-410`) are more specific, so they win and create extra columns. I measured this on a screen that is
390 pixels wide, where a card should have 358:

| Direction                 | Width of the cards |
| ------------------------- | ------------------ |
| No message                | 358 px             |
| Alice to server           | 346 px             |
| Alice to Bob              | 334 px             |
| Server and Bob, both ways | 145 to 244 px      |

So the cards also change their width from step to step. The fix is a selector that is at least as specific, inside
the same media query. No other correction makes a bigger difference on phones.

### B. "Deleted" is crossed out

A deleted key is shown as "Deleted", and below it "Deleted" again, with a line through it
(`lab.css:521-523`). A crossed-out "Deleted" can be read as "not deleted". This is the most important fact of
forward secrecy, so it has to be clear without motion. Either remove the line, or cross out the key itself: its
fingerprint, and not the word.

### C. The buttons move while you use them

The buttons are below the cards and the result (`Player.tsx:87-96`). When the result appears, "Next step" moves
down by 90 pixels on a wide screen, and by up to 196 in "Message suppression". On a phone, it moves by up to
318 pixels. From the caption to the buttons, one step needs up to 1,122 pixels there, and the screen has 844.

**Put the buttons above the caption.** Then they never move, and "Pause" can always be reached.

### D. The motion that exists tells the wrong story

The label of a message has a short animation today (`lab.css:420`, `:443-448`). In my first report I called it
good on wide screens. **I change this advice**, because I have now measured it:

- It moves 4rem and ends in the middle of the line. It does not start at the sender, and never reaches the receiver.
- The effect is already on Bob's card in the first frame, before the message has moved.
- "Previous step" plays it forwards again. It also plays with the keyboard, and once when the page opens,
  although nobody has started anything.
- On phones, it moves sideways between cards that are below each other.

### E. Three places where motion would teach something wrong

- **When a stolen key becomes useless.** `attacks.ts:923` says "After both have written again, copied keys are
  worthless", and `KeyRatchet.tsx:50-51` says "After a message each way". The Lab's own simulation shows something
  else: Bob answers, Alice writes, and the thief **can still read it**. The thief is locked out only after Bob's
  second answer (`attacks.ts:514-545`). `docs/THREAT_MODEL.md:132` says "a message in each direction", which is
  also too short.
- **Bob's answers are missing.** Steps 3 and 4 of that attack say that Bob answers, but only show Alice's message.
  A step can have only one message (`walkthrough.ts`, `move?`). The answer brings the healing, so it must be seen.
- **The two root keys never match on the screen.** The ratchet topic starts with "Both have the first secret", and
  then shows two different root keys. That is correct, because Alice has already taken the first turn
  (`packages/crypto/src/ratchet.ts:67-77`). But it needs one more sentence, or people will wait for a match.

## The shared sequence

### One step

| Part                         | Role     | Starts             | Duration    | Motion                                       |
| ---------------------------- | -------- | ------------------ | ----------- | -------------------------------------------- |
| Caption                      | Static   | 0 ms               | None        | Changes at once, so people can read it first |
| Changed rows of the sender   | Support  | 0 ms               | 180 ms      | Fade in, `--ease-out`                        |
| Message                      | **Lead** | 180 ms             | 700 ms      | From the middle of one card to the other     |
| Changed rows of the receiver | Support  | When it arrives    | 180 ms each | Fade in, 80 ms apart, at most 4              |
| Result                       | Support  | After the last row | 180 ms      | Fade in                                      |
| Cards, names, unchanged rows | Static   | None               | None        | They are the places. Places do not move      |

- **Curve of the message:** `cubic-bezier(0.77, 0, 0.175, 1)`. It moves from one place on the screen to another,
  so it starts and ends slowly. This curve would be a new token. Everything else uses `--ease-out`.
- **Alice to Bob goes through the server.** The message stops there for 250 ms, and then goes on for another 700 ms.
  A direct flight would hide that the server has every message in its hands. Of the 16 walkthroughs, 8 have such
  steps.
  In "Device compromise", the one in the middle is the thief, who records the message there.
- **A step takes about 1.3 seconds**, and about 2.3 through the server.
- **The space is there from the start.** Rows and the result are laid out at once, and only their opacity changes.
  So nothing jumps when they appear.
- **One exception:** in the last step of "Encryption and decryption", the server deletes its copy _after_ Bob
  confirms (`topics.ts:227`). There, the sender's row has to come last.

### Which kind of transition

| Kind                       | Use it for                                                               | Not for                               |
| -------------------------- | ------------------------------------------------------------------------ | ------------------------------------- |
| **Directional transition** | The message. The direction says who sends to whom                        | Changing the step, the topic or a tab |
| **Crossfade**              | A value that is replaced in the same row, such as a new root key, 180 ms | The caption. Two texts cannot be read |
| **Layout animation**       | Nothing. Reserve the space instead                                       | Growing cards, closing gaps           |
| **Stagger**                | Rows that follow from each other, and several messages                   | Two things that are compared          |

Two exceptions are important. The **safety numbers of Alice and Bob appear together**, because people should
compare them. And rows of deleted keys stay where they are, because "this was here" is the lesson.

### Play, pause, restart and steps

| Control                | What it does                                                                                       |
| ---------------------- | -------------------------------------------------------------------------------------------------- |
| **Play**               | Starts with the current step and goes on to the end. It never starts by itself                     |
| **Pause**              | Same button. It stops the message exactly where it is. "Play" goes on from there                   |
| **Next step**          | Plays one step. A second press does not wait: it shows the end of this step and starts the next    |
| **Previous step**      | Shows the finished step at once. Messages do not fly backwards, because that never happens         |
| **A mark in the list** | Shows that finished step at once. The current mark plays its step again                            |
| **Start again**        | Goes back to step 1, with the same keys and results. Choosing "protected" or not computes new ones |

- **Time to read:** the captions have 15 to 32 words. While playing, wait 300 ms for each word of the caption
  and the result, and at least 4 seconds. A whole walkthrough then takes roughly half a minute.
- "Play" stops when someone presses anything else in the player, opens another topic or leaves the browser tab.
- **Play waits for the real results.** They are computed before the first step is shown (`Player.tsx:21-32`).
  Motion must never start while "Making keys for new sample users" is on the screen, and never hide an error.
- **No speed setting and no timeline to drag.** Pause and single steps already solve this.

## The ten topics

All ten start in the same way: with "Play" or "Next step". They have all the controls above. Each table shows only
what is special. "Server" is the attacker in numbers 6 to 9.

### 1. Initial key agreement

| Step | Alice's view                            | The server's view                | Bob's view                                   |
| ---- | --------------------------------------- | -------------------------------- | -------------------------------------------- |
| 1, 2 | See number 2                            | See number 2                     | See number 2                                 |
| 3    | Fresh key, then "4, made into 1 secret" | Nothing happens                  | Nothing happens                              |
| 4    | "Secret: Made here" is already there    | "Public keys only", as they pass | Her 2 keys arrive, then secret, then deleted |
| 5    | Session name                            | "Secret: Unknown"                | The same session name                        |

- **What the motion explains:** only public keys travel. The secret appears on two cards, and **no message ever
  carries it**. So never draw a line, a key or a glow between the two secrets.
- **Stagger:** in step 3, the fresh key comes first, because the shared values are made from it. In step 4, "Deleted"
  is last, because Bob needs the key before.
- **Transition:** directional for public keys, and fades for what is made in place. In step 5, both session names
  appear together.
- **Controls:** pause helps most in step 4. Step 3 has no message, so it takes less than half a second.

### 2. Public-key exchange

| Step | Alice's view                                    | The server's view                             | Bob's view                             |
| ---- | ----------------------------------------------- | --------------------------------------------- | -------------------------------------- |
| 1    | Only her own identity key                       | 3 public keys arrive, one row after the other | "Private halves: Stay here", no motion |
| 2    | The 3 keys arrive, **then** "Signatures: Valid" | "One-time key: Given away", before they leave | Nothing. He can be offline             |

- **What the motion explains:** there are two trips, at different times. Bob does not have to be there for the
  second. The private halves are the one thing that never moves.
- **Defence:** "Valid" comes 200 ms after the last key, as its own beat: received is not the same as checked. It
  shows the real result of the check. For real contacts, I
  advised against a check mark that draws itself. This is only a word in a sample, and it says "Signatures".
- **Stagger:** the 3 keys, 80 ms apart, in the order identity key, weekly key, one-time key.
- **Transition:** directional, first from right to left, and then again from right to left.
- **Controls:** no walkthrough of its own. Number 1 starts with exactly these steps.

### 3. Message encryption and decryption

| Step | Alice's view                            | The server's view                     | Bob's view                                     |
| ---- | --------------------------------------- | ------------------------------------- | ---------------------------------------------- |
| 1    | Text, then the key for this message     | Nothing happens                       | Nothing happens                                |
| 2    | From, to, number                        | Nothing happens                       | Nothing happens                                |
| 3    | Encrypted text, tag, then "key deleted" | Nothing happens                       | Nothing happens                                |
| 4    | Keeps her text                          | Names and size, then unreadable bytes | Nothing happens                                |
| 5    | Keeps her text                          | Deletes its copy, after Bob confirms  | **Tag valid**, then the text, then key deleted |

- **What the motion explains:** in step 5, the check comes _before_ the text. That is the order in the code, and the
  reason why a changed message shows nothing.
- **Stagger:** the order is technical here, so use 150 ms between the rows of steps 3 and 5. This is more than the
  80 ms elsewhere, because people should be able to name the order afterwards.
- **Transition:** a crossfade when the text becomes unreadable bytes. **No scrambled letters.** That would suggest
  that letters turn into each other one by one, with something to watch in between. Nothing like that happens.
- **Controls:** steps 1 to 3 are best one by one. The server's names and size must not be faded out: it really
  sees them.

### 4. Double Ratchet state transitions

| Step          | Alice's view                            | The server's view | Bob's view                               |
| ------------- | --------------------------------------- | ----------------- | ---------------------------------------- |
| Alice writes  | Counter 1, then the message leaves      | It passes through | Counter 1, new root key, new ratchet key |
| She writes on | Counter 2                               | It passes through | Counter 2. **The keys do not move**      |
| Bob answers   | Received, new root key, new ratchet key | It passes through | Counter 1, before it leaves              |
| Alice answers | Counter 1                               | It passes through | Received, new root key, new ratchet key  |

- **What the motion explains:** there are two ratchets. A counter changes with every message. The keys change only
  when the direction changes, and **only on the side that receives**. The second step shows this best, because
  nothing but the counters moves.
- **Stagger:** on the receiving card, 120 ms apart: counter, root key, ratchet key.
- **Transition:** a crossfade of the fingerprint in its row, 180 ms, and then the word "New". No turning wheels: they
  can turn back, and a ratchet cannot. No counting digits either.
- **Controls:** the table under "Experiments" stays without motion. People press "Alice sends" many times there, and
  the yellow mark already shows what is new.

### 5. Forward secrecy

This topic needs one more step before "The thief copies Bob's keys". It can be computed with what the code already
does (`attacks.ts:455-458`): Bob reads the old message, and its key is deleted.

| Step              | Alice's view      | The thief's view                           | Bob's view                              |
| ----------------- | ----------------- | ------------------------------------------ | --------------------------------------- |
| New: Bob reads it | "Old: my address" | Records the encrypted message as it passes | Reads it, **then** its key is deleted   |
| The thief comes   | Nothing happens   | Keys arrive, then "Old message: Refused"   | "Keys: Copied". His keys stay there too |
| Later messages    | Writes            | Can read them, until Bob's second answer   | Answers, with a new key                 |

- **How the defence unfolds:** the thief gets everything from Bob's card, but the key for the old message is not in
  it. It was deleted **one step earlier**, and the row that says so is still visible. That gap in time is the whole idea.
- **Without protection**, the same trip ends with the old text on the thief's card. Use the same motion in both
  cases. Only the last row is different.
- **Stagger:** the thief's rows appear one after the other, over four steps. Never all at once.
- **Transition:** directional for the stolen keys. Label them "All keys of this chat", as now. **They are a word on a
  label, and never a value.**
- **Controls:** pause between theft and result. The step with Bob's answer needs two messages
  ([correction E](#e-three-places-where-motion-would-teach-something-wrong)).

### 6. Man-in-the-middle attack

| Step | Alice's view          | The server's view                             | Bob's view                     |
| ---- | --------------------- | --------------------------------------------- | ------------------------------ |
| 1    | Asks for Bob's keys   | The question ends here                        | Nothing. **It never arrives**  |
| 2    | Gets keys "named Bob" | Its own keys leave                            | Has false keys for Alice too   |
| 3    | Writes                | The message **ends** here, and it can read it | Nothing yet                    |
| 4    | Sees "Arrived"        | Encrypts it again. A new message leaves       | Reads the text. All looks well |
| 5    | Her number            | Still has the text                            | His number, at the same moment |

- **How the attack unfolds:** Alice's message must never pass through. It ends at the server, the text becomes
  readable there, and then a **second** message with another label starts. Two trips with a stop show "two
  conversations" better than any text.
- **How the defence unfolds:** both numbers appear together, stay for a moment, and then the result says that they
  differ. The server keeps the text it has read, in full colour. **Comparing exposes the attack, but it does not undo
  it**, and the motion must not suggest a rescue.
- **If nobody compares**, the numbers appear in the same way. They differ there too, and nobody looks.
- **Stagger:** none between the two numbers. 300 ms before the result.
- **Transition:** directional. No red line and no attacker who slides in: the server was there the whole time.
- **Controls:** stepping back from 4 to 3 is useful here, to see again where the first message ended.

### 7. Replay attack

| Step | Alice's view        | The server's view                        | Bob's view                                  |
| ---- | ------------------- | ---------------------------------------- | ------------------------------------------- |
| 1    | Wrote it once       | The message arrives, and it keeps a copy | Nothing yet                                 |
| 2    | Nothing happens     | The copy stays                           | Reads it, then the key is deleted           |
| 3    | **Nothing happens** | Sends the copy                           | "Second time: Refused". The first one stays |

- **How the attack unfolds:** the second trip has to look **exactly** like the first: same speed, same curve, same
  colour. Not one bit is different, so the picture must not give it away.
- **How the defence unfolds:** the message arrives normally. Then the row "Second time" appears, and then the result.
  It does not bounce off, shake or break. The key is simply gone.
- **Without protection**, the same trip ends with the same text a second time.
- **Stagger:** in step 2, the text, and then "Deleted" 200 ms later.
- **Transition:** directional, twice. The copy on the server's card does not move away, because a copy stays.
- **Controls:** playing step 3 again fits very well here. Repeating is the attack.

### 8. Message tampering

| Step | Alice's view         | The server's view         | Bob's view                               |
| ---- | -------------------- | ------------------------- | ---------------------------------------- |
| 1    | Writes "20 euros"    | Bytes that it cannot read | Nothing yet                              |
| 2    | Nothing happens      | "Changed: 1 byte"         | Nothing yet                              |
| 3    | Still has "20 euros" | Nothing happens           | "Refused", or the text with **90** euros |

- **How the attack unfolds:** step 2 has no message. Only one row on the server's card fades in. It should be small:
  one byte is enough.
- **How the defence unfolds:** "Refused" is the **first and only** thing that Bob sees. The changed text must never
  be visible, not even for one frame. The app does not decrypt first and hide it later.
- **Without protection**, Bob's text appears calmly, like any other. That it looks normal is the danger.
- **Stagger:** none. There is one row in each step.
- **Transition:** directional for the trip. In the experiment with the bytes (`Tampering.tsx:48-62`), the pressed byte
  changes at once. People press many of them, so motion would be in the way.
- **Controls:** switching between protected and not protected is the most useful one. Stay on the same step then.
  Today, it goes back to step 1 (`Player.tsx:41`).

### 9. Message suppression

| Step | Alice's view                | The server's view                        | Bob's view               |
| ---- | --------------------------- | ---------------------------------------- | ------------------------ |
| 1    | Writes 3 messages           | 3 messages arrive, one after the other   | Nothing yet              |
| 2    | Nothing happens             | Message 2 stays and fades. 1 and 3 go on | Messages 1 and 3 arrive  |
| 3    | Nothing happens             | Nothing happens                          | "Gap noticed: 1 message" |
| 4    | "Message 4 has not arrived" | Message 4 ends here                      | **Nothing moves at all** |

- **How the attack unfolds:** this is the only topic that needs three labels: 1, 2 and 3. Number 2 reaches the server
  and fades out there in 180 ms. The others go on.
- **How the defence unfolds:** the gap is noticed when message **3** arrives, and not when 2 is deleted. So nothing may
  change on Bob's card before that. The message does not come back.
- **Step 4 is the honest part.** Bob's card stays completely still, because he cannot know. Do not add a hint for the
  viewer there.
- **Stagger:** 150 ms between the messages, always in the order 1, 2, 3.
- **Transition:** directional for what arrives. A fade in place for what is lost.
- **Controls:** stop after step 3. Many people will think that it is solved, and step 4 shows that it is not.

### 10. Multi-device key distribution

**AEGIS does not have this.** No code runs behind these steps, and the page says so. While "Play" runs, the word
"Plan" has to be visible on the stage as well, because the notice above can scroll away.

| Step | First device                   | The server's view    | New device                       |
| ---- | ------------------------------ | -------------------- | -------------------------------- |
| 1    | Has the account                | Nothing happens      | Makes its own keys               |
| 2    | Learns them from the code      | "Sees: Nothing"      | Shows a code                     |
| 3    | Signs list number 2            | Stores the list      | Nothing happens                  |
| 4    | Gets its own copy              | Two encrypted copies | Gets its own copy                |
| 5    | Signs list number 3 without it | Stores the list      | "Removed", but keeps what it has |

- **What the motion explains:** in step 2, the code goes **past** the server and does not stop there. It goes from
  screen to camera. It is the only trip in the whole Lab without this stop. In step 4, one copy goes to each side.
- **How the defence unfolds:** the server can only pass on a list that is signed. A private key never travels.
- **Stagger:** the two copies in step 4 leave together. They are equal, and no device is first.
- **Transition:** directional. In step 5, the new device's old rows must not fade out: it keeps old messages.
- **Two things are missing today:** step 4 shows only one of the two copies, and the contact who writes has no card.
- **Something real is close to it:** in "Group changes", a message is encrypted once for each member, and that code
  runs (`topics.ts:531-538`). If you build only one of the two, take this one.

## Rejected

| Idea                                            | Why not                                                                 |
| ----------------------------------------------- | ----------------------------------------------------------------------- |
| Locks that close, shields, glowing keys         | They promise security, but explain nothing                              |
| Letters that turn into other letters            | Looks good, but shows encryption in a wrong way                         |
| Shaking, bouncing or exploding messages         | A refused message is only an error. Nothing was fought off              |
| Starting when the page opens or while scrolling | You asked for motion that people start themselves                       |
| Endless loops and moving dots on the lines      | Nobody can read next to them                                            |
| A different animation for each topic            | People would have to learn ten languages. One is enough                 |
| Sliding the whole stage from step to step       | Then sideways would mean two things: "next step" and "sent"             |
| Motion in the experiments                       | They answer at once, and people press them many times                   |
| Red for "attacker" from the start               | The people in the story do not know it either. The text already says it |

## Separate from real chats

- The Lab is a page of its own, and only makes sample users. ESLint forbids it to use the server, the storage and
  the files of the real app (`eslint.config.js:66-94`). **Keep this.**
- So the animation cannot use `ui/motion.ts`, and **should not**. It gets its own small file in `lab/`. The shared
  colours and durations come from the style sheet anyway.
- It only reads finished steps: names, texts and short fingerprints. It never gets a key, and never calls the crypto
  code. Then a mistake in the motion cannot change a result.
- The travelling message stays only in the Lab. Real chats, real security notices and the Security page must never
  look like this. The sentence "These are simulations, not reports of real attacks" stays at the top
  (`main.tsx:40-44`).

## Reduced motion, keyboard and phones

- **Reduced motion:** no travelling and no delays. Each step shows its finished picture, with the line, the arrow and
  the label, as today. "Play" still works, and goes from picture to picture.
- **Keyboard:** "Next step" shows the finished step at once, like everywhere else in AEGIS. **"Play" does show the
  motion**, because then someone has asked for it.
- **Screen readers:** the caption is read aloud already (`Player.tsx:80`). All rows are there from the start, so
  nothing is held back. "Play" would interrupt long texts, so it must never start by itself.
- **Phones:** no travelling. The cards are below each other, so a label would cross the text it belongs to. Put the
  label between the two cards, with an arrow that points down or up, and let it fade in. The order stays the same:
  sender, message, receiver, result.
- **Colour is never the only sign.** The words "New", "Gone", "Problem" and "OK" stay.

## How to build it

- **`animate()` of the browser**, without a library. It can pause and go on, which CSS alone does not do well.
- **One timeline for each step**, made from the data that is already there: the changed rows on the side of `from`,
  the message, the changed rows on the side of `to`, the result.
- **Two small additions to the data** (`walkthrough.ts`): more than one message in a step, and a mark for a message
  that is lost. Forward secrecy, suppression and multi-device need them.
- Only `transform` and `opacity` move. Measure the cards once, before a step starts.
- **Tests to add:** the effect is not visible before the message arrives. Pause stops it, and Play goes on. Pressing
  "Next step" quickly ends in the right step. Nothing moves when the page opens, or with reduced motion.

## Measured and not measured

**Measured** in Chrome, in a copy of the project:

- All 16 walkthroughs at 1280 and 390 pixels: width of the cards, and how far the buttons move.
- Today's animation: when it starts, and where it ends (862 pixels, while the middle of Bob's card is at 1066).
- **I tried the main idea** in step 2 of "Replay": 700 ms from card to card, then the rows. It ended exactly in the
  middle of Bob's card. When paused, it stood still, and Bob's row was still invisible. No frame was late, also with
  a processor that was 6 times slower. The page did not become wider, and there were no errors in the console.
- The 5 ratchet steps and the thief's 4 steps, printed from the real code. The views above follow them.
- Opening another topic takes 4 to 23 ms, including new keys. No loading animation is needed.

**Not measured:**

- The trip through the server with its stop, three messages at once, and the whole "Play" mode. Their times are
  suggestions.
- Whether 300 ms for each word is right. Please try it with someone who does not know the project.
- A real phone, Firefox, Safari and screen readers.

## Where to start

1. **Corrections A and B.** Done.
2. **Correction C and the shared sequence**, with "Next step" only. All 16 walkthroughs get better at once.
3. **"Play" and "Pause".**
4. **The texts of correction E**, and more than one message in a step. Then forward secrecy and suppression.

I would stop there. Multi-device is only a plan, so it should be last.
