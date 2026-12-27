# Push notifications: implementation report

- **Date: 27 December 2026.** The [design](PUSH_NOTIFICATION_SECURITY.md) says who learns what, and why.
- **Switched off.** The operator has to turn it on (`PUSH=on`), and then each user, in each browser.
- **Not finished:** nobody has tried it on a real phone or in Safari, and nobody outside the project has reviewed it.

## What was asked, and what is there

| Asked for                           | State                                                                                                                             |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| New messages                        | Built. Messages in groups are a kind of their own                                                                                 |
| Incoming calls                      | Built. The push does not say that it is a call. Whoever opens AEGIS within 45 seconds can still answer. Calls themselves stay off |
| Contact requests                    | Built, also for "accepted"                                                                                                        |
| Group invitations                   | Built, together with messages in groups                                                                                           |
| Device linking                      | Built: linked and removed devices. Linking itself stays off                                                                       |
| Security alerts                     | **In part:** new devices, and an account moved to new keys. See "Known limits"                                                    |
| No text in a push                   | Built: a push is empty                                                                                                            |
| No private keys                     | None is involved. The program that shows the notification has none                                                                |
| Opaque identifiers, small payloads  | There is neither an ID nor a payload                                                                                              |
| Explicit permission, never silent   | Built: off until the user presses the switch, then the browser asks                                                               |
| Each kind can be switched off       | Built: five switches. The server then sends nothing for that kind                                                                 |
| Private previews                    | Built: always "There may be something new. Open AEGIS to look."                                                                   |
| Data comes through the normal login | Built: the push opens AEGIS, which logs in, fetches and decrypts as always                                                        |
| A push is no proof of delivery      | Built: "Sent" stays "Sent" until the app has saved the message                                                                    |

## Files

| Part                   | Files                                                                                                                                                                  |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Server                 | New: `push.ts`. Changed: `relay.ts`, `http-api.ts`, `store.ts`, `database.ts`, `config.ts`, `environment.ts`, `validation.ts`, `server.ts`, `backup.ts`                |
| App                    | New: `src/push.ts`, `src/client/push-kinds.ts`. Changed: `chat-client.ts`, `connection.ts`, `api.ts`, `schema.ts`, `Preferences.tsx`, `Settings.tsx`, `ChatScreen.tsx` |
| Program in the browser | `worker/sw.ts`: shows the notification and opens AEGIS                                                                                                                 |
| Tests                  | New: `apps/server/test/push.test.ts`, `apps/web/test/push.test.ts`, `apps/web/test/push-page.test.ts`, `apps/web/e2e/push.e2e.ts`                                      |

**No new dependency.** Node.js signs the pushes itself.

## Changes of the interface and the database

