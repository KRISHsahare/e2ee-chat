# Security assumptions and trust boundaries

What has to be true for AEGIS to keep its promises, and what happens if it is not. Written on 28 December 2026 by the authors, for the [review from outside](EXTERNAL_SECURITY_REVIEW_PACKAGE.md). **AEGIS is an educational project. Nobody independent has reviewed it, and it must not be used for real secrets.**

The [threat model](THREAT_MODEL.md) says who attacks and what the app does about it. This page says what it takes for granted.

## Trust boundaries

A boundary is a place where data comes from somebody we do not trust. Everything that crosses one is checked on our side.

| Boundary                       | What crosses it                                | Do we trust the other side?                                                                 | Where it is checked                                                                                                                                             |
| ------------------------------ | ---------------------------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Page ← server, **as program**  | HTML, scripts, the program that keeps the page | **Yes, completely, each time.** This is the weakest point of every encryption in a web page | Nowhere. The content policy only keeps out scripts from others                                                                                                  |
| Page ← server, as data         | Keys, messages, lists, times, errors           | No                                                                                          | [`connection.ts`](../apps/web/src/client/connection.ts), [`api.ts`](../apps/web/src/client/api.ts), and the signatures in `packages/crypto`                     |
| Page ← contact                 | Decrypted content, files, call descriptions    | No. A contact may use a changed app                                                         | [`content.ts`](../apps/web/src/client/content.ts), [`groups.ts`](../apps/web/src/client/groups.ts), [`call-content.ts`](../apps/web/src/client/call-content.ts) |
| Page ← own other devices       | Copies, contacts, history                      | Only if the device is in the signed list                                                    | [`devices.ts`](../apps/web/src/client/devices.ts), [`incoming.ts`](../apps/web/src/client/incoming.ts)                                                          |
| Page ← storage of the browser  | Records from the disk                          | With a passphrase, changed records are noticed. Deleted or older ones are not               | [`sealed.ts`](../apps/web/src/client/sealed.ts)                                                                                                                 |
| Page ← file chosen by the user | Backups, recovery files, attachments           | No                                                                                          | [`backup.ts`](../apps/web/src/client/backup.ts) and `apps/web/src/media`                                                                                        |
| Server ← anybody               | Requests, messages                             | No                                                                                          | [`validation.ts`](../apps/server/src/validation.ts), logins, limits                                                                                             |
| Server ← proxy in front of it  | The address of the visitor                     | Only addresses in `TRUSTED_PROXIES`                                                         | [`address-key.ts`](../apps/server/src/address-key.ts)                                                                                                           |
| Our code ← packages and tools  | npm packages, base images, actions             | Yes, at the versions in the lock file                                                       | [SBOM](SBOM.md), audits in CI                                                                                                                                   |

## Who can see what

| Who                                      | Sees                                                                                                                                                                                                                                             | Does not see                                                 |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| **The server**                           | Usernames, public keys, devices, who writes to whom and when, one of seven sizes, whether a conversation changes direction, IP addresses, who is connected, typing, blocks, size and owner of files. It can guess groups and receipts from times | Texts, files, names in profiles, names and members of groups |
| **Someone in the network**               | IP addresses, times, amounts of data                                                                                                                                                                                                             | Everything else, as long as TLS holds                        |
| **Push service**, if pushes are on       | That a device is told something, and when                                                                                                                                                                                                        | From whom, and what                                          |
| **Relay for calls**, if calls are on     | IP addresses, when and how long, amounts of data                                                                                                                                                                                                 | Sound, picture, usernames                                    |
| **A contact**                            | What was sent to them, when, whether it was delivered and read (can be turned off), changes of keys                                                                                                                                              | Other chats, the IP address                                  |
| **A member of a group**                  | All members, their keys, and all changes since the group was made                                                                                                                                                                                | Messages from before they joined                             |
| **Whoever copies the browser's files**   | Usernames, IDs, how many messages, sessions. **Without a passphrase, everything**                                                                                                                                                                | With a strong passphrase: texts and names                    |
| **Whoever copies the server's database** | The same as the server, at that moment                                                                                                                                                                                                           | Texts, private keys of users, working logins                 |

