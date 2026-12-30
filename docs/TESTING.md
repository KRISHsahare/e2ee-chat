# Testing

```sh
npm run lint            # ESLint with the borders between the parts, and Prettier
npm run typecheck
npm test                # unit and integration tests, about a minute
npm run test:e2e        # builds, then browser tests in Chrome, about 2.5 minutes
npm run check:secrets   # files and the whole git history
npm audit
```

One file or test: `npx vitest run backup`, or in `apps/web` after a build: `npx playwright test messaging -g "block"`.

GitHub Actions runs all of this on every pull request, and the browser tests also in Firefox and WebKit.

## What is tested where

| Kind                  | Where                                                                                                                                   | What it shows                                                                                                                                                                                                                                        |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit                  | `packages/crypto/src/*.test.ts`                                                                                                         | Published test vectors for HKDF and AES-GCM, every changed bit is refused, the ratchet with lost and mixed-up messages                                                                                                                               |
| Interoperability      | `apps/server/test/interoperability.test.ts`                                                                                             | A second sender and receiver, written from the documents with other functions of Node.js, understand ours                                                                                                                                            |
|                       | `apps/server/test/vectors.test.ts`                                                                                                      | Fixed examples of every format in `packages/crypto/vectors.json`, worked out from the documents by a second program, and opened by our code                                                                                                          |
|                       | `apps/web/e2e/interoperability.e2e.ts`                                                                                                  | A browser and Node.js chat with each other. Their crypto comes from different projects                                                                                                                                                               |
| API                   | `apps/server/test/server.test.ts`, `account.test.ts`, `blocks.test.ts`                                                                  | Every endpoint, with wrong logins, origins and input                                                                                                                                                                                                 |
| WebSocket             | `server.test.ts`, `hardening.test.ts`                                                                                                   | Order, repeats, limits, dead connections, a login that ends                                                                                                                                                                                          |
| Migration             | `apps/server/test/database.test.ts`                                                                                                     | Every earlier version ends with the same tables as a new database, and keeps its users                                                                                                                                                               |
| Backup                | `apps/server/test/backup.test.ts`                                                                                                       | A backup of a busy server, going back, damaged backups, no logins inside                                                                                                                                                                             |
| Integration           | `apps/web/test/*.test.ts`                                                                                                               | The real client with the real server: messages, groups, files, timers, key changes, the passphrase                                                                                                                                                   |
| Many at once          | `apps/web/test/delivery.test.ts`                                                                                                        | Six people write to one while connections break, each text arrives once and in order. Chats go on after a restore                                                                                                                                    |
| Files                 | `attachment.test.ts`, `files.test.ts`, `apps/web/test/files.test.ts`                                                                    | Encryption, tokens, quotas, cut-off uploads                                                                                                                                                                                                          |
| What the server knows | `apps/web/test/chat-client.test.ts`, `messaging.test.ts`, `files.test.ts`                                                               | Known text and private keys are searched for in the database, files, logs and requests                                                                                                                                                               |
| Browser               | `apps/web/e2e`                                                                                                                          | Whole tasks in the real page, accessibility with axe, no sideways scrolling, the security policy, the lab                                                                                                                                            |
| Design                | `apps/web/test/design-tokens.test.ts`, `apps/web/e2e/design.e2e.ts`                                                                     | Contrast in both themes, dialogs, tooltips, and pictures of five views (only compared in Chrome on Windows, see the [design system](AEGIS_DESIGN_SYSTEM.md#7-tests))                                                                                 |
| Widths                | `apps/web/e2e/responsive.e2e.ts`                                                                                                        | 35 states of the screens at 320, 375, 430, 768, 1024, 1280, 1440 and 1920 px: nothing scrolls sideways, and every control is visible, uncovered and at least 24 px large. With `PICTURES=<folder>` it saves a picture of each                        |
| Workspace             | `apps/web/e2e/workspace.e2e.ts`                                                                                                         | Command palette, narrow column, the line for new messages, search, pictures one after another, first steps                                                                                                                                           |
| Search                | `apps/web/test/search.test.ts`, `apps/web/e2e/workspace.e2e.ts`                                                                         | People, kinds and times, ordinary sentences stay text, nothing is sent, old text is not hidden by many other results                                                                                                                                 |
| Unsent text           | `apps/web/test/drafts.test.ts`, `apps/web/e2e/drafts.e2e.ts`                                                                            | Reload, lock, encryption, disappearing messages, deleted chats, no space for a file, data of a newer version                                                                                                                                         |
| Pushes, on the server | `apps/server/test/push.test.ts`, `devices.test.ts`                                                                                      | Empty and correctly signed, kinds, limits, dead and forbidden addresses, logging out, several devices, backups                                                                                                                                       |
| Pushes, in the app    | `apps/web/test/push.test.ts`, `push-page.test.ts`, `apps/web/e2e/push.e2e.ts`                                                           | Labels, permission given, refused and taken back, renewing, false content, locking. The browser's push service is made up, and only Chrome runs the last file in full                                                                                |
| The kept page         | `apps/web/e2e/offline.e2e.ts`                                                                                                           | A server that is really stopped, hangs or is replaced: opening, sending once, new versions, updates in part, no space, taking it back, closing the browser, installing                                                                               |
| Journeys              | `apps/web/e2e/journeys.e2e.ts`                                                                                                          | What every operation owes the user: a sign that it works, a result, a way out of an error, a question before something is lost, and where the keyboard goes on. See the [report](AEGIS_USER_JOURNEY_REPORT.md)                                       |
| Linking a device      | `packages/crypto/src/linking.test.ts`, `apps/server/test/links.test.ts`, `apps/web/test/linking.test.ts`, `apps/web/e2e/linking.e2e.ts` | Both sides through the real server: used, old and wrong codes, wrong numbers, lost network, restarts, removal, false lists. The browser tests start a second server on port 3101, where linking is on. **The camera and the QR reader are imitated** |

The integration tests also run a second time with a passphrase set (project "web with a passphrase"). Those that make no sense there are skipped, and one test
of a Unix signal is skipped on Windows.

### Padding

| What                                                                  | Where                                                                        |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| The seven sizes, languages, emoji, random texts, the longest text     | `apps/web/test/padding.test.ts`                                              |
| Damaged padding from a faulty app, too large messages from the server | `apps/web/test/padding-damaged.test.ts`                                      |
| No kind of message is forgotten                                       | `apps/web/test/network.ts` checks the sizes after every test with the server |

### The simulations of the Lab

`apps/web/test/simulations.test.ts` checks how each one ends, and `apps/web/e2e/lab.e2e.ts` runs each one to its last step, and beside a real account. `lab-online.e2e.ts` builds the Lab for GitHub Pages and opens it as that host does. See the [completion report](SECURITY_LAB_COMPLETION_REPORT.md#tests).

### Key log in the Lab

`apps/web/test/key-log.test.ts` checks the trees and proofs with the published test vectors of Certificate Transparency, and `key-log-lab.test.ts` how each scenario ends. See [KEY_TRANSPARENCY_LAB.md](KEY_TRANSPARENCY_LAB.md#tests).

### Calls

They are switched off, and the browser tests use a third server on port 3102 and a small relay (`apps/web/e2e/relay.ts`) for them. They run in Chrome, Edge and Firefox. The WebKit of Playwright cannot make calls on Windows.

With another relay, for example [coturn](DEPLOYMENT.md#calls), set `TEST_RELAY_URLS` and `TEST_RELAY_SECRET`. Tests that break the relay are then left out.

| What                                                                        | Where                                                             |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Descriptions from the other side, also damaged ones                         | `apps/web/test/call-content.test.ts`                              |
| Every step of a call, wrong orders, both at once, all endings               | `apps/web/test/calls.test.ts`, with a pretend connection and time |
| Signals through the real server, changed keys, blocked, history             | `apps/web/test/call-client.test.ts`                               |
| Logins for the relay, settings                                              | `apps/server/test/calls.test.ts`                                  |
| Real sound and pictures, lost network, reload, attacks, what the relay sees | `apps/web/e2e/calls.e2e.ts`                                       |

### Several devices

They are switched off in the app, and tests switch them on. The browser tests use a second server on port 3101 for that.

| What                               | Where                                                                                                                             |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Format 4, lists, recovery          | `packages/crypto/src/message-v4.test.ts`, `device-list.test.ts`, `recovery.test.ts`                                               |
| The server                         | `apps/server/test/devices.test.ts`                                                                                                |
| The real client with the server    | `apps/web/test/multidevice-*.test.ts`: messaging, versions, groups, history, recovery, sync                                       |
| All older tests, with more devices | The project "web with several devices" runs the tests of messages, groups and files again on a server that allows several devices |
| In Chrome                          | `apps/web/e2e/devices.e2e.ts` and `linking.e2e.ts`                                                                                |

**The real old app** against the new one is not part of `npm test`, because it needs an old copy of the repository. In a second folder, check out commit `9f8f041`, and make its client import `packages/crypto/src/index.ts` of the same folder instead of `@e2ee-chat/crypto`. Then copy
`apps/web/test/old-app.manual.ts` to `old-app.test.ts` in the same folder, and in `apps/web`:

```powershell
$env:OLD_APP='file:///C:/old/apps/web/src/client'; npx vitest run --root . old-app
```

Remove the copy afterwards.

## Performance

Both start their own server and delete its data afterwards. Close other programs first.

```sh
npm run load-test -w @e2ee-chat/server -- 100 15
npm run measure -w @e2ee-chat/server
```

The load test shows how much the server can pass on. `measure` shows the delay on a quiet server, 1,000 connections, files, a hard stop, and whether memory grows. The latest results are in
the [final audit](AEGIS_FINAL_AUDIT.md#4-performance-results).

`npm run measure-padding -w @e2ee-chat/web` shows what padding costs in time and bytes. It takes some seconds and needs no server.

## Rules for new tests

- A fixed bug gets a test that fails without the fix. Take the fix out once to see it.
- Use the real client and server from `apps/web/test/network.ts` and `apps/server/test/client.ts`, not replacements.
- Wait for a result with `eventually` or `expect.poll`, not for a time.
- Browser tests share one server, so each test needs its own usernames. For the same reason `--repeat-each` does not work.

## Not covered

- Calls with real microphones and cameras, between two networks, and in Safari
- Safari on a real Mac or iPhone, real phones, real microphones and screen readers
- A real domain with a real certificate
- Large networks: all clients in the measurements run on the same computer as the server
- An independent security test
