# AEGIS final audit

> **28 December 2026:** This is the audit of phase 7, from 24 and 25 December. The later one is the [completion audit](AEGIS_FINAL_COMPLETION_AUDIT.md) of part 13.

The state on 24 December 2026, after the owner's phase 7. The authors of the code wrote this, so it is **not an independent audit**. Nobody outside the project has reviewed the
protocol or the code, and AEGIS should not be used for real secrets.

**In short:** the app is complete for one device per user, all tests pass on one Windows computer with Chrome, and it can be installed from a clean copy. The Docker setup
with HTTPS, backups and monitoring works on that computer too. Nobody has run it on a public server yet.

## Status on 25 December 2026

Everything below stays as it was written on 24 December. Since then:

- **The jobs on GitHub ran and pass,** with Firefox, WebKit, Docker, Prometheus and the scan of the image. The first run found faults, which were repaired. So the notes "not tried" in section 3, the
  risk "a new CI step fails" in section 8, and the first half of recommendation 1 in section 9 are settled. Protection of `main` is still off.
- **The numbers of tests grew** to 522 unit and integration tests and 80 browser tests. All passed on 25 December, and the browser test that failed once has not failed in that run.
- **The load test was repeated:** 351 messages a second, within the range in section 4.
- **New finding:** a security warning of the system names the contact, even if names are switched off. It is SAFE-01 in the [gap analysis](AEGIS_GAP_ANALYSIS.md), which lists every open point.

## 1. Completed features

| Area           | What works                                                                                                                                                         |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Encryption     | X3DH-style handshake, Double Ratchet with a new key for each message, safety numbers with QR code, a stop when keys change, weekly signed prekeys                  |
| Messaging      | Offline delivery, contact requests, blocking, groups of up to 20, replies, reactions, editing, deleting, forwarding, pinning, search, archive, mute, notifications |
| Files          | Encrypted photos, videos, sound and documents up to 25 MB, voice messages, messages that disappear                                                                 |
| On the device  | Optional passphrase with a lock, encrypted backup of chats, reports of missing messages                                                                            |
| Security pages | Security center with open warnings, timeline and report. Lab with demos, eight attacks and explanations                                                            |
| Operation      | Docker setup with HTTPS, migrations, backup and restore, limits, health check, logs without personal data, metrics, alert rules, CI                                |

Not built, although it was in the plan: several devices for each user, padding of text messages, and the key log in the lab.

## 2. Architecture overview

Browsers encrypt and decrypt. One Node.js server sends the page, stores public keys, and passes on ciphertext over a WebSocket. It uses SQLite and a folder for files that
were encrypted before the upload. Caddy adds HTTPS. [ARCHITECTURE.md](ARCHITECTURE.md) has the diagram, the parts and the decisions, also why there is no PostgreSQL or S3.

## 3. Test results

On Windows 11 with Node.js 24.22 and Chrome, on the final code:

| Check                                    | Result                                                      |
| ---------------------------------------- | ----------------------------------------------------------- |
| Unit and integration tests               | 517 passed, 17 skipped, 0 failed                            |
| Browser tests in Chrome                  | 60 passed in the last run. **One failed in the run before** |
| Types, ESLint, Prettier, build           | Passed                                                      |
| `npm audit`                              | 0 known vulnerabilities                                     |
| Search for secrets in files and history  | Nothing found                                               |
| Every screen at 320, 768 and 1280 pixels | No sideways scrolling, no control smaller than 24 pixels    |
| Pressing the buttons on every screen     | 34 pressed one by one, no script error, none without effect |

- **The failed browser test** ("contacts: ask, accept, see the profile, block and unblock") reached its limit of 30 seconds. Its record shows that Chrome needed 16 seconds to open an empty page for the accessibility check.
  It passed alone and in the last full run. The cause of the delay is not known. The computer's system disk was full at that time.
- **Skipped:** 16 tests that make no sense in the second run with a passphrase, and one that needs a Unix signal.
- **Not pressed** in that round: deleting the account, deleting a chat and blocking. The browser tests cover them. The buttons for single bytes in the lab get new names each time, so they were left
  to the lab's own tests.
