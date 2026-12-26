# Security Lab: completion report

Part 6B, 25 December 2026. The Lab (`/lab.html`) has 5 experiments, 8 attacks, 10 explanations and 10 key log scenarios. This report covers the 28 step-by-step
simulations. **They teach. They do not prove that AEGIS is secure, and nobody from outside has reviewed the project.**

## The Lab against its plan

The plan is section 4 of the [gap analysis](AEGIS_GAP_ANALYSIS.md) and the rows LAB-01 to LAB-05 of the [acceptance matrix](AEGIS_ACCEPTANCE_MATRIX.md).

| Asked for                                             | Before part 6B                                      | Now                                                                                    |
| ----------------------------------------------------- | --------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Forward secrecy as a sequence of its own              | One step inside "Device compromise"                 | "Forward secrecy", 7 steps                                                             |
| Device compromise from four sides                     | Sender, thief and receiver                          | Also the server, two messages in one step, a thief who comes back, and what Bob can do |
| Removing a device                                     | Missing                                             | "Removing a device", 7 steps, marked as switched off in AEGIS                          |
| Goal, action, defence, result, data, limits           | Result and limits, the rest scattered over the text | "The attack in short" below each attack. Limits under "What it does not solve"         |
| Restart, speed, progress, trying again after an error | Restart only in the key log                         | Everywhere                                                                             |
| Keyboard                                              | Buttons only, and the focus was lost sometimes      | Arrow keys, Home and End. The focus stays                                              |
| Phone                                                 | The buttons scrolled away                           | They stay at the top                                                                   |

## The eight attacks

"Real code" is code that the chat uses too. The last column is just as important: it says what is only acted out.

| Attack              | Real code                                          | With the protection                             | Without it                  | Only simulated                                                                |
| ------------------- | -------------------------------------------------- | ----------------------------------------------- | --------------------------- | ----------------------------------------------------------------------------- |
| Man in the middle   | Session start, ratchet, safety numbers             | Noticed                                         | Reads all                   | The server, and the call on which people compare                              |
| Replay              | Ratchet: a used key is deleted                     | Refused                                         | Counted twice               | An app that keeps its keys                                                    |
| Message tampering   | AES-GCM with its tag                               | Refused                                         | Amount changed              | Encryption without a tag                                                      |
| Message suppression | Message numbers under the tag                      | Gap is shown                                    | Not noticed                 | An app that does not count                                                    |
| Prekey exhaustion   | Session start with and without a one-time key      | Limited                                         | Message opens after a theft | The stock of keys and the limit. A test compares the number with the server's |
| Device compromise   | Ratchet, and a real copy of its state              | Old messages stay closed, and the chat recovers | All open                    | The theft itself                                                              |
| Group membership    | Signed group changes, and the app's rules for them | Forgery refused                                 | Mallory reads               | An app that believes the member list of the server                            |
| Malicious server    | Signed prekeys, both identity keys in the secret   | Refused                                         | Reads all                   | An app that does not check signatures                                         |

**Some attacks succeed even with the protection, and the Lab says so:** the server in "Man in the middle" reads what was written before people compare, the thief reads two messages after the theft and everything while a program stays on the
device, and the newest message can disappear without a trace.

## What the new sequences show

**Forward secrecy.** The chat starts, three messages use three keys, the direction changes and mixes in new random keys, and a thief copies the present state. The
recorded messages stay closed, except for one that is still on its way, because its key has to wait for it. Later the copy is worthless. In the last step, the thief stays on the device and
reads everything.

**Device compromise.** Every step shows Alice, the thief, Bob and the server. The server sees names and sizes, and learns nothing of the theft. The last step is honest
about AEGIS today: Bob can end other logins, but whoever has the keys can log in again. Only a new account on a clean device is a real end.

**Removing a device.** The lists are really signed and checked. A list that the stolen laptop signed, and an older genuine one, are both refused. The rule "the number must go
up" is written again in the Lab, because the app's own version needs the browser's database. The messages for each device are simplified to one ratchet for each. The laptop keeps what it already has.

## Animation and result

A simulation is computed completely before its first step appears. Animation, speed and reduced motion only change when something is visible. The browser test
"how it is played cannot change what comes out" compares the same run with the keyboard, in motion, with three quick presses, playing at double speed, paused, and after
"Restart". Every step showed the same text each time.

If a run fails, no result is shown, only the error and "Try again".

## Apart from real accounts

- ESLint forbids the Lab to import the key store, the connection or the app, and to use the network or storage.
- A unit test replaces the network and storage with traps while all 28 simulations run.
- A browser test creates a real account, runs all 28 in the same browser, and compares every table of its database before and after. Nothing changed, no database was opened, and only
  files of the Lab page were requested.

## Tests

| What                                                                 | Where                                                       |
| -------------------------------------------------------------------- | ----------------------------------------------------------- |
| Results of each simulation, both ways, repeated and at the same time | `apps/web/test/simulations.test.ts`, `key-log-lab.test.ts`  |
| Every simulation from the first to the last step, each on a new page | `apps/web/e2e/lab.e2e.ts`: "every simulation runs through…" |
| The points of the summary for each attack, both ways, and Restart    | "every attack is stopped with the protection…"              |
| Keyboard, focus, speed, errors, phone, real account                  | The last seven tests of the same file                       |

Eight rules were broken on purpose, for example "used keys are deleted" and "the list number must go up". Seven were noticed at once. The eighth, "Bob answers between two copies", was
not, so the test got a check for it, and now notices it too.

## Found on the way

- **Focus was lost** when "Previous step" or "Restart" switched itself off. Fixed.
- **An empty page** appeared if the browser could not make keys at the start. Now it says what is wrong.
- **A test for several devices failed once** in a full run. The app was right: Alice's first device had put the newer list back on the server before the other browser looked. The
  test now takes that device offline first.
- **The test of the speed control failed once** in a full browser run. It asked the page a moment too late, when a fast step was already over. It now presses and reads in one step. The Lab was not
  changed for it.
- No new security problem was found in the chat, and no code of the chat or the crypto package was changed in this part.

## Limits

- Not tried: a real phone, Safari and a screen reader. The phone tests use Chrome with a small touch screen.
- The reading time of "Play" is a guess, not measured with people. The speed control is the answer to that for now.
- "Watched" is forgotten when the page is reloaded, because the Lab stores nothing.
- Device linking stays an explanation without running code. Linking itself is switched off until someone from outside has reviewed it.
