# AEGIS as an installed app: architecture

- **Status: a plan of 27 December 2026. The owner approved P1 to P10 on the same day.** **Steps 1 to 3 are built,** see the [report](PWA_IMPLEMENTATION_REPORT.md). Step 4, real devices, is open. Where the build differs from the plan, it says so below.
- It belongs together with the [offline behaviour](OFFLINE_BEHAVIOR.md) and the [threat model](PWA_THREAT_MODEL.md). In the [roadmap](AEGIS_IMPLEMENTATION_ROADMAP.md) this is PWA-01 and PWA-02.
- "Worker" means a service worker: a small program of the page that the browser keeps, and that can answer when the server does not.

## In short

1. **Most of it exists already.** Messages and files wait in the browser, are tried again, and survive a restart. What was missing was small: the page itself did not open without a connection, unsent text was lost with a reload, and nothing made AEGIS installable.
2. **The worker stays small and stupid.** It keeps the files of the page, and nothing else. It never sees a message, a key or a login.
3. **The server is asked first, and the kept page is the reserve.** So a reload still brings the newest version, as today.
4. **iPhones need care.** An app on the home screen has its own storage there, separate from Safari. Whoever installs after signing up finds an empty app.

## What exists, and what is missing

| #   | Asked for              | Before                                                                                                                                        | To do                                                                   |
| --- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 1   | Installable            | No manifest. The page rules would block one (`default-src 'none'`)                                                                            | Manifest, one entry in the rules                                        |
| 2   | Icons                  | One SVG                                                                                                                                       | Four PNG files made from it                                             |
| 3   | Standalone             | No                                                                                                                                            | `display: standalone`, check the edges of phones                        |
| 4   | Offline landing screen | The browser's error page                                                                                                                      | The app itself opens. See [the screens](OFFLINE_BEHAVIOR.md#what-opens) |
| 5   | Cached static files    | Only the browser's ordinary cache, which does not open a page offline                                                                         | The worker                                                              |
| 6   | Offline composer       | **Works,** while the page is open                                                                                                             | Nothing more, once the page opens                                       |
| 7   | Drafts                 | **Built on 27 December 2026.** Before that, a reload lost them, tested in three browsers                                                      | Nothing                                                                 |
| 8   | Outbox                 | **Works,** also after a restart. The same message is repeated with the same ID, so nothing arrives twice                                      | Nothing                                                                 |
| 9   | Upload queue           | **Works,** also after a restart. Files wait encrypted. **A file that does not fit is refused before it is stored,** built on 27 December 2026 | Nothing                                                                 |
| 10  | Trying again           | **Works:** 1 second at first, then doubling up to 30, at random moments. At once when the network or the page comes back                      | Nothing                                                                 |
| 11  | Connection status      | **Works:** five states, also in an open chat on phones. A message says "Waiting for a connection", built on 27 December 2026                  | Nothing                                                                 |
| 12  | Updates                | An old page is asked to reload (`oldestApp`)                                                                                                  | The rules below                                                         |

## What we tried

On 27 December 2026, outside the project: the real app and server with a trial worker, in Chrome 159, Firefox 162 and Playwright's WebKit 27.2 on Windows. The server was really stopped, not only simulated. **The results were the same in all three, except where noted.**

| Question                                                 | Result                                                                                                                               |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Does a worker work with today's page rules?              | **No.** Trusted Types refuse to register it. With one named exception for one address it works                                       |
| Does the app open without a server?                      | **Yes.** The history can be read                                                                                                     |
| Do the page rules still count for a page from the cache? | **Yes.** `innerHTML` and `eval` stay blocked                                                                                         |
| Text and a file, written without a server                | Both survive a reload, and arrive when the server is back                                                                            |
| With a passphrase, without a server                      | Locked first, no message is shown, a wrong passphrase is refused, the right one opens                                                |
| **Cache first:** does a reload bring the new version?    | **No.** The old page came again and again, even with the new worker waiting. **This would break "Reload" for old pages**             |
| **Server first:** the same                               | **Yes,** with one reload                                                                                                             |
| Server first, when the server hangs                      | The kept page after 3 seconds, the limit we chose                                                                                    |
| Server first, when a proxy answers 502                   | The kept page at once                                                                                                                |
| Server first, when the server is gone                    | At once. **In Firefox after 3 seconds,** because it kept trying                                                                      |
| An update whose script is missing                        | The kept version stays complete. But Chrome remembered the "not found", because our test server allowed that. Rule 5 below avoids it |
| An old page meets data of a newer version                | "The app could not continue … check that the disk is not full". **Safe, but the reason is wrong**                                    |
| An emergency worker that removes itself and the cache    | Works                                                                                                                                |

