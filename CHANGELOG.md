# Changelog

Changes that users or operators notice. Versions follow [Semantic Versioning](https://semver.org/).

## 2.0.0-rc.1 - not published yet

The project is now called AEGIS. This is the candidate for 2.0 ([what is missing](docs/V2_RELEASE_CHECKLIST.md)).

### Added

- **Messaging:** contact requests, blocking, profiles, groups of up to 20, replies, reactions, editing, deleting, forwarding, pinning, search, archive, mute, notifications, read states and
  typing signals
- **Swipe a message to the right to reply** on touch screens. The menu of the message does the same
- **Files:** encrypted photos, videos, sound and documents up to 25 MB, and voice messages
- **Messages that disappear** after a chosen time
- **Security:** a passphrase for the browser's data, encrypted backups of chats, signed prekeys that are replaced every week, a list of logins, deleting the account, a regular check of our
  own keys, and notes about missing messages
- **Security center** with open warnings, a timeline and a report
- **Security Lab:** eight attacks step by step, and an explanation of each part of the encryption
- **Security Lab:** a simulated log of keys, with Merkle trees, proofs, two views and a witness, in ten scenarios. The chat does not have one ([more](docs/KEY_TRANSPARENCY_LAB.md))
- **Search for people, kinds and times,** such as `photos from anna last week` or `invoice from me in march`. It shows how it understood you, still finds the plain text, and runs in your browser with fixed rules, without AI
- **Unsent text is kept** after a reload and after locking, except in chats where messages disappear. Messages say when they wait for a connection, and the settings show how much space the app uses
- **Install AEGIS as an app,** and open your chats without a connection. What you write there is sent when the connection is back. AEGIS says when a new version is there, and changes only when you reload. Not tried on real phones yet
- **Notifications while AEGIS is closed, switched off:** a server can allow them with `PUSH=on`, and then each user has to turn them on. They always say the same, "There may be something new", and never a name or a text. The maker of the browser still learns when a device is told, and the server learns the kind of each message ([more](docs/PUSH_NOTIFICATION_SECURITY.md)).
  The server's database is changed at the first start. Make a backup before, because older servers cannot open it afterwards
- **Groups of up to 50 people, switched off:** a server can allow them with `LARGE_GROUPS=on`. Everybody in one needs this version, and the app says who does not have it. Existing groups stay as they are, with at most 20. Once this version has opened the data in a browser, older ones cannot. Nobody independent has reviewed the rules for them ([more](docs/GROUP_MIGRATION_REPORT.md))
- **For operators:** `OFFLINE_PAGES=off` removes the page that browsers keep, if the program for it has a fault ([more](docs/DEPLOYMENT.md#removing-the-kept-page))
- **Command palette** with Ctrl K or ⌘ K for chats, pages and actions, and a column of chats that can be made narrow
- **First steps** for new accounts, also on phones, a line above the first new message, a button back to the newest one, and arrows between pictures
- **For operators:** HTTPS with Caddy, metrics and alerts for Prometheus, `backup-command` to create, check and restore backups, a nightly backup script, limits for storage and memory
- **The server is prepared for several devices** for each account: signed device lists, and prekeys, logins and waiting messages for each device. It still accepts one.
  The database is changed at the first start. Make a backup before, because older servers cannot open it afterwards
- **Several browsers for one account, switched off:** linked with a code or QR code and a number to compare. Each has its own keys, and gets and sends every message, also in groups. Earlier chats can be copied, a lost
  browser can be removed, and a recovery file brings an account back. It stays off until someone independent has reviewed it ([guide](docs/DEVICE_LINKING_USER_GUIDE.md))
- **Voice and video calls between two contacts, switched off:** encrypted from browser to browser, through a relay so that contacts do not see each other's address. They stay off until someone independent has reviewed them
  ([report](docs/CALLING_IMPLEMENTATION_REPORT.md)). For operators, `compose.relay.yaml` starts a relay on a test server ([guide](docs/TEST_SERVER_GUIDE.md))
- **Padding:** the server sees only one of seven sizes for every message, so "Yes" looks like "No", and a short text like a receipt. Older versions can read them. The longest text is a little shorter now ([report](docs/MESSAGE_PADDING_REPORT.md))
- The app refuses messages above 32 KiB itself. Before, a hostile server could fill the storage of a device with them
- **Outdated pages:** a page that was open during an update can be asked to reload. Until then it neither sends nor confirms anything, so nothing is lost
- Messages in a format that this version does not know are kept, and read after an update
- **For operators:** releases can have a signed image, hashes, and lists of all packages and licences ([how to check them](docs/ARTIFACT_VERIFICATION.md)). `compose.release.yaml` starts such an image by its digest. No signed release exists yet
- The licence texts of the packages in the page, at `/licenses.md`
- Documents: architecture, deployment, testing, contributing and the final audit

### Changed

- **The app asks before something is lost:** declining a request, removing a contact or a group member, and deleting a recording of more than 10 seconds
- It says when copying, forwarding or deleting a chat has worked, and when it looks for someone, creates a group or reads the logins
- A double click on "Create group" no longer makes two groups
- The search and the palette also find contacts whose chat was deleted, and the palette knows "Passphrase", "Backup" and "Keyboard shortcuts"
- A notice stays while the mouse or the keyboard is on it, and a chat says if the server does not know about a block yet. After a short network failure the app now tells the server again at once, and not only with the next connection
- New design for phones, tablets and desktops, in light and dark
- Settings have three pages: Account, Preferences and Privacy. Old links open Account
- Phones: an answer with a long quote is no longer cut off, and each week of the event chart has its own row
- New colours: indigo for your messages and actions, green only for what was checked, amber for warnings. They follow the system's setting for more contrast
- The buttons of long dialogs stay visible, also "Mark as verified", and icons show their name to the mouse and the keyboard
- Phones: a tap leaves no hover colour behind, fields do not zoom the page, pulling down does not reload it, and the browser's bars follow the theme
- Notifications inside the app slide out the way they came, and the others close the gap. A new message in the same chat keeps its place
- The chat is calmer: only the first of several messages from someone fades in, your own are there at once, and the delivery status no longer changes the width of a message
- A photo grows out of its preview when it is opened, and the reply bar rises out of the message box
- Reactions sit on the edge of the message, so they hardly move the others, and a new one from someone else fades in
- Voice messages: the bars darken smoothly, play and pause fade into each other, and the clock appears only if loading takes a moment
- Dialogs fade out in Chrome and Edge instead of disappearing in one frame. Opened or closed with the keyboard, they are there or gone at once
- The dialogs for the timer and for files fade out like the others. The command palette, the next picture and a chat on a phone are there at once
- After the name of one icon, the mouse sees the next one without waiting
- Security Lab: the end of a simulation is announced after its result, not before. "Play" also leaves time to read the cards
- Security Lab: "Device compromise" shows how the key of an old message is deleted before the thief comes, and Bob's answers
- Security Lab: "Forward secrecy" and "Removing a device" are new, "Device compromise" also shows the server, and each attack has a summary
- Security Lab: restart, speed, arrow keys, "Try again" after an error, and on phones the buttons stay in reach
- Notifications closed with the keyboard are gone at once
- On wide screens, the details of a chat slide in from the right. With the keyboard, they are there at once
- Scripts and styles are sent compressed and kept by the browser. The app needs 124 KB of JavaScript instead of 471 KB on the first visit
- The server reuses its database queries, and passes on about 10 % more messages

### Fixed

- When many people joined a group at the same moment, their apps flooded each other with messages, and with 20 people nobody saw the whole group after 90 seconds. Now it takes about 14 seconds
- After a contact's keys changed, the result of an earlier comparison could still say that the numbers are the same and that you can accept the new keys
- Closing the details of a chat in a narrow window showed its oldest message instead of the place where you were
- After "Back to the chats", the keyboard started at the top of the page again. Now it continues at the link that opened the page
- The security page did not show which part a button such as "Go to backup" had jumped to
- In Safari, the app did not lock itself after the chosen time if the page kept changing below a mouse that lay still
- The sign-up page said to wait an hour when only the login limit of one minute was reached
- Someone without an account could test 30 names a minute through the login. Now it is 60 names that do not exist in an hour, for each address
- A crash of the running server wrote the error message to the log, and that could hold data. Now it is only the kind and place
- A restore that failed halfway left the server without its database, and the next start then deleted all uploaded files. Now everything goes back to where it was
- A restore of a backup without files failed if the empty `files` folder was missing
- Reading the metrics while another program had locked the database ended the server. Now the answer is 503
- **A dishonest server could undo things** by delivering an old message after a newer one: a profile, a pinned message, and, with several browsers for one account, a block. The time inside the encrypted message counts now
- With "Show who wrote" off, a notification of the system about changed keys still had the name of the contact
- When the server has no room for a message, the app says so instead of only showing that it waits. It sends the message by itself later
- After signing up, the keyboard is in "Find someone by username"
- **For operators:** a backup has a list of hashes, and its check notices every changed byte. Older backups are still accepted. The next backup removes what an interrupted one left behind
- **For operators:** `/health` answers 503 also while another program has locked the database, and when less than 1 MB of disk space is left

### Upgrading from 1.0.0

The database and the data in the browsers are updated by themselves. Make a copy of the database before, because 1.0.0 cannot open it afterwards.
**The data in the browsers cannot go back at all** ([more](docs/RELEASE_PROCESS.md#going-back)).

## 1.0.0 - 2026-12-23

The first release: one-to-one chat with an X3DH-style handshake and a Double Ratchet, safety numbers, and a Security Lab with five demos. See the
[release notes](docs/RELEASE_v1.0.0.md).