More is in the threat model under [metadata](THREAT_MODEL.md#metadata), and for [pushes](PUSH_NOTIFICATION_SECURITY.md) and [calls](CALLING_THREAT_MODEL.md).

## What we assume

### Cryptography

| No.    | We assume                                                                                                                                    | If it is wrong                                                                                                                               |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **C1** | ECDH and ECDSA on P-256, SHA-256, SHA-512, HMAC, HKDF, PBKDF2 and AES-256-GCM hold                                                           | Everything falls. **A large quantum computer breaks P-256,** also for messages that somebody records today                                   |
| **C2** | The browser's Web Crypto is right, runs in constant time where it matters, and refuses points off the curve                                  | Keys may leak. We cannot check it, and did not try                                                                                           |
| **C3** | `crypto.getRandomValues` and `generateKey` are unpredictable                                                                                 | Keys can be guessed. There is no second source                                                                                               |
| **C4** | **Our adaptation of X3DH and the Double Ratchet keeps the properties of the originals**                                                      | Unknown. [What differs](PROTOCOL.md#differences-from-signals-x3dh) was thought through by us only. **There is no proof and no formal model** |
| **C5** | A signing key can serve logins, prekeys, lists and groups if every signature has a label of its own                                          | A signature for one purpose could be used for another                                                                                        |
| **C6** | A random IV of 96 bits is enough. A message key encrypts one message. **The key of the vault encrypts every record,** and nobody counts them | After about 2^32 records, a repeated IV is no longer unlikely enough. A person does not get there                                            |

### Browser and device

| No.    | We assume                                                                                       | If it is wrong                                                                                                                                                                 |
| ------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **B1** | **The server delivers our program, unchanged**                                                  | It reads everything from then on. What it recorded earlier stays closed, unless the program takes keys and history from the browser                                            |
| **B2** | No harmful extension, program or person controls the device                                     | They see what the user sees                                                                                                                                                    |
| **B3** | "Non-extractable" keeps scripts from copying a key                                              | A script takes the keys along. It can do so today with the few that are bytes for a moment. **On the disk it is no protection:** whoever copies the files may get the keys out |
| **B4** | IndexedDB finishes a transaction completely or not at all, and the browser lock works           | A key could be used twice, or a message lost                                                                                                                                   |
| **B5** | **The storage is never set back,** for example by restoring a copy of the whole browser profile | Used keys come back. A message key could then encrypt a second message, with another random IV. Replays of that time are accepted again. The app does not notice               |
| **B6** | Deleting really deletes                                                                         | Old keys and texts stay on the disk. No web page can prevent it                                                                                                                |
| **B7** | The page is the only one at its address (origin)                                                | Another program at the same address can use the keys                                                                                                                           |

### People

| No.    | We assume                                                                 | If it is wrong                                                           |
| ------ | ------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| **P1** | **People compare safety numbers over another way, once for each contact** | A server that lied from the first moment reads along, and nobody notices |
| **P2** | They read a warning about changed keys before accepting                   | The same, later                                                          |
| **P3** | The passphrase cannot be guessed                                          | Whoever has the files tries guesses at the speed of 600,000 rounds each  |
| **P4** | Backup files, recovery files and their codes are kept apart               | Whoever has both reads the history, or takes over the account            |
| **P5** | The one who invites somebody to a group knows their right keys            | The whole group uses the wrong keys for that member                      |

### Time

| No.    | We assume                                                                                | If it is wrong                                                                           |
| ------ | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| **T1** | The clocks of two people differ by hours, not weeks                                      | Good prekeys are refused, or old ones accepted. Messages disappear too early or too late |
| **T2** | People use the app now and then. Old prekeys are only replaced and deleted while it runs | The time in which stolen keys open first messages gets longer than 37 days               |

### Operating a server

| No.    | We assume                                                                                                                                                          | If it is wrong                                                      |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| **D1** | **There is HTTPS in front of the server,** with a valid certificate                                                                                                | Anybody in the network can change the program (B1)                  |
| **D2** | `ALLOWED_ORIGINS` and `TRUSTED_PROXIES` are right                                                                                                                  | Other websites could act for users, or limits are avoided           |
| **D3** | The disk, the backups and the metrics are only open to the operator                                                                                                | Others see the metadata above                                       |
| **D4** | One process and one database. Limits for requests are in memory and start again with it                                                                            | Several copies side by side would each count for themselves         |
| **D5** | The switches for several devices, calls, large groups and pushes stay off until [their gates](EXTERNAL_SECURITY_REVIEW_PACKAGE.md#what-is-switched-off) are passed | Users rely on parts that nobody outside has looked at               |
| **D6** | The clock of the server is right                                                                                                                                   | Logins, waiting messages and missed calls end too early or too late |

How to set it up is in [DEPLOYMENT.md](DEPLOYMENT.md). It was [never run on a public server](REAL_WORLD_VALIDATION_REPORT.md).

### Making and delivering it

| No.    | We assume                                                                                                                                                                                                                    | If it is wrong                                                                                                                                        |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **S1** | The packages in the lock file, Node.js, Alpine and GitHub Actions are honest                                                                                                                                                 | Harmful code gets into the page or the server                                                                                                         |
| **S2** | The owner's GitHub account is safe. `main` is not protected yet ([finding](OPEN_SECURITY_FINDINGS.md))                                                                                                                       | Whoever has it can change the source                                                                                                                  |
| **S3** | Once [the Lab online](ARCHITECTURE.md#the-web-app) is published: GitHub delivers it unchanged. It sees the address of each visitor. The policy is in the page, but `frame-ancestors` and our other headers are missing there | A false Lab could ask visitors for anything. Another site could show the real one inside its own page, but the Lab has no accounts and stores nothing |

## What we do not assume

- **That the server is honest** with keys, messages, order, times or lists. It can still refuse to work, and can hold things back.
- That contacts use an unchanged app.
- That messages arrive, or arrive in order.
- That usernames or names in profiles say who somebody is.
