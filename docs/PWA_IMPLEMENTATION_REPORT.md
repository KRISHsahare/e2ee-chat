# AEGIS as an installed app: implementation report

- **Date: 27 December 2026.** It covers steps 1 to 3 of the approved [plan](PWA_ARCHITECTURE.md).
- **Not finished: step 4.** Nobody has tried it on a real iPhone, Android phone or Mac, and nobody outside the project has reviewed it.

## What was asked, and what is there

| #   | Asked for                 | State                                                                                                                                                                            | Where                                          |
| --- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| 1   | Web app manifest          | Built                                                                                                                                                                            | `apps/web/public/manifest.webmanifest`         |
| 2   | App icons                 | Built: 192, 512, 512 for round shapes, 180 for iPhones. Made once from `favicon.svg`                                                                                             | `apps/web/public/`                             |
| 3   | Install prompts           | Built: a button in the settings where the browser allows it (Chrome, Edge), otherwise a text that says where to find it. A note on iPhones and iPads. Nothing asks by itself     | `ui/InstallSettings.tsx`, `ui/install.ts`      |
| 4   | Service worker            | Built, about 100 lines, no dependency                                                                                                                                            | `apps/web/worker/sw.ts`                        |
| 5   | Static asset caching      | Built, from a fixed list of public files                                                                                                                                         | The same                                       |
| 6   | Offline application shell | Built. It is the app itself, and the Security Lab                                                                                                                                | The same                                       |
| 7   | Connection indicator      | Existed. Messages also say "Waiting for a connection" since step 1                                                                                                               | `ui/ConnectionStatus.tsx`, `ui/Message.tsx`    |
| 8   | Offline drafts            | Built in step 1                                                                                                                                                                  | `client/chat-client.ts`, `client/key-store.ts` |
| 9   | Attachment queue          | Existed. Files wait encrypted, also after a restart. Now tested with a stopped server                                                                                            | `client/chat-client.ts`                        |
| 10  | Retry system              | Existed: 1 second, doubling up to 30, and at once when the network is back                                                                                                       | `client/connection.ts`                         |
| 11  | Cache updates             | Built: all files of a version or none, and only the newest version is kept                                                                                                       | `apps/web/worker/sw.ts`                        |
| 12  | Safe update notifications | Built: "There is a new version of AEGIS. This one still works.", with "Reload" and "Later". Unsent text is saved first. It never reloads by itself, and stays away during a call | `ui/ChatScreen.tsx`, `apps/web/src/offline.ts` |
| –   | Emergency version         | Built, because a worker stays on the devices. `OFFLINE_PAGES=off` removes it                                                                                                     | `apps/web/worker/sw-off.ts`, `http-api.ts`     |

**Background sync is not used.** It exists only in Chrome and Edge, and the worker would need the keys. Messages are sent while AEGIS is open.

## The rules for offline use

| Rule                                              | How it is kept                                                                                                                                                           |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Chats only through the encrypted local storage    | The worker has no code for the database, and ESLint forbids it. Chats come from IndexedDB, as before. With a passphrase, only the lock screen opens                      |
| No plaintext and no secrets in the worker's cache | A fixed list of public files. A test uses the app, then lists the cache and searches it for a message, a file name and the usernames. `/api` and `/ws` are never touched |
| Drafts survive reloads                            | Yes, except in chats with disappearing messages, where they stay in memory only                                                                                          |
| What is not sent is visible                       | "Waiting for a connection" or a clock at each message, and the state of the connection                                                                                   |
| Trying again makes no copies                      | The same message is repeated with the same ID, and the other side drops a copy. An upload whose answer was lost is repeated with the same file                           |
| Coming back is safe                               | Order is kept, and the message is encrypted when it is sent                                                                                                              |

## What was tested

The server was really stopped or replaced, not only simulated. Tests without a file name are in `apps/web/e2e/offline.e2e.ts`.

