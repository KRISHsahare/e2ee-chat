# AEGIS as an installed app: threat model

- **Status: written on 27 December 2026 for a [plan](PWA_ARCHITECTURE.md), which is built since the same day.** Nobody outside the project has reviewed it.
- It adds to the [threat model](THREAT_MODEL.md) of the app.

## The rules

| #   | Rule                                          | How it is kept                                                                                                                             |
| --- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | **No message in the worker's cache**          | It keeps a fixed list of public files. Messages never have an address: they are decrypted in the page and stay in its memory and IndexedDB |
| 2   | **No key in the cache**                       | Keys are only in IndexedDB. Identity keys cannot be exported, also not by the page. The worker has no code that opens the database         |
| 3   | **No answer that needs a login in the cache** | `/api` and `/ws` are not touched, not even to pass them on. The server also sends `no-store`                                               |
| 4   | **No way around the login**                   | See below                                                                                                                                  |
| 5   | **The encryption of the stored data stays**   | Nothing is changed. Drafts join it                                                                                                         |
| 6   | **No old page with a wrong format**           | [Rules for the cache](PWA_ARCHITECTURE.md#cache-invalidation), and `oldestApp` as the last protection                                      |
| 7   | **It can be taken back**                      | The emergency worker, tested before the first release                                                                                      |

## Trust in the delivered code

**Installing does not make AEGIS a program that someone has checked.** The code still comes from the server, at every start with a connection. This is the most important limit of the whole project, and this plan does not remove it.

|                                                      | A page today              | With this worker                                                                               | A program from an app store     |
| ---------------------------------------------------- | ------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------- |
| Who can change the code                              | The server, at every load | **The same**                                                                                   | The publisher, with a signature |
| Can one person get other code than everyone else     | Yes                       | **Yes**                                                                                        | Harder                          |
| How long bad code stays after the server is repaired | Until the next load       | **Until the next load with a connection.** Without one, the kept page can still be the bad one | Until the next update           |
| Can the user notice it                               | Hardly                    | Hardly                                                                                         | Hardly                          |

What the worker changes:

- **A new place for bad code to stay.** A hacked server can deliver a worker of its own. It sees every request of the page, can change every file, and stays after the visit.
- **It cannot block its own replacement.** Browsers fetch `/sw.js` past the worker, and look for a new one whenever a page is opened. A repaired server can therefore replace it. But the user has to open AEGIS once more, with a connection.
- **It gets nothing that a changed page could not get already.** A changed page can read messages while it is open. A changed worker can open the same database, and can also run for a while after the window is closed.
- **It is not a protection.** One could think of a worker that refuses changed code. The server delivers the worker as well, so it would check itself. We do not claim such a thing.

A real improvement needs somebody else who publishes what the right code is, for example a browser extension that compares it. That is not part of this plan.

## "Do not bypass authentication when offline"

- **The login at the server protects what is on the server.** Without a connection nothing can be fetched there, and the worker keeps no answers. Nothing is bypassed.
- **What is on the device was never protected by that login.** Whoever has the unlocked computer and no passphrase in the way can read the chats, today and after this change.
- **What gets easier:** today a reload without a connection shows an error page. Afterwards it shows the chats. Reading them never needed that page, but it needed knowledge. **So the passphrase becomes more important, and the settings for installing should offer it.**
- **With a passphrase,** the kept page shows only the lock screen. We tried this in three browsers with the server switched off.
- **A removed device cannot know it** until it is online. It keeps showing old chats, and gets nothing new. The same is true today for a page that is open.

## Threats

| ID     | Threat                                                                    | What is done                                                                                                                             | What stays                                                                              |
| ------ | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| APP-01 | A hacked server delivers a bad worker                                     | Short code, always fetched again, an emergency version                                                                                   | **It works until the user comes back with a connection.** Not solvable here             |
| APP-02 | A mistake in the worker breaks the page for everyone                      | Server first, small code, tests in three browsers, emergency version                                                                     | People who do not come back keep it                                                     |
| APP-03 | A script that got into the page registers its own worker                  | The page rules block foreign scripts. The policy allows only `/sw.js`, which the server delivers                                         | If the server is hacked, see APP-01                                                     |
| APP-04 | An answer with private data gets into the cache                           | A list of allowed addresses, not of forbidden ones. A test lists the cache after a full session                                          | –                                                                                       |
| APP-05 | An old page with a known hole stays in use                                | Server first. `oldestApp` refuses it at the server                                                                                       | **Without a connection it still runs,** and reads the chats on the device               |
| APP-06 | An old page writes something that new ones cannot read                    | Waiting messages are encrypted when they are sent. Newer versions must read the ones before. Newer data is never opened by an older page | A forgotten rule. That is why there is a test                                           |
| APP-07 | An update arrives only in part                                            | All or nothing                                                                                                                           | A page can fail to load once, as today                                                  |
| APP-08 | Drafts on the disk show what somebody never sent                          | Encrypted with a passphrase, deleted when sent, not in backups, only in memory for chats with disappearing messages                      | **Readable without a passphrase,** and deleted records can remain on a disk for a while |
| APP-09 | Someone else on the device sees that AEGIS is used                        | No worker for visitors                                                                                                                   | An icon on the home screen shows it openly                                              |
| APP-10 | The browser deletes the keys                                              | Asking to keep them, the note for iPhones, backups                                                                                       | **The browser decides.** Then the account is lost                                       |
| APP-11 | On an iPhone, someone creates a second account in the installed app       | A note before signing up and in the settings                                                                                             | People who do not read it. Contacts see a different username, not changed keys          |
| APP-12 | A picture of the app in the phone's list of open apps shows a chat        | –                                                                                                                                        | **Web pages cannot prevent it.** Locking the app helps                                  |
| APP-13 | An installed app shows no address, so a copy of AEGIS is harder to notice | –                                                                                                                                        | Whoever installs has to look at the address before                                      |

## For operators

- **Never send `Clear-Site-Data` with `"storage"`** to repair a broken worker. It would delete the keys and chats of everyone. The emergency worker removes only the page's files.
- **Going back to an older version** can lock people out, because their data is already newer. This is so today, and stays.
- **If the worker has a fault,** set `OFFLINE_PAGES=off` and restart ([how](DEPLOYMENT.md#removing-the-kept-page)). It leaves each browser the next time AEGIS is opened there with a connection.
- If a server was hacked: repair it, deliver the emergency worker or a new one, raise `oldestApp`, and tell people to open AEGIS once and to compare their safety numbers. **Code that ran before may have copied keys.** No cache rule can undo that.

## What we do not claim

- That an installed AEGIS is safer than the page
- That the worker checks the code
- That a message is sent while AEGIS is closed
- That the plan was reviewed by someone independent, or tried on a real phone

## Addition: push notifications (27 December 2026)

The worker also shows a notification when an empty push arrives, if server and user have turned that on. It does not read what a push contains, and ESLint forbids it. Its dangers are in [PUSH_NOTIFICATION_SECURITY.md](PUSH_NOTIFICATION_SECURITY.md). Removing the worker, also with `OFFLINE_PAGES=off`, ends pushes too.
