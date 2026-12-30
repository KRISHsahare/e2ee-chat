# Architecture

AEGIS is one web page and one small server. The browsers do everything that needs plaintext or private keys. The server stores public keys and passes on
ciphertext.

```mermaid
flowchart LR
  subgraph A["Alice's browser"]
    AU["src/ui<br/>React"] --> AC["src/client<br/>chat client"]
    AC --> AK["packages/crypto"]
    AC --> AD[("IndexedDB<br/>private keys, history")]
  end
  subgraph S["apps/server"]
    H["http-api<br/>accounts, keys, files"] --> ST["store"]
    W["relay<br/>WebSocket"] --> ST
    ST --> DB[("SQLite<br/>public keys,<br/>waiting ciphertext")]
    H --> F[("Folder<br/>encrypted files")]
  end
  subgraph B["Bob's browser"]
    BC["Chat client"] --> BK["packages/crypto"]
    BC --> BD[("IndexedDB")]
    BU["React"] --> BC
  end
  AC -- "public keys, encrypted files" --> H
  AC <-- "ciphertext" --> W
  W <-- "ciphertext" --> BC
  BC -- "public keys, encrypted files" --> H
```

## Parts

| Folder                      | What it does                                                          | What it must not do                           |
| --------------------------- | --------------------------------------------------------------------- | --------------------------------------------- |
| `packages/crypto`           | Keys, handshake, ratchet, message format, files, passphrase, backups  | Use the network, storage or the page          |
| `apps/server/src`           | Accounts, logins, public keys, delivery, encrypted files              | Import `packages/crypto`                      |
| `apps/web/src/client`       | Sending, receiving, storage, groups, key checks. Works without a page | Import React                                  |
| `apps/web/src/ui`, `styles` | The screens, and the design system in `tokens.css`                    | Touch keys or the database directly           |
| `apps/web/src/lab`          | The Security Lab, with the real crypto code and sample users          | Reach real accounts, the client or the server |

ESLint enforces these borders, so a wrong import fails in CI. The only packages that run in production are React, `idb` and `uqr` (QR codes) in the page, and
Express, `ws` and `zod` on the server. Cryptography uses only the browser's Web Crypto API.

## A message, step by step

1. The page calls `ChatClient.send`. The client saves the text and its place in the outbox, so that nothing is lost if the page closes.
2. On the first message, it gets the other user's public keys, checks the signatures, and does the handshake.
3. It encrypts with the next key of the ratchet, and saves the new state and the finished message **together, before sending**. Sending again sends the same bytes.
4. The relay takes the sender from the login, stores the message in SQLite, and only then confirms it.
5. The other device decrypts, saves the text and the new ratchet state in one transaction, and acknowledges. The server deletes the message.
6. An encrypted receipt goes back the same way.

A message can arrive twice, for example after a broken connection. Its ID is used to ignore the second one. [PROTOCOL.md](PROTOCOL.md) has all details.

## The server

- `index.ts` reads the settings, opens the database, and starts and stops everything. `server.ts` puts the parts together and cleans up what is too old.
- `http-api.ts` checks the origin, the login, the limits and the form of every request (`validation.ts`), then calls the store.
- `relay.ts` holds the connections. `store.ts` has every database query. `file-store.ts` writes files under a temporary name first.
- `log.ts` and `metrics.ts` take only fixed names and numbers. `backup.ts` copies and restores the data.

The server is one process and keeps connections and rate limits in memory.

- An account has devices, each with its own keys, prekeys, logins and queue. `device-list.ts` checks the list that the first device signs. Only one device is accepted
  until the design is reviewed. `link-mailbox.ts` passes on the encrypted messages while a device is linked. See [MULTIDEVICE_ARCHITECTURE.md](MULTIDEVICE_ARCHITECTURE.md).

## The web app

- `chat-client.ts` is the only thing the screens talk to. It does one thing at a time for each contact, so that ratchet states cannot overwrite each other.
- `linking.ts` has both sides of linking a device, and `devices.ts` signs and checks the lists of devices, our own and those of contacts. The first is only used where the server allows more than one device.
- With several devices, one message becomes one encrypted copy for each device. `chat-client.ts` makes them and `key-store.ts` saves all of them with their sessions in one transaction. `incoming.ts` applies what our own other devices
  say (`own` in [MESSAGE_FORMAT.md](MESSAGE_FORMAT.md#what-devices-of-one-user-tell-each-other)). In the browser's database, sessions are stored by user, device and ID.
- `key-store.ts` is the only part that uses IndexedDB. Private keys are stored as non-extractable `CryptoKey` objects.
- Only one tab uses an account. Others offer to take over.
- The Security Lab is a page of its own, `lab.html`. `npm run build:lab -w @e2ee-chat/web` builds it alone into `dist/lab`, for [GitHub Pages](https://krishsahare.github.io/e2ee-chat/), with the security policy inside the page. `pages.yml` publishes it after CI has passed on `main`. That is not a job in `ci.yml`, because the release calls that file, and must not get the right to publish pages.

## Decisions

| Decision                                      | Why                                                                                                                        | What it costs                                                                                                                         |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| One image and one address for page and server | No CORS. The cookie can be `SameSite=Strict`, and the security policy allows only this address                             | Both are updated together                                                                                                             |
| SQLite, not PostgreSQL                        | Nothing else to run, secure or back up. It stores several hundred messages a second, each safely on the disk               | One server only                                                                                                                       |
| A folder for files, not S3                    | Files are ciphertext before they arrive, so another service would add no protection, only one more party who sees metadata | The disk of the server is the limit                                                                                                   |
| No write-ahead log, and `secure_delete`       | Deleted messages should not stay in the file                                                                               | Slower. A small test with single rows took 0.08 ms with the log and 0.45 ms without                                                   |
| Web Crypto with P-256, not libsodium          | The browser's own code, and private keys that scripts cannot read                                                          | Different from Signal, so the protocol is the project's own combination. See [differences](PROTOCOL.md#differences-from-signals-x3dh) |
| Groups as separate messages for each member   | No shared key, and every message keeps the ratchet's protection                                                            | Up to 19 messages for one, so groups end at 20                                                                                        |
| No passwords                                  | Nothing to steal from the server                                                                                           | Who loses the browser data loses the account                                                                                          |

The way to more than one server would be: PostgreSQL behind `store.ts`, S3 behind `file-store.ts`, and Redis for limits and for passing messages between servers. Nothing in the
protocol or the browsers would change. It is not worth it before one server is too small.

The plan for the whole project, with its audit from the start, is in [AEGIS_MASTER_PLAN.md](AEGIS_MASTER_PLAN.md).