Not tried: a phone, real Safari, an installed app, a browser that deletes storage.

## Design

```mermaid
flowchart LR
  U["Page is opened"] --> W{"Worker"}
  W -->|"asks first, 3 seconds"| S["Server"]
  S -->|"new page"| P["Page"]
  S -.->|"kept when complete"| C[("Cache:<br/>public files only")]
  C -->|"reserve"| P
  P <-->|"messages, keys, drafts"| D[("IndexedDB")]
  P <-->|"/api and /ws, never through the cache"| S
```

### The worker

- One file, `/sw.js`, with a fixed name, built from its own folder. ESLint forbids it to import the client or the cryptography, and to use IndexedDB.
- **It answers only for this list,** and only for GET requests to our own address:

| Address                                         | How                                                                                         |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `/` and `/lab.html`, when a page is opened      | Server first. The kept page after 3 seconds, an error of the network, or an answer from 500 |
| `/assets/*`                                     | Cache first. The name changes with the content                                              |
| The icons and the manifest                      | Cache first, and refreshed with the page                                                    |
| **Everything else, above all `/api` and `/ws`** | **Not touched.** The browser acts as without a worker                                       |

- **Changed while building:** the plan said that the kept page comes at once if the browser reports no network. That is left out. Without a network the request fails at once anyway, and a server on the same computer works without one.
- It is registered only after an account is open in this browser. Visitors get none. Deleting the account removes the worker and the cache.
- If registering fails, for example in a private window, the app works as today.
- The cache needs about 0.8 MB.

### Page rules

| Today                  | New                                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| No `manifest-src`      | `manifest-src 'self'`                                                                                                          |
| No `worker-src`        | `worker-src 'self'`. Browsers would fall back to `script-src` today. Written out, it is clear                                  |
| `trusted-types 'none'` | `trusted-types aegis-worker`. This policy returns only the address `/sw.js` and throws otherwise. HTML from text stays blocked |

It is a real loosening, but a small one. The app creates the policy right at the start, and browsers refuse a second one with the same name.

### Manifest and icons

- `id`, `start_url` and `scope` are `/`. `display` is `standalone`. Name, colours and description as in `index.html`.
- `launch_handler: focus-existing`, so that Chrome brings back the open window. AEGIS runs in one window at a time, and a second one would show "This chat is open in another tab". That text should say "window" too.
- Icons as PNG: 192 and 512 pixels, 512 with a margin for round shapes (`maskable`), and 180 for iPhones (`apple-touch-icon`). Made once from `favicon.svg`, without a new dependency.
- **Changed while building:** the plan had no own "Install" button at first. The owner then asked for install prompts. So the settings have one where the browser allows it, in Chrome and Edge. Elsewhere a short text says where to find it. No bar and no window asks by itself.
- **The edges of phones** need no change in the code, as far as we can tell: without `viewport-fit=cover`, browsers keep the page away from the notch and the line at the bottom. A real phone has to confirm it.

## Cache invalidation

| #   | Rule                                                                                                                                                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | **Server first for pages.** The cache decides only when there is no answer                                                                                               |
| 2   | **All or nothing.** A new page is kept only after all its files are there. Until then the last complete version stays                                                    |
| 3   | **Only one version is kept.** Files that the kept page does not name are deleted                                                                                         |
| 4   | **An outdated page removes the kept one before it reloads.** So a slow server cannot bring the same old page back                                                        |
| 5   | **Errors are never kept.** The server sends "not found" with `no-store`, and the worker loads files for its cache past the browser's ordinary cache                      |
| 6   | **`/sw.js` is always asked for again** (`no-cache`, and `updateViaCache: 'none'`). Browsers look for a new one whenever a page is opened                                 |
| 7   | **The worker holds no version of the app,** so it rarely changes. If it does, the new one takes over at once. That is safe because the pages do not depend on it         |
| 8   | **An emergency worker is ready before the first release:** it deletes the cache and itself. A test proves that it works. The server delivers it with `OFFLINE_PAGES=off` |

### Message formats and data

- An old page without a connection can still write. What it wrote is saved, and **encrypted only when it is sent.** So the next version has to be able to read the waiting messages of the one before. That becomes a rule, with a test.
- Messages that were encrypted but not confirmed are sent again unchanged. Recipients understand older formats already.
- As today, the server refuses pages below `oldestApp`. **That stays the last protection,** because no cache rule can force a page that is open.
- Data of a newer version is never opened by an older page. It says so since step 1, instead of blaming the disk.

## Browsers

