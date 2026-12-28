# Real-world validation report

Part 12C, 27 December 2026, for the candidate `2.0.0-rc.1`.

**Result: the documented setup works on one computer. Nothing was tested in staging, on a phone, in Safari, with a screen reader, or by an independent reviewer.** There is no rented server and no domain, so what follows is a rehearsal of the staging deployment, not a staging deployment.

## What the labels mean

| Label                    | Meaning                                                                        | Tests here                           |
| ------------------------ | ------------------------------------------------------------------------------ | ------------------------------------ |
| **Tested locally**       | Done on one Windows 11 laptop, with Docker Desktop and Caddy's own certificate | All below, unless it says otherwise  |
| **Tested in staging**    | Done on a rented server with a real domain                                     | **None**                             |
| **Tested on hardware**   | Done with a physical device, not a simulated one                               | Microphone and camera of this laptop |
| **Tested by a reviewer** | Done by someone who did not build it                                           | **None**                             |

"Passed" means that it was done on this day and the result was seen. A test with a limit names the limit.

## The setup

A clean copy of the code, `.env` made from `.env.example`, and `compose.yaml`, `compose.https.yaml` and `compose.monitoring.yaml` as described in [DEPLOYMENT.md](DEPLOYMENT.md). The address was `https://aegis-stage.localhost`. All accounts and data were invented and are deleted.

## Server tests

All tested locally.

| #   | Test                  | Result                        | What was seen                                                                                                                                                                                                     |
| --- | --------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Fresh deployment      | Passed, **no server**         | Built and healthy from a clean copy. The computer was not clean: Docker and the base images were there                                                                                                            |
| 2   | HTTPS                 | Passed, **own certificate**   | HTTP goes to HTTPS with 308. HSTS and the strict content policy are sent. A certificate from Let's Encrypt was not tried                                                                                          |
| 3   | WebSocket over TLS    | Passed                        | Messages went both ways in Chrome, Edge, Firefox and WebKit. Without a login the answer is 401                                                                                                                    |
| 4   | Database persistence  | Passed                        | Accounts, chats and a waiting message were there after every restart, and after the container was replaced                                                                                                        |
| 5   | Backup creation       | Passed                        | By hand and with `deploy/backup.sh`, while the server ran. Cron was not tried                                                                                                                                     |
| 6   | Backup verification   | **Failed in part**            | A damaged database and a missing file are refused. **One changed byte in a stored file is not noticed** (SAFE-03, known)                                                                                          |
| 7   | Restoration           | Passed                        | Two people went on with their chat after going back to the backup, and new messages arrived in both directions                                                                                                    |
| 8   | Server restart        | Passed                        | Both could write again after 2.3 seconds                                                                                                                                                                          |
| 9   | Unexpected crash      | Passed                        | The process was killed with `kill -9` while 20 messages were being sent. Docker started it again, and each message arrived exactly once, within 4.3 seconds. The power of the computer was not cut                |
| 10  | Monitoring            | Passed                        | All 7 rules loaded, and the numbers for users, memory, disk, database and files arrived                                                                                                                           |
| 11  | Alerts                | Passed for 3 of 7             | `ServerDown` fired 90 seconds after a stop, with the real rule. `RequestsFail` and `DiskAlmostFull` fired on a small disk with shorter waiting times. **Nobody gets a message**, because there is no Alertmanager |
| 12  | Disk usage            | Passed, with findings         | On a disk of 12 MB that was filled completely, uploads failed with 500 and nothing broke. See findings 3 and 4                                                                                                    |
| 13  | Memory usage          | Passed, short                 | 31 MB before and 53 MB after 225 MB of uploads. The limit is 1 GB. No test over days                                                                                                                              |
| 14  | Rate limiting         | Passed                        | 27 of 40 quick logins were answered, then 429. An invented `X-Forwarded-For` for each one did not help. Uploads stop at 100 an hour                                                                               |
| 15  | Upload limits         | Passed                        | The largest allowed file was stored. One byte more gives 413, an empty one 400, and too much for one person 409                                                                                                   |
| 16  | Unauthorized requests | Passed                        | Without a login: 401 for logins, users, uploads and WebSocket. Another website: 403. Metrics and paths outside the page: 404 from outside. JSON that is too large is refused. The log had no username             |
| 17  | Upgrade from 1.0.0    | Passed                        | Two real Chrome profiles made accounts and chatted on the published 1.0.0. After the update they had their history, the message that had waited, and wrote in both directions                                     |
| 18  | Rollback              | **Works for the server only** | The copied database runs with 1.0.0 again. **A browser that has opened 2.0 then shows an empty page.** Its data is not lost: with 2.0 back, everything was there                                                  |

