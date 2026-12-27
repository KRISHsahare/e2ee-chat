# AEGIS v2.0.0-rc.1

A release candidate, for trying out. The project was called E2EE Chat before.

> **It has not been audited. Do not use it for real secrets.** Nobody independent has reviewed the protocol or the code.

## New since 1.0.0

- **Messaging:** contacts and blocking, groups of up to 20, replies, reactions, editing, deleting, forwarding, pinning, search, archive and mute
- **Files:** encrypted photos, videos, sound and documents up to 25 MB, voice messages, and messages that disappear
- **On your device:** a passphrase with a lock, encrypted backups of chats, installing AEGIS as an app, and opening it without a connection
- **Security:** padded messages, signed prekeys that change every week, reports of missing messages, and a security center
- **Security Lab:** eight attacks step by step, and a simulated log of keys
- **For operators:** HTTPS with Caddy, backup and restore, metrics, alert rules, and limits

The [changelog](https://github.com/KRISHsahare/e2ee-chat/blob/main/CHANGELOG.md) has everything, also what was fixed.

## Built, but switched off

Each needs a review from outside or tests on real phones before anyone should switch it on:

- Several browsers for one account, and calls between two contacts: no review from outside
- Notifications while AEGIS is closed: not tried on real phones
- Groups of up to 50: no review from outside, not tried on real phones

## Known limits

- The server sees who writes to whom and when. It also delivers the page, so a hacked server could send code that leaks messages. **The signatures of this release do not change that:** they protect whoever
  runs a server, not a user who opens its page.
- Swapped keys at the first contact are found only by comparing safety numbers.
- One device for each account. Clearing the browser's data deletes the account.
- Real phones, Safari on Apple devices, screen readers and a public server were not tried.
- The browser's private keys are not covered by the passphrase, and nothing here is post-quantum secure.

The [threat model](https://github.com/KRISHsahare/e2ee-chat/blob/main/docs/THREAT_MODEL.md) has the full list.

## Before you update from 1.0.0

**There is no way back without a loss.** The server and each browser change their stored data at the first start, and 1.0.0 cannot open it afterwards. Copy the server's database first. See
[going back](https://github.com/KRISHsahare/e2ee-chat/blob/main/docs/RELEASE_PROCESS.md#going-back).

## Check what you downloaded

[ARTIFACT_VERIFICATION.md](https://github.com/KRISHsahare/e2ee-chat/blob/main/docs/ARTIFACT_VERIFICATION.md) has the commands.