- **API:** `PUT` and `DELETE /api/push`, `pushKey` in the answer to a login, and an optional `about` in `send` ([API](API.md#pushes)).
- **Server database: version 7 to 8.** Two new tables, nothing old is changed. **Older servers cannot open it afterwards, so make a backup first.**
- **Browser database:** no new version, only three settings with defaults.
- **Message format and encryption:** unchanged. Older apps work with the new server, and new apps with a server that has pushes off. Messages from older apps wake nobody.

## What was tested

| Asked for              | What the test does                                                                                                                                                                                                   |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Permission granted     | The whole way in Chrome: switch on, close AEGIS, a message, one push, the notification, open AEGIS, the message is there                                                                                             |
| Permission denied      | The switch stays off, says why, and the server hears nothing                                                                                                                                                         |
| Permission revoked     | At the next start the switch is off and the address is deleted                                                                                                                                                       |
| Expired subscription   | 404 and 410 delete the address. **Also tried with Google's real service.** Not confirmed for 30 days: deleted. Older than 30 days: renewed                                                                           |
| Duplicate notification | Three pushes show the same notification under one name, so that only one is there. A second message sends no second push                                                                                             |
| Invalid payload        | A push with a name and a text, with broken JSON, and an empty one: always the same sentence                                                                                                                          |
| Offline device         | The message waits, also if the push service has a problem or cannot be reached. The next message tries again                                                                                                         |
| After logging out      | Logging out, locking, and ending a login from elsewhere: no push. After unlocking they come again                                                                                                                    |
| Several linked devices | Only the device that a copy is for. A new device warns the others, a removed one gets nothing more, and a recovery warns the old ones a last time                                                                    |
| Beyond the list        | The signature is checked with the public key. 14 forbidden addresses are refused. A flood of calls ends after five. No label from a server without pushes, none for receipts, reactions, edits and the end of a call |

**The browser's push service is made up in the automatic tests,** because test browsers have none. So it was tried once by hand with the real one: two Chrome profiles on Windows, a server on the same computer, Google's service. The empty push arrived after about half a second. After ending the subscription in the browser, Google reported it as gone, and the server deleted the address.

### Results on 27 December 2026, on one Windows laptop

| Run                                             | Passed       | Failed   | Note                                                                                                                        |
| ----------------------------------------------- | ------------ | -------- | --------------------------------------------------------------------------------------------------------------------------- |
| Unit tests                                      | 1,194        | 0        | 31 skipped                                                                                                                  |
| All browser tests, Chrome                       | 194          | 0        | Later, one accessibility test ran out of time in a partial run on battery. Alone, it passed                                 |
| All browser tests, Firefox                      | 173          | 0        | The others are skipped there, among them one of the five for pushes that needs Chrome                                       |
| WebKit: pushes, offline, drafts, chat, security | 29           | 5        | Four were faults of the tests or passed when repeated, one is the keyboard test below                                       |
| All browser tests, WebKit                       | Not all      | About 20 | **Not usable as a proof on this computer,** see below                                                                       |
| Old app with the new server, by hand            | Yes          | 0        | A build of `93dd97e`: messages arrive in both directions, also after the update, and nobody without pushes is told anything |
| Faults put in on purpose                        | 7 of 7 found | 0        | Labels, permission, renewing, and saving the address again                                                                  |

**WebKit on Windows:** 21 of its tests were repeated alone, with this version and with `93dd97e`, which had passed in WebKit on GitHub. Each version failed 14 of them, mostly the same ones, by running out of time or losing the keyboard focus. Two failed only because of the new worker, and are corrected. So the run on GitHub has to show the rest.

WebKit here is Playwright's build for Windows, not Safari.

## Found while building

- **A push service that never answers** would have blocked the switch for good. It now gives up after 30 seconds. A test for it failed first.
- **Four browser tests from before did not fit the program for offline use.** In WebKit, their made-up answers no longer reached the page. That came with [part 10B](PWA_IMPLEMENTATION_REPORT.md), whose report shows only a part of the WebKit tests. They now run without that program. A fifth locked AEGIS while it was still connecting, which Firefox reports as an error.
- **Chrome's own list of notifications on Windows** sometimes loses one after a moment. The tests therefore watch what the program shows.

## Security

- **The price of pushes is the label.** On a server with pushes, the server learns for each message whether it is a message, a group message, a request or a call, also from people who do not use pushes. The settings say so on such a server.
- **The maker of the browser learns when a device is told something.** The switch says so before anyone turns it on.
- **The server now contacts other computers,** for the first time. Only four known services, never an address of the user's choice.
- **Two decisions of the owner are left:** whether the label is worth it, and who reads the design from outside. Until then, leave `PUSH` off on a public server.

## Known limits

- **On iPhones, pushes only work in the installed app,** and that starts with an empty account. So people with an account in Safari cannot use them.
- **Some warnings cannot come as a push:** that a contact has new keys, which only the open app finds, and a login with your own keys, which looks like yours.
- **Muted chats count,** because the server does not know them.
- **A contact, or a stranger with a changed app, can cause up to five pushes** until you open AEGIS. Blocking ends it.
- **If a connection breaks without a word,** a push can be missing for up to a minute.
- **If AEGIS is locked without a connection,** the server does not hear of it, and still sends pushes until the next visit.
- Firefox, Edge and Safari use other push services. None of them was tried.

## Before a release

1. Decide about the label, and have the design read from outside.
2. Try it with a real Android phone and an installed app on an iPhone, also with the device switched off for an hour.
3. Make a backup before the first start of the new server.