Alerts that never fired in this test: `MessagesSlow`, `DatabaseAlmostFull`, `FilesAlmostFull` and `ManyLoginsFail`.

## Browsers

| Browser                        | Label                          | Result                                                                                                                                                                        |
| ------------------------------ | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chrome 159                     | Tested locally                 | Passed: sign-up, chat, refresh, offline and back, over HTTPS. Whole suite: 196 of 196 passed                                                                                  |
| Edge 159                       | Tested locally                 | Passed: the same steps over HTTPS. The suite was not run in Edge                                                                                                              |
| Firefox (Playwright build)     | Tested locally                 | Passed: the same steps over HTTPS. Whole suite: 175 of 175 passed                                                                                                             |
| WebKit on Windows              | Tested locally, **not Safari** | Same steps: 5 of 6 runs passed. In the first, a message written offline had not arrived after 40 seconds (finding 6). Whole suite: **failed on this computer**, see finding 6 |
| Chrome in the size of a phone  | Tested locally, **no phone**   | Passed with simulated taps                                                                                                                                                    |
| Safari on a Mac                | **Unresolved**                 | No device                                                                                                                                                                     |
| Safari on an iPhone            | **Unresolved**                 | No device                                                                                                                                                                     |
| Chrome on Android              | **Unresolved**                 | No device                                                                                                                                                                     |
| Other mobile Chromium browsers | **Unresolved**                 | No device                                                                                                                                                                     |

## Hardware and app behaviour

| Test                      | Label                | Result                                                                                                                                                                                  |
| ------------------------- | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Microphone                | Tested on hardware   | A voice message was recorded with the laptop's microphone, sent over HTTPS, and played by the other side. No person listened to the quality                                             |
| Camera                    | Tested on hardware   | Chrome opened the laptop's camera, and the test of a video call passed with real devices allowed. Both sides were on this computer, and no person judged the picture                    |
| Calls between two devices | **Unresolved**       | Calls stay switched off until someone independent has reviewed them                                                                                                                     |
| Touch                     | **Unresolved**       | Only simulated taps                                                                                                                                                                     |
| Refresh                   | Tested locally       | Passed in all engines                                                                                                                                                                   |
| Offline and reconnect     | Tested locally       | Passed. With the server switched off, the app opened, showed the history, and sent the new message once when the server was back. A real change from Wi-Fi to mobile data was not tried |
| Installing the app        | Tested locally, part | Chrome finds nothing that prevents installing. **Nobody installed it on a device**                                                                                                      |
| Notification permission   | Tested locally, part | Nothing is asked by itself: the state stays "default". The answers "allow" and "block" were not given by hand, and no real push was delivered                                           |

## Accessibility

All tested locally in Chrome, by a script that used only the keyboard. **No person tested any of it.**

| Test                                | Result                                                                                                                                        |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Automatic checks (axe)              | No violation in the chat at 100, 200 and 400 %. The browser suite checks the other screens                                                    |
| Keyboard only                       | Passed: sign up, find someone, become contacts, write, open and close a dialog                                                                |
| Focus order                         | Passed, with finding 5. After closing a dialog, the focus is back on the button that opened it                                                |
| Dialogs                             | They have a name, are modal, and take the focus. **What a screen reader says was not heard**                                                  |
| Form errors                         | The error is an alert, belongs to its field, and the focus stays in the field. **Not heard**                                                  |
| Landmarks                           | One main area, one main heading, navigation and header areas. **Not heard**                                                                   |
| New messages                        | The messages are in a `log` area, which screen readers announce. **Not heard**                                                                |
| Reduced motion                      | Passed: for a new message and a dialog, only fades are left                                                                                   |
| Zoom of 200 and 400 %               | Passed as a window of 640 and 320 pixels: no sideways scrolling, and the message field stays visible. Zoom of the browser itself was not used |
| NVDA, Narrator, VoiceOver, TalkBack | **Unresolved.** Nobody used one                                                                                                               |

