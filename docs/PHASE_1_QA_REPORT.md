# Phase 1 QA report

Audit of the redesigned app, 23 December 2026. It covers commit `bb3bbf3` plus the fixes listed
here.

**Result: passed, for desktop Chrome and simulated phones.** Sign-up, login, messaging and live
updates worked throughout. The audit found nine defects, five of them caused by the redesign. All
nine are fixed. No mock data and no security regression was found. Other browsers, real phones and
screen readers were not tested.

## How it was tested

- Every redesigned component was read, and every button, link, form and input traced to its handler.
- The production build ran against the real server, with several users in separate browser profiles.
- Seven screens (start, chat, details, settings, unknown user, and two dialogs) were measured at
  seven sizes from 1440×900 to 320×568, including a phone on its side, with 32-letter usernames.
  Sign-up and the Security Lab were measured at the same sizes.
- Failures were forced: server stopped, server errors, full disk, unreadable or blocked storage,
  blocked clipboard, deleted login cookie.
- Defects were compared with the build from before phase 1, to separate regressions from older ones.

## Working functionality

| Area         | Checked                                                                                                          |
| ------------ | ---------------------------------------------------------------------------------------------------------------- |
| Accounts     | Sign-up, taken name, retry after a server error, login after reload, new login when the cookie is gone, deletion |
| Messaging    | Both directions, delivery states, failed messages and sending again, unread counts, drafts, earlier messages     |
| Live updates | A sent message appeared for the other user in 126 to 155 ms on one computer, test overhead included              |
| Reconnecting | With the server stopped, both sides show "Offline" and messages wait. After a restart each arrived once          |
| Tabs         | A second tab asks before taking over, and the first one stops                                                    |
| Keys         | Safety number, verifying, undoing it, and blocking after a key change                                            |
| Navigation   | Back, forward, reload on every screen, and invalid addresses, which show the start screen                        |
| Settings     | Theme, copying the username, deleting the account                                                                |
| Security Lab | All demos, without contacting the API or storing anything                                                        |

## Broken functionality

All of these are fixed. Unless noted, a browser test now covers them.

**Caused by phase 1**

1. A long username of your own widened the sidebar, so the page covered the Find button and it could
   not be clicked.
2. Long names were cut off in dialogs and in the chat header.
3. On phones, a new message was not announced to screen readers while the details covered the chat.
4. After deleting a chat, the keyboard focus was lost.
5. If deleting a chat failed, nothing was shown.

**Older than phase 1**

6. Marking as verified, undoing it, accepting new keys and sending again also failed silently. A
   message now says that the change was not saved. The test covers marking as verified and deleting;
   the others share the same code.
7. If stored chats could not be read, the app kept loading forever. If the account could not be
   deleted, nothing was shown. Both now lead to an explanation with a Reload button.
8. A browser that blocks all storage showed a blank page.
9. With a 32-letter name, the page scrolled sideways by 83 px on a 320 px screen.

One unused CSS class was also removed.

## Mock functionality

None. Every control does what it says, and all data comes from the server or this browser's storage.
Two things may look like mock data but are intended:

- The sign-up page shows one fixed example of an encrypted message, labelled as an example.
- The Security Lab uses its own sample users, with the app's real cryptography, apart from real
  accounts.

## Security regressions

None found. This is a check of the changes, not an independent security audit.

- Phase 1 and this audit changed no file in `packages/crypto` or `apps/server`.
- The Content Security Policy and Trusted Types are unchanged and active in the build.
- The interface changes add no raw HTML, no `eval`, no key export and no new network calls or
  stored data.
- New error logging writes only the error object to the browser's own console.
- The existing tests still confirm non-exportable private keys, ciphertext only on the server, and
  logs without message bodies, usernames or session tokens.
- `npm audit` reports no known vulnerabilities. The secrets check passes.

AEGIS remains educational and unaudited. Its known limits have not changed.

## UI/UX issues

Open, none of them blocking:

- Byte buttons in the Security Lab are 40 px high. The app's own target is 44 px.
- At 320 px, a 32-letter name makes the text under the chat title several lines long.
- If the server no longer knows the account, an open chat on a phone shows this only in the status
  pill. The full explanation is in the chat list. This comes from reading the code.
- While a username search runs, the Find button does not change visibly.
- The developer-only page `dev/two-users.html` has no icon, which causes one 404 in the console.

## Test results

| Check                            | Result                                                          |
| -------------------------------- | --------------------------------------------------------------- |
| Lint and formatting              | Passed                                                          |
| Type check                       | Passed                                                          |
| Unit and integration tests       | 178 passed, 0 failed                                            |
| Browser tests                    | 32 passed, 0 failed (27 before the audit)                       |
| Production build                 | Passed                                                          |
| Secrets check                    | Passed                                                          |
| Accessibility rules (axe)        | Passed on every screen, in light and dark, on desktop and phone |
| Console and network in the build | Clean, except for errors that were forced                       |

The browser tests include one for each of the new error screens. No existing test was removed or
weakened.

## Remaining tasks

1. Test in Firefox and Safari. Only Chrome was used.
2. Test on a real iPhone and Android phone, above all the on-screen keyboard. Phones were simulated.
3. Test with a real screen reader. Only automatic rules, focus and announcements were checked.
4. Test over HTTPS on a real host. Everything ran on one computer, without network delay.
5. Decide on the open UI/UX issues above.

These do not block phase 2, but 1 to 4 should be done before anyone else is invited to use the app.