| Asked for                    | What the test does                                                                                                                                                                                        |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Initial online install       | A visitor gets no worker. After signing up, exactly the listed files are kept, with the page rules of the server. Deleting the account removes them                                                       |
| App launch offline           | The chats, the Lab and the lock screen open. The same when the server hangs, or a proxy answers 502                                                                                                       |
| App update                   | A server with another build: the notice appears, "Later" and "Reload" work, unsent text stays, and the old files are gone                                                                                 |
| Old cached application       | The server refuses the old page and is slow. "Reload" brings the new one, and not the kept one                                                                                                            |
| Interrupted update           | A build whose script is missing: the last complete version stays, and opens without a server                                                                                                              |
| Storage quota exceeded       | Chrome is given a tiny limit: the update is not kept, and the last version stays. A file that does not fit is refused (`drafts.e2e.ts`)                                                                   |
| Offline attachment upload    | A file is added without a server, AEGIS is opened again, and the file arrives once                                                                                                                        |
| Network restored             | The same test, with text                                                                                                                                                                                  |
| Duplicate send prevention    | The other side has each message once, also some time later. The lost answer of an upload is in `test/files.test.ts`, many broken connections in `test/delivery.test.ts`                                   |
| Browser restart              | The browser is closed with a waiting message, and started without a server. The message is there, and arrives once                                                                                        |
| Mobile install               | **Only in part.** Chrome finds nothing that stands against installing, the icons have their sizes, and an imitated iPhone shows the note. **Nothing was installed, neither on a phone nor on a computer** |
| Emergency version            | The kept files disappear, and the account stays                                                                                                                                                           |
| Messages of the last version | By hand, once, in Chrome: a text and a file waited in a build of `93dd97e`. The new version changed the database from 6 to 7 and both arrived once                                                        |

### Results on 27 December 2026, on one Windows laptop

| Run                                                     | Passed  | Failed | Note                                                                                                                            |
| ------------------------------------------------------- | ------- | ------ | ------------------------------------------------------------------------------------------------------------------------------- |
| Unit tests                                              | 1,140   | 1      | 31 skipped. The new check of the page rules had a mistake of its own. Corrected, its file and the calls passed again (48 tests) |
| All browser tests, Chrome                               | 188     | 1      | A page left open by one test disturbed the next. Corrected in the tests, see the last row                                       |
| Firefox: offline, drafts, chat, security                | 31      | 2      | The same cause                                                                                                                  |
| WebKit: offline                                         | 9       | 2      | The same cause, and one sign-up that took longer than 15 seconds                                                                |
| **Offline tests after the correction, in each browser** | **All** | 0      | 12 in Chrome, 11 in Firefox and 11 in WebKit, where a test cannot set the limit of the storage                                  |

**Added the same day:** a later run of all tests in WebKit found four that this part had broken. The app was right, but the tests' made-up answers no longer reached the page. They are corrected ([more](PUSH_IMPLEMENTATION_REPORT.md)).

WebKit here is Playwright's build for Windows, not Safari. The other tests did not run in WebKit and only in part in Firefox. The checks on GitHub run all of them.

## Security

- **One entry of the page rules is looser:** `trusted-types 'none'` became `trusted-types aegis-worker`. That policy lets one address through, `/sw.js`. Turning text into HTML stays blocked.
- **New entries:** `worker-src 'self'` and `manifest-src 'self'`. "Not found" is now sent with `no-store`.
- **An installed AEGIS is not safer than the page.** The code still comes from the server. A hacked server could deliver a bad worker, which stays until AEGIS is opened again after the repair ([threat model](PWA_THREAT_MODEL.md)).
- **The chats open without a connection,** so the passphrase matters more. The settings for installing say so, if none is set.
- The message format, the encryption and the server's database did not change.

## Known limits

- **On iPhones and iPads the installed app starts empty.** An account cannot be moved there, because linking and recovery wait for their review. AEGIS says it before signing up.
- When the server hangs, the kept page comes after 3 seconds. Firefox can need that also when the server is gone.
- An interrupted upload starts again from the beginning.
- Without a connection, an old page can still run. The server refuses it once it is back, if `oldestApp` says so.
- An older version of the app cannot open the browser's database any more, once version 7 has opened it.
- Vite's development server has no worker. Use the build to try it.

## Before a release

1. Try it on a real iPhone and a real Android phone: install, start, camera, saving a file, keyboard, turning, going back. Also Safari on a Mac.
2. Release the server together with the page, never the page alone: the old rules refuse the worker and the manifest.
3. Read how to [remove the kept page](DEPLOYMENT.md#removing-the-kept-page).