## Findings

No code of the app was changed in this part.

1. **A changed file in a backup is not noticed.** Known as SAFE-03, and seen here for real. It is mandatory for 2.0. **Fixed on 28 December 2026.**
2. **After going back to 1.0.0, browsers show an empty page.** The release notes warn about it, but 1.0.0 itself explains nothing. The server of 1.0.0 also **starts with a newer database without complaint**, although DEPLOYMENT.md said it would refuse. That sentence is corrected. Only versions after 1.0.0 refuse.
3. **With a full disk, `/health` still says "ok".** Nothing can be stored, but Docker sees a healthy server. Only the alerts show it. New, related to OPS-01. **Fixed on 28 December 2026,** and tried on a full disk in Docker.
4. **With a full disk, a message stays at "Sending" without a reason.** The app says "Connected". Nothing was lost: when there was room again, the message arrived once. The test reloaded the page if needed, so it does not prove that this happens without a reload. New. **Fixed on 28 December 2026:** the app says that the server cannot take it, and tries again.
5. **After signing up, the focus is on the page and not on a field.** With the keyboard, "Find someone by username" is 7 presses of Tab away. New, small. **Fixed on 28 December 2026.**
6. **The browser suite does not pass in WebKit on this computer.** 33 tests failed with three at a time, and 16 of them again when run alone. What was found out:
   - **It is not clearly a new fault.** 11 of the 16 also fail, at the same lines, with commit `711c88a`, which passes in WebKit on GitHub (Linux). One more fails in both. Two more fail in both now and then, but more often with the new code. The last two passed when they were repeated.
   - **WebKit is slow here.** A message is read after 2.9 to 5.6 seconds, in Chrome after 0.2 to 0.4. The tests wait 5 seconds. In this measurement every message arrived.
   - **The new code is a little slower for the first messages to a contact in WebKit:** 5.6 instead of 4.6 to 5.1 seconds, in only two runs each. In Chrome there is no difference.
   - Some of the failures are about the keyboard: this WebKit skips links when Tab is pressed.
   - **Open:** the work of Parts 11 to 12B has not run in WebKit on GitHub, because it is not pushed. Until it has, WebKit counts as not passed. The message that was missing after 40 seconds is not explained by the 5 seconds, and could not be repeated. **28 December 2026: it ran there and passed, at commit `f200d82`.** So the failures here come from this computer. The one message that was missing is still not explained.

## Unresolved

None of these passed. Each needs something that was not available.

| What                                                                          | Needed                         | How to do it                                                                                               |
| ----------------------------------------------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| Every server test in real staging, with Let's Encrypt, cron and a clean Linux | A rented server and a domain   | [TEST_SERVER_GUIDE.md](TEST_SERVER_GUIDE.md), then the table above from the top                            |
| A sudden loss of power, and memory over several days                          | The same server                | Switch it off at the provider while two people write. Look at `chat_memory_bytes` after a week             |
| Alerts that reach a person                                                    | An Alertmanager and a mailbox  | OPS-04                                                                                                     |
| The four alerts that never fired                                              | Nothing                        | Lower their limits for a test, as was done for the disk                                                    |
| iPhone, Android, Mac: chat, touch, keyboard on the screen, refresh, offline   | The devices                    | Open the staging address. A phone does not accept the certificate of this rehearsal                        |
| WebKit with the work of Parts 11 to 12B. **Done on 28 December 2026: passed** | A push to GitHub               | The job for WebKit has to pass                                                                             |
| Installing the app, allowing and blocking notifications, a real push          | The same devices               | Install from the browser menu, then switch notifications on in the settings. `PUSH` is off by default      |
| Screen readers                                                                | A person and NVDA or VoiceOver | Sign up, make a mistake in the name, write, receive a message, compare the safety number, close the dialog |
| Two people in a call on two networks                                          | The review of the calls first  | [CALLING_REVIEW_PACKAGE.md](CALLING_REVIEW_PACKAGE.md)                                                     |
| **An independent review**                                                     | A person who did not build it  | The same package, and the [threat model](THREAT_MODEL.md)                                                  |
