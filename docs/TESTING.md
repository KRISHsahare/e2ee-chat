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

| Kind                  | Where                                                                     | What it shows                                                                                                                                                        |
| --------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit                  | `packages/crypto/src/*.test.ts`                                           | Published test vectors for HKDF and AES-GCM, every changed bit is refused, the ratchet with lost and mixed-up messages                                               |
| Interoperability      | `apps/server/test/interoperability.test.ts`                               | A second sender and receiver, written from the documents with other functions of Node.js, understand ours                                                            |
|                       | `apps/web/e2e/interoperability.e2e.ts`                                    | A browser and Node.js chat with each other. Their crypto comes from different projects                                                                               |
| API                   | `apps/server/test/server.test.ts`, `account.test.ts`, `blocks.test.ts`    | Every endpoint, with wrong logins, origins and input                                                                                                                 |
| WebSocket             | `server.test.ts`, `hardening.test.ts`                                     | Order, repeats, limits, dead connections, a login that ends                                                                                                          |
| Migration             | `apps/server/test/database.test.ts`                                       | Every earlier version ends with the same tables as a new database, and keeps its users                                                                               |
| Backup                | `apps/server/test/backup.test.ts`                                         | A backup of a busy server, going back, damaged backups, no logins inside                                                                                             |
| Integration           | `apps/web/test/*.test.ts`                                                 | The real client with the real server: messages, groups, files, timers, key changes, the passphrase                                                                   |
| Many at once          | `apps/web/test/delivery.test.ts`                                          | Six people write to one while connections break, each text arrives once and in order. Chats go on after a restore                                                    |
| Files                 | `attachment.test.ts`, `files.test.ts`, `apps/web/test/files.test.ts`      | Encryption, tokens, quotas, cut-off uploads                                                                                                                          |
| What the server knows | `apps/web/test/chat-client.test.ts`, `messaging.test.ts`, `files.test.ts` | Known text and private keys are searched for in the database, files, logs and requests                                                                               |
| Browser               | `apps/web/e2e`                                                            | Whole tasks in the real page, accessibility with axe, no sideways scrolling, the security policy, the lab                                                            |
| Design                | `apps/web/test/design-tokens.test.ts`, `apps/web/e2e/design.e2e.ts`       | Contrast in both themes, dialogs, tooltips, and pictures of five views (only compared in Chrome on Windows, see the [design system](AEGIS_DESIGN_SYSTEM.md#7-tests)) |

The integration tests also run a second time with a passphrase set (project "web with a passphrase"). Those that make no sense there are skipped, and one test
of a Unix signal is skipped on Windows.

### Several devices

An account lives in one browser, so there is no test of one account on several devices. What exists is tested: several users at once, several tabs, several logins of one account, and
taking over from another tab.

## Performance

Both start their own server and delete its data afterwards. Close other programs first.

```sh
npm run load-test -w @e2ee-chat/server -- 100 15
npm run measure -w @e2ee-chat/server
```

The load test shows how much the server can pass on. `measure` shows the delay on a quiet server, 1,000 connections, files, a hard stop, and whether memory grows. The latest results are in
the [final audit](AEGIS_FINAL_AUDIT.md#4-performance-results).

## Rules for new tests

- A fixed bug gets a test that fails without the fix. Take the fix out once to see it.
- Use the real client and server from `apps/web/test/network.ts` and `apps/server/test/client.ts`, not replacements.
- Wait for a result with `eventually` or `expect.poll`, not for a time.
- Browser tests share one server, so each test needs its own usernames. For the same reason `--repeat-each` does not work.

## Not covered

- Safari on a real Mac or iPhone, real phones, real microphones and screen readers
- A real domain with a real certificate
- Large networks: all clients in the measurements run on the same computer as the server
- An independent security test
