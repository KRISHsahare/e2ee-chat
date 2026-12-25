# Changelog

Changes that users or operators notice. Versions follow [Semantic Versioning](https://semver.org/).

## Unreleased

The project is now called AEGIS. The next release will be 2.0.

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
- **For operators:** HTTPS with Caddy, metrics and alerts for Prometheus, `backup-command` to create, check and restore backups, a nightly backup script, limits for storage and memory
- Documents: architecture, deployment, testing, contributing and the final audit

### Changed

- New design for phones, tablets and desktops, in light and dark
- New colours: indigo for your messages and actions, green only for what was checked, amber for warnings. They follow the system's setting for more contrast
- The buttons of long dialogs stay visible, also "Mark as verified", and icons show their name to the mouse and the keyboard
- Phones: a tap leaves no hover colour behind, fields do not zoom the page, pulling down does not reload it, and the browser's bars follow the theme
- Notifications inside the app slide out the way they came, and the others close the gap. A new message in the same chat keeps its place
- The chat is calmer: only the first of several messages from someone fades in, your own are there at once, and the delivery status no longer changes the width of a message
- A photo grows out of its preview when it is opened, and the reply bar rises out of the message box
- Reactions sit on the edge of the message, so they hardly move the others, and a new one from someone else fades in
- Voice messages: the bars darken smoothly, play and pause fade into each other, and the clock appears only if loading takes a moment
- Dialogs fade out in Chrome and Edge instead of disappearing in one frame. Opened or closed with the keyboard, they are there or gone at once
- On wide screens, the details of a chat slide in from the right. With the keyboard, they are there at once
- Scripts and styles are sent compressed and kept by the browser. The app needs 124 KB of JavaScript instead of 471 KB on the first visit
- The server reuses its database queries, and passes on about 10 % more messages

### Fixed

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

### Upgrading from 1.0.0

The database and the data in the browsers are updated by themselves. Make a copy of the database before, because 1.0.0 cannot open it afterwards.

## 1.0.0 - 2026-12-23

The first release: one-to-one chat with an X3DH-style handshake and a Double Ratchet, safety numbers, and a Security Lab with five demos. See the
[release notes](docs/RELEASE_v1.0.0.md).