|                           | Install                                                                                               | Sends in the background             | Storage of the installed app                                       |
| ------------------------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------ |
| Chrome and Edge, computer | Yes                                                                                                   | Chrome and Edge only, not used (P5) | Same as in the browser, to be tested                               |
| Chrome, Android           | Yes                                                                                                   | As above                            | Same as in Chrome, to be tested                                    |
| Firefox, Windows          | [From 143](https://support.mozilla.org/en-US/kb/web-apps-firefox-windows), without using the manifest | No                                  | To be tested                                                       |
| Firefox, Mac and Linux    | No                                                                                                    | No                                  | –                                                                  |
| Safari, Mac               | "Add to Dock" from 17                                                                                 | No                                  | To be tested                                                       |
| **Safari, iPhone**        | By hand, "Add to Home Screen". From iOS 16.4 also from other browsers                                 | No                                  | **[Separate](https://web.dev/learn/pwa/installation) from Safari** |

Sources: [MDN on installing](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable), [MDN on background sync](https://developer.mozilla.org/en-US/docs/Web/API/Background_Synchronization_API). A worker is not needed for installing.

### iPhones

- **The keys stay in Safari.** The installed app starts empty, and AEGIS cannot see that there is an account next door. Someone could create a second one by mistake and look unreachable to friends.
- **There is no way to move an account today.** Linking devices and recovery files are switched off until someone has reviewed them.
- **On the other hand, installing protects the keys.** Safari [deletes](https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/) what pages stored after 7 days of using Safari without a visit. That is a danger **today**, also without this plan. Installed apps count their own days, and WebKit does not expect to delete their data.
- **So on an iPhone, install first and then sign up.** The sign-up page says that there, in Safari only. Whoever already has an account is told in the settings that it does not come along.

## Decisions

| #   | Question                        | Proposal                                                                                                           | Instead                                                                            |
| --- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| P1  | How pages are kept              | **Server first,** the kept page after 3 seconds                                                                    | Cache first: opens faster, but old versions stay longer and updates need more code |
| P2  | What the worker may do          | **Only public files,** by a fixed list                                                                             | More later, each with its own decision                                             |
| P3  | The exception in the page rules | **One named policy for one address**                                                                               | None, and so no opening without a connection                                       |
| P4  | Who gets a worker               | **Only browsers with an open account**                                                                             | Every visitor                                                                      |
| P5  | Sending in the background       | **No.** It exists only in Chrome and Edge, and a worker would need the keys                                        | Later, with a new design                                                           |
| P6  | Drafts                          | **Saved,** encrypted with a passphrase like messages. In chats with disappearing messages only in memory           | Stay in memory, so a reload loses them                                             |
| P7  | iPhones                         | **"Install first, then sign up",** and an honest note for existing accounts                                        | Wait until accounts can be moved                                                   |
| P8  | The Security Lab offline        | **Yes,** it is small and has no user data                                                                          | Only the chat                                                                      |
| P9  | Full storage                    | **Say it before a file is added,** and show the use in the settings                                                | Only the error of today                                                            |
| P10 | Push notifications              | **Not part of this.** PUSH-01 stays a separate decision, because a push service learns when someone gets a message | Together                                                                           |

**Addition, 27 December 2026:** the owner asked for push notifications (P10). They are a new task for the worker, so P2 is now "only public files, and one fixed sentence for an empty push". It still has no keys, no database and no login ([design](PUSH_NOTIFICATION_SECURITY.md)).

## Order of work

| Step     | What                                                                            | Size | Depends on    |
| -------- | ------------------------------------------------------------------------------- | ---- | ------------- |
| 1, built | Drafts, "Waiting for a connection", a true message for newer data, full storage | S    | P6, P9        |
| 2, built | Manifest, icons, edges of phones, help for installing, the iPhone note          | S    | P7            |
| 3, built | The worker with its rules, tests and emergency version                          | M    | P1 to P5, P8  |
| 4        | Real devices: iPhone, Android, Windows, Mac                                     | –    | Steps 2 and 3 |

- Each step can be released alone. Step 1 is useful without the others.
- **Step 1 changes the browser's database from version 6 to 7,** by adding one empty store. No data is changed. Afterwards an older app cannot open it.
- **Step 3 can only be taken back with the emergency worker.** Removing the file alone would leave it on the devices.
- The server gets two headers, new page rules and one setting, `OFFLINE_PAGES`. Its database, the message format and the encryption do not change.

### Tests

- In all three browsers with a server that is really stopped: everything from "What we tried"
- The cache is listed after a full session and holds nothing outside the list. No address with `/api`
- Known text, keys and names are searched for in the cache
- The page rules of the server and of the kept page are the same
- An old page with `oldestApp` raised comes back new after one press
- Waiting messages of the version before are sent by the new one
- **By hand, and not finished before:** install, start, share, camera, saving a file, keyboard, rotation and going back, on a real iPhone and a real Android phone