- **New in this phase:** backup and restore, every migration, a second implementation of the protocol, Chrome with Node.js, six people writing at once while connections break, limits for guessing
  names, compressed files.

**A clean deployment** was tried: a copy of the repository's files in an empty folder, `npm ci`, build, and a second folder with only the production packages, as in the `Dockerfile`. Chrome used it over
HTTPS and WSS with a test certificate. The cookie was `__Host-`, `Secure`, `HttpOnly` and `SameSite=Strict`, and the account worked after a restore from a backup.

**The Docker setup** was tried on 24 December, with Chrome through Caddy, a backup, going back to it, a crash and an alert. It showed two mistakes, which are fixed:

- **The HTTPS setup did not start.** The chat container could take the address that is reserved for the proxy. Docker now gives out other addresses.
- **Prometheus lost the server after each restart of it,** because it used the network of that container. It now has a network of its own.

[DEPLOYMENT.md](DEPLOYMENT.md#what-was-tried) lists what was tried.

**Not tried:** the scan of the Docker image, the new jobs on GitHub, a real domain, Firefox, Safari, real phones, real microphones, and screen readers. CI has jobs for Docker, Prometheus,
Firefox and WebKit, which run after the next push.

## 4. Performance results

Intel i5-13420H, Windows 11, clients and server on the same computer. Real networks are slower.

| What                                                  | Result                                                                   |
| ----------------------------------------------------- | ------------------------------------------------------------------------ |
| 100 pairs writing without a pause, 200 connections    | 600 to 650 messages a second in the last runs, half within 153 to 168 ms |
| The same earlier on the same day                      | 326 to 370 a second. **The computer's own load changes this a lot**      |
| One pair on a quiet server                            | Half within 2.3 ms, 99 % within 5.7 ms                                   |
| The same with 1,000 other connections open            | Half within 2.3 ms, 99 % within 5.9 ms                                   |
| Opening 1,000 connections                             | 1.6 seconds, and 4.3 KB of JavaScript memory each on the server          |
| A file of 25 MB                                       | Upload 0.14 s, download 0.17 s, without encryption and network           |
| Hard stop, start, and 1,002 connected again           | 2.2 seconds, all 500 waiting messages arrived                            |
| Server memory after each of 6 × 1,000 new connections | 23.7 to 23.9 MB, no growth                                               |
| Page memory after 10 to 50 changes between screens    | 3.9 to 4.1 MB, with a steady number of elements and listeners            |
| JavaScript for the first visit                        | 124 KB, before 471 KB. The lab loads its own part only when opened       |

- **Improved:** reusing database queries gave about 10 % more messages (565 to 623 a second on average, three alternating runs each). Scripts are compressed at build time and kept by the browser.
- **Database queries:** SQLite's own plans were checked for all 50. Those that run for each message use an index. Full scans remain for cleaning up logins and challenges, and for counting, which the metrics do.
- **The limit is the disk:** every message is written safely before it is confirmed. A write-ahead log would be several times faster, but would keep copies of deleted messages, so it stays off.
- **Memory** was watched for a minute, not for days. The metrics would show slow growth.

## 5. Security review findings

Reviewed: login and permissions, input checks, limits, WebSocket, private keys, what the server gets, local storage, files, ending logins, dependencies, and secrets in code and logs.

**Fixed in this phase**

| Finding                                                                                                     | Severity | Now                                                             |
| ----------------------------------------------------------------------------------------------------------- | -------- | --------------------------------------------------------------- |
| Without an account, 30 names a minute could be tested through the login                                     | Low      | 60 names that do not exist in an hour, for each address         |
| If the running server crashed, its log contained the error's message, which could hold data                 | Low      | Only the kind of error and the place in the code                |
| There was no safe way to copy a running server. A plain copy would bring back ended logins and used prekeys | Medium   | The backup command removes logins and marks the prekeys as used |

**Looked at, without a new finding**

- **Private keys** are non-extractable and stay in IndexedDB. Tests search the server's database, files, logs and all requests for known text and private keys.
- **The server** takes the sender from the login, checks the origin of requests and connections, checks every field, and refuses unknown ones. Ending a login closes its connections.
- **Files** need a token, of which the server's database has only the hash. Another user gets the same answer as for a file that does not exist.
- **Logs and metrics** have no names, addresses, tokens or text.

**Still open.** The [threat model](THREAT_MODEL.md#known-weaknesses) lists all of them. The most important ones:

1. **You have to trust the page.** Whoever controls the server can send changed JavaScript that leaks messages. There is no technical protection against that.
2. **Swapped keys at the first contact** are found only by comparing safety numbers.
3. **The combination of protocols is the project's own.** It follows Signal's documents with P-256 and has [differences](PROTOCOL.md#differences-from-signals-x3dh) that nobody independent has checked.
4. **The server sees metadata,** and its backups hold it without encryption.
5. **Usernames can be guessed,** though slowly. The new limit has a price: in a network with one shared address, someone can stop others from logging in for up to an hour.
6. **Someone with many accounts can fill the server,** or use up the one-time prekeys of a user who is offline.

## 6. Known limitations

- One device for each account, and no way to move it. Losing the browser's data means losing the account.
- One server only. A restart interrupts everyone for some seconds, and limits start again from zero.
- Groups end at 20 people.
- Notifications work only while the page is open.
- Alerts are only shown in Prometheus. Sending them needs an Alertmanager.
- A slow connection, below about 85 KB a second, cannot upload the largest files, because the server ends a request after 5 minutes.
- On narrow screens, the list of chats is not marked as the main part of the page. Screen readers can still reach it by its name.
- Errors in browsers are not reported to anyone, on purpose.

## 7. Deployment instructions

For a demonstration on one computer: `docker compose up --build`, or `npm ci`, `npm run build` and `npm start`. Then open <http://localhost:3001>.

For a server: copy `.env.example` to `.env`, set `DOMAIN`, and run `docker compose up --build -d --wait`. [DEPLOYMENT.md](DEPLOYMENT.md) has every step, with backups, going back, updates and monitoring.

For showing the project to others, start with the Security Lab at `/lab.html`, then two windows from <http://localhost:5173/dev/two-users.html> with `npm run dev`, and the
[swapped keys](../README.md#see-what-happens-when-the-server-swaps-someones-keys).

## 8. Remaining risks

| Risk                                                               | How likely      | What to do                                                                    |
| ------------------------------------------------------------------ | --------------- | ----------------------------------------------------------------------------- |
| Someone uses AEGIS for real secrets                                | Possible        | Keep the warnings in the README, on the sign-up page and in every release     |
| A mistake in the protocol or its code that the authors did not see | Possible        | An independent review before any claim of security                            |
| A new CI step fails on GitHub at first                             | Possible        | Push, look at the run, and fix it before showing it                           |
| The disk of the server breaks                                      | Low, but costly | Copy the backups to another place, and practise going back                    |
| A vulnerability in a dependency or base image                      | Certain in time | Dependabot, `npm audit` and the image scan report them. Someone has to update |
| Browsers behave differently                                        | Possible        | The Firefox and WebKit jobs, then a real iPhone and Android phone             |

## 9. Future development recommendations

1. **Push, and make CI green.** Then turn on branch protection for `main`. Only the owner can do that.
2. **Try it on a real server** with a domain, including one restore from a backup.
3. **Test with real people:** a phone, Safari, and a screen reader.
4. **Ask for an independent review** of [PROTOCOL.md](PROTOCOL.md) and `packages/crypto`.
5. **Decide about several devices.** The [plan](AEGIS_MASTER_PLAN.md#the-gate-before-phase-7) compares libraries. An established one would be better than more of our own protocol.
6. **Smaller steps:** padding of text messages, the key log in the lab, and a build that others can repeat and compare.
7. **Only if one server is too small:** PostgreSQL, S3 and Redis, as described under [decisions](ARCHITECTURE.md#decisions).
