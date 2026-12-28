# AEGIS: final test report

Part 13, 28 December 2026, on a laptop with Windows 11, Node 24.22 and an Intel i5-13420H. The code is commit `f200d82` with the uncommitted work of parts 12D and 13.

**Only what really ran on that day is here.** What ran elsewhere says so. A skipped test is not a passed one.

## Commands

They ran in a clean copy of the project, in a folder of its own.

| Command                                                          | Result                                                                                                                                                                    |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm ci`                                                         | Passed                                                                                                                                                                    |
| `npm run lint`                                                   | Passed: ESLint and the formatting                                                                                                                                         |
| `npm run typecheck`                                              | Passed                                                                                                                                                                    |
| `npm test`                                                       | **1,249 passed, 31 skipped, 0 failed**                                                                                                                                    |
| `npm run build`                                                  | Passed                                                                                                                                                                    |
| `npm run check:secrets`                                          | Passed, also for the history of Git                                                                                                                                       |
| `npm audit`                                                      | 0 known vulnerabilities                                                                                                                                                   |
| `npm run test:e2e`, Chrome                                       | **201 passed, 0 failed** in the end, 198 of them in one run. See below                                                                                                    |
| The same in Firefox                                              | **180 passed, 21 skipped, 0 failed.** Most of the skipped ones need the microphone, which only Chrome can pretend to have                                                 |
| The client of 1.0.0 with the new server (not part of `npm test`) | 9 passed                                                                                                                                                                  |
| The same browser tests in WebKit                                 | **Not run here for the new changes.** On GitHub it passed for `fc4305c`, which has all of them ([run](https://github.com/KRISHsahare/e2ee-chat/actions/runs/52254941244)) |

Of the 31 skipped tests, most make no sense in the second run, where the whole client is tested again with a passphrase or with several devices. One needs a signal that Windows does not have.

`npm run test:e2e` builds and then runs Playwright. Here both were done one after the other in a second copy, with three tests at a time.

**About Chrome:** in the full run, one of 198 tests failed. The new test used a name that another test had already registered. With another name it passed. Three tests were added after that run and passed too. The code of the app has not changed since the full run.

**About an earlier run:** five browser tests failed while Docker was running beside them. Two were wrong after the changes and were corrected. One was the name above. The other two passed when they were repeated without Docker.

## Faults found by tests that failed first

Eleven new unit tests and five new browser tests were written, and three older ones check more.

- Nearly all were seen to fail for the expected reason before the fix.
- The test about a server without room was written after the fix. So the fix was taken out again in a copy, in three places, and the test noticed each time. The same was done for F-01 and F-03.
- The test about old backups without hashes, the browser test about the server without room, and the three about unused controls were never seen to fail. They protect what works.

| Test                                                | Before                                                                        |
| --------------------------------------------------- | ----------------------------------------------------------------------------- |
| `order.test.ts`, three tests                        | An old profile, an old pin and a lifted block came back                       |
| `backup.test.ts`: one changed byte                  | The database was only refused by luck, a file not at all                      |
| `backup.test.ts`: an interrupted backup             | The next one with the same name failed                                        |
| `hardening.test.ts`: locked database, full disk     | Health said "ok"                                                              |
| `hardening.test.ts` and `delivery.test.ts`: no room | The answer did not say which message it was about, and the app gave no reason |
| `server.test.ts`: script with "?"                   | The browser got something it could not read                                   |
| `media.test.tsx`                                    | The name was in the notification                                              |
| `journeys.e2e.ts`, two tests                        | New: the reason is shown, and the keyboard starts in the search               |

## Docker

By hand on this computer, with Docker Desktop. Accounts were invented, and everything was deleted afterwards.

| Test                                               | Result                                                                                                   |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Build the image and start it                       | Passed, healthy                                                                                          |
| Sign up, back up, sign up a second person, restore | Passed: the first name is taken (409), the second is free again (201)                                    |
| Change one byte in the backup                      | Refused. `sha256sum -c` finds it too                                                                     |
| Fill a disk of 6 MB completely                     | Health went from 200 to 503, and back to 200 when there was room                                         |
| `deploy/backup.sh` with old leftovers              | Removes an unfinished backup of its own that is older than a day, and leaves a new one and other folders |
| Scan of the image                                  | **Only on GitHub,** passed for `f200d82`                                                                 |
| HTTPS and monitoring                               | Not repeated. They passed on [27 December](REAL_WORLD_VALIDATION_REPORT.md)                              |

**A mistake in the test itself:** in the first try every sign-up got 403, because the test used another port, which the server does not allow. It was repeated with the right setting.

## Speed

Everything ran on the same laptop, so real networks are slower.

| What                                        | 28 December                               | Earlier                                                                                                                                                                      |
| ------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 100 pairs writing without a pause           | 254 messages a second, half within 406 ms | 326 to 650 a second. Slower, but **not because of the new code:** in three alternating runs each, the server from before did 257 to 288 a second, and the new one 258 to 294 |
| One pair on a quiet server                  | Half within 3.0 ms, 99 % within 7.3 ms    | 2.3 and 5.7 ms                                                                                                                                                               |
| The same with 1,000 other connections       | Half within 2.6 ms, 99 % within 6.8 ms    | 2.3 and 5.9 ms                                                                                                                                                               |
| Opening 1,000 connections                   | 1.9 s                                     | 1.6 s                                                                                                                                                                        |
| A file of 25 MB                             | 0.15 s up, 0.16 s down                    | 0.14 and 0.17 s                                                                                                                                                              |
| Hard stop, start, and 1,002 connected again | 2.6 s, all 500 waiting messages arrived   | 2.2 s                                                                                                                                                                        |
| Memory after 6 times 1,000 connections      | 24.1 to 24.2 MB, no growth                | 23.7 to 23.9 MB                                                                                                                                                              |

### A very long chat

A chat with 5,000 messages in Chrome, with more and more of them on the page at once (UX-02):

| Messages on the page | Opens in | A key press shows after (half, longest) | A sent message shows after |
| -------------------- | -------- | --------------------------------------- | -------------------------- |
| 100, as usual        | 0.5 s    | 17 and 21 ms                            | 0.3 s                      |
| 1,000                | 0.6 s    | 23 and 92 ms                            | 0.3 s                      |
| 2,000                | 0.9 s    | 36 and 102 ms                           | 0.5 s                      |
| 4,950                | 1.5 s    | 66 and 295 ms                           | 0.9 s                      |

**The limit: up to 2,000 messages feel quick. At 5,000, typing is noticeably slower, but the page never stops for more than 0.1 s.** More were not tried. The page shows 100 at first. It shows many only after "Show earlier messages" many times, or after opening a very old search result. A phone is slower.

**A false alarm:** the first measurement showed stops of up to 10 seconds. A profile showed that the test tool itself caused them, by looking through all labels on the page.

### A large backup

A database of 1 GB, a backup in a second process, and one message after another meanwhile (OPS-02).

**The requirement fails.** The backup took 6.8 seconds. In that time the server could not store messages and closed the connection once. One message waited 5 seconds, until the sender had connected again. All 50 messages were stored in the end. The app does the same by itself.

## Interface

Every screen is opened by the browser tests with real accounts, at eight widths from 320 to 1,920 pixels, in the light and the dark theme. Automatic checks (axe) and a check for sideways scrolling ran at about 100 places.

| Point                                  | Result                                                                                                                                                                                                                                                                                                      |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Screens, routes, dialogs, menus, forms | Opened and used in Chrome and Firefox. Each has states for empty, loading and error where they can happen                                                                                                                                                                                                   |
| Buttons and fields                     | A script noted every control that was shown and every one that was used in the whole suite. **About 25 had never been pressed by a browser test,** for example "Leave group", "Unpin", "Change passphrase" and most switches in the settings. New tests press them and check the effect. All of them worked |
| Still not pressed by a test            | "Call back" and "Accept without my camera" (calls are off), "It is different" and "Start again" (linking is off), "Go to logins", "Previous picture" with the mouse, and some small ones in the Lab                                                                                                         |
| Keyboard                               | Sign up, find someone, write and use dialogs without a mouse                                                                                                                                                                                                                                                |
| Less motion                            | Only fades are left                                                                                                                                                                                                                                                                                         |
| Screen reader                          | Names, roles and announcements are checked by a program. **Nobody has listened**                                                                                                                                                                                                                            |

## On GitHub, for commit `f200d82`

All jobs passed: Chrome, Firefox, WebKit, CodeQL, packages and secrets, and Docker with the scan of the image. The changes of parts 12D and 13 ran there as `c561adb`. There all jobs passed but WebKit, also Docker with the [new restore check](https://github.com/KRISHsahare/e2ee-chat/actions/runs/52251893397/job/161584869359). **The job for WebKit was stopped after 20 minutes, before any test:** the packages for it arrived too slowly. The next run, `fc4305c`, has the same code, and [all jobs passed](https://github.com/KRISHsahare/e2ee-chat/actions/runs/52254941244).

**After that, one of 164 tests failed in WebKit** ([run](https://github.com/KRISHsahare/e2ee-chat/actions/runs/52264861743)), although only documents had changed. The recording shows that a text typed by the test was gone from the message box a few milliseconds later. Nothing had been sent, so no message was lost. **The cause is not proven.** About 2,400 tries in WebKit on Windows, also while the page changed all the time, did not repeat it, but GitHub uses WebKit on Linux. The tests now look at what was typed. If the page got the text and lost it, or if the box lost the focus, they fail and say so. Only if WebKit never gave the text to the page is it typed again, and the log says that.

With this check, the whole suite ran again in Chrome on this computer: **199 passed and 2 failed,** both in the calls, which are switched off. One waited too long for the microphone, and the other for sound after a changed network. The first also failed again without the new check, when two tests ran at a time. Both passed one at a time. So they depend on how busy this computer is, but we did not find out more.

## Not tested

- Safari, real phones, a real push, screen readers, and people
- A public server with a real certificate
- Two computers in one call
