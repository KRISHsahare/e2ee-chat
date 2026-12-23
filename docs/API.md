# Server API

How clients use these endpoints is described in [PROTOCOL.md](PROTOCOL.md).

The server stores public keys and forwards encrypted messages. It never needs a private key or
plaintext, and no endpoint has a field for either.

- The HTTP API takes and returns JSON, under `/api`. Send `Content-Type: application/json`.
- Bytes are standard base64 with padding.
- Public keys are 65-byte uncompressed P-256 points. Signatures are 64-byte ECDSA P-256 with SHA-256.
- Usernames are 3 to 32 characters: `a-z`, `0-9` and `_`.
- Unknown fields are refused, not ignored.
- Errors look like `{ "error": "code" }`. Every endpoint can answer `503 busy` when another program holds the database.
  Trying again later is safe.

The server also hosts the built web page from `apps/web/dist`. Every response has a strict Content
Security Policy, which is explained in [THREAT_MODEL.md](THREAT_MODEL.md).

## Signatures

A signature covers a label, one zero byte, and then the data. `sign` in `packages/crypto` adds the
label.

| Signs                   | Label                                     | `sign` purpose    |
| ----------------------- | ----------------------------------------- | ----------------- |
| Identity ECDH key       | `e2ee-chat/v1/signature/ecdh-public-key`  | `ecdhPublicKey`   |
| Signed prekey           | `e2ee-chat/v2/signature/signed-prekey`    | `datedPrekey`     |
| Signed prekey, old form | `e2ee-chat/v1/signature/signed-prekey`    | `signedPrekey`    |
| Account deletion        | `e2ee-chat/v1/signature/account-deletion` | `accountDeletion` |
| Login challenge         | `e2ee-chat/v1/signature/login-challenge`  | `loginChallenge`  |
| Group change            | `e2ee-chat/v1/signature/group-change`     | `groupChange`     |

The server never sees group changes. They travel inside encrypted messages.

For a signed prekey, the data is its ID (4 bytes), its creation time in milliseconds (8 bytes) and its public key (65 bytes), all
big-endian. In the old form it is the public key only, and there is no `createdAt`. For a login or an account deletion, it is the challenge.

## Registration

### `POST /api/register`

```json
{
  "username": "alice",
  "identityKey": "<ECDH public key>",
  "identityKeySignature": "<signature of identityKey>",
  "signingKey": "<ECDSA public key>",
  "signedPrekey": {
    "keyId": 1,
    "createdAt": 1798000000000,
    "publicKey": "<ECDH public key>",
    "signature": "<signature>"
  },
  "oneTimePrekeys": [{ "keyId": 1, "publicKey": "<ECDH public key>" }]
}
```

Up to 100 one-time prekeys. The server checks that every key is on the curve and that both signatures
are valid. `createdAt` is missing in the old form.

Returns `201 { "username" }`. Errors: `400 invalid_request`, `400 invalid_keys`, `409 username_taken`, also for
the name of a deleted account, and `503 server_full` when the database has reached its size limit.

## Login

There are no passwords. A client proves it holds the identity signing key.

### `POST /api/login/challenge`

Send `{ "username" }`. Returns `200 { "challenge", "expiresAt" }`. The challenge is 32 random bytes,
works once, and expires after 60 seconds. Errors: `404 unknown_user`, and `429 rate_limited` after 60 different names in an hour that
do not exist. After that, asking for an existing name fails as well.

### `POST /api/login`

Send `{ "username", "challenge", "signature" }`. The challenge is used up even if the signature is
wrong.

Returns `200 { "username", "sessionId", "signedPrekeyId", "oneTimePrekeysRemaining" }` and sets the session cookie. Every failure
returns `401 login_failed`.

A login lasts 24 hours at most, and ends after 2 hours without a request or an open connection. Logging in again as the same user in the same
browser ends the login before.

The cookie is `HttpOnly` and `SameSite=Strict`. It is also `Secure` when every allowed origin uses
HTTPS.

### `POST /api/logout`

Ends the session and closes its WebSocket connections. Returns `204`.

## Logins and account

These need login too.

### `GET /api/sessions`

Lists the account's logins, newest first:

```json
{
  "sessions": [
    {
      "id": "<UUID>",
      "createdAt": 1798000000000,
      "lastUsedAt": 1798000060000,
      "isCurrent": true,
      "isConnected": true
    }
  ]
}
```

The ID only names a login, and cannot be used to log in. There is no IP address or browser name, because the server does not store them. The last use
is known to the minute.

### `DELETE /api/sessions/:id` and `DELETE /api/sessions`

The first ends one login, the second all except the current one. Their WebSocket connections close at once. Returns `204`. Error:
`404 unknown_session`, also for the login of another user.

### `DELETE /api/account`

Send `{ "challenge", "signature" }`, with a new login challenge signed with the label for account deletion. The cookie alone is not enough.

Deletes the keys, logins, blocks and all waiting messages from and to this user. Only the username stays, so that nobody else can
take it. Returns `204`. Error: `403 not_confirmed`.

## Users and prekeys

These endpoints require login, and return `401 not_logged_in` without it.

### `GET /api/users/:username`

Checks whether a user exists. Only exact names work, so nobody can list all users, and asking for many different names that
do not exist is limited. Returns
`200 { "username" }`. Error: `404 unknown_user`.

### `GET /api/users/:username/identity`

Returns the same as a bundle, without `oneTimePrekey`, and uses up nothing. The app asks for its own user, to see which keys others are
given. Errors: `404 unknown_user`, `403 blocked`.

### `POST /api/users/:username/bundle`

Returns a user's public keys. This is a `POST` because each call uses up a one-time prekey.

```json
{
  "username": "bob",
  "identityKey": "...",
  "identityKeySignature": "...",
  "signingKey": "...",
  "signedPrekey": {
    "keyId": 1,
    "createdAt": 1798000000000,
    "publicKey": "...",
    "signature": "..."
  },
  "oneTimePrekey": { "keyId": 7, "publicKey": "..." }
}
```

`createdAt` is `null` for a prekey in the old form.

`oneTimePrekey` is `null` when none remain, or when you already got 10 from this user within an hour. The owner is
told how many are left, with a `prekeys` message. Errors: `404 unknown_user`, and `403 blocked` if either of you blocked
the other.

**Clients must verify both signatures themselves**, and users must compare their safety number
outside the app. A hacked server could return its own keys.

### `POST /api/prekeys`

Adds one-time prekeys: `{ "oneTimePrekeys": [{ "keyId", "publicKey" }] }`. Up to 100 per request and
200 unused in total. Returns `201 { "oneTimePrekeysRemaining" }`.

If any key or key ID was uploaded before, or there would be too many, nothing is saved and the answer
is `409 prekeys_rejected`.

### `PUT /api/signed-prekey`

Replaces the signed prekey: `{ "keyId", "createdAt", "publicKey", "signature" }`. The ID has to be higher than the one before. Returns
`204`. Errors: `400 invalid_keys`, `409 prekeys_rejected`.

## Blocking

These need login as well.

### `PUT /api/blocks/:username`

Blocks a user. The server then refuses every message, typing signal and request for keys between the two of you, **in both
directions**, and deletes the messages from them that were still waiting for you. Blocking someone twice changes nothing.

Returns `204`. Errors: `400 invalid_request` for yourself, `404 unknown_user`, `409 too_many_blocks` after 1,000.

### `DELETE /api/blocks/:username`

Ends it. Returns `204`, also if the user was not blocked. Error: `404 unknown_user`.

## Files

All of these need login. The server stores what it is given and cannot tell whether it is encrypted. The app encrypts each file first, see
[MESSAGE_FORMAT.md](MESSAGE_FORMAT.md#files).

The ID is the SHA-256 of a random 32-byte token, as 64 hex digits. The token travels only inside encrypted messages, so knowing an ID is not
enough to fetch a file.

### `PUT /api/files/:id`

The body is the encrypted file, as raw bytes, with a `Content-Length`. Returns `200 { "expiresAt" }`. Repeating an upload stores nothing twice and
only starts the time again. If the connection breaks, nothing of the upload stays.

| Error                  | Meaning                                                     |
| ---------------------- | ----------------------------------------------------------- |
| `400 invalid_request`  | The ID is not valid, or the file is empty                   |
| `409 quota_exceeded`   | This user has reached the limit for files                   |
| `409 id_taken`         | Another user has a file with this ID                        |
| `411 length_required`  | There is no `Content-Length`                                |
| `413 too_large`        | More than 25 MiB of content                                 |
| `429 too_many_uploads` | Three uploads of this user are running, or this one already |
| `503 server_full`      | All files together have reached the limit                   |

### `GET /api/files/:id`

Send the token as base64 in the header `X-File-Token`. It is not part of the address, because addresses end up in logs. Returns the encrypted bytes.
Error: `404 unknown_file`, for a wrong token as well as for a file that does not exist.

### `DELETE /api/files/:id`

Only for the user who uploaded it. Returns `204`. Error: `404 unknown_file`, also for the file of someone else.

There is no endpoint for contacts, requests, groups, timers, reactions, read receipts or profiles. All of them are inside encrypted
messages, see [MESSAGE_FORMAT.md](MESSAGE_FORMAT.md#content).

## WebSocket: `/ws`

The connection needs the session cookie and an `Origin` header from the allowed list. The server
answers `401` without a valid session, `403` for a wrong or missing origin, and `429` when there are
too many connections. All messages are JSON text.

### Client to server

| Message                                      | Meaning                                                                         |
| -------------------------------------------- | ------------------------------------------------------------------------------- |
| `{ "type": "send", "ref", "to", "payload" }` | Queue an encrypted payload. `ref` is any 1–64 characters, returned in the reply |
| `{ "type": "ack", "id" }`                    | The message is safely stored, so the server can delete it                       |
| `{ "type": "typing", "to" }`                 | You are writing to this user. Passed on if they are connected, never stored     |
| `{ "type": "online", "to", "isAsking" }`     | You are online, and may ask whether they are. Passed on like `typing`           |
| `{ "type": "ping" }`                         | Asks for a `pong`, to find out whether the connection still works               |

There is no sender field. The server takes the sender from the session and refuses messages that try
to name one.

### Server to client

| Message                                                      | Meaning                                                                                       |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `{ "type": "queued", "ref", "id", "expiresAt" }`             | The message is saved in the queue, and deleted then if nobody has collected it                |
| `{ "type": "message", "id", "from", "payload", "queuedAt" }` | A message for you                                                                             |
| `{ "type": "error", "ref"?, "error" }`                       | A request failed                                                                              |
| `{ "type": "typing", "from" }`                               | This user is writing to you                                                                   |
| `{ "type": "online", "from", "isAsking" }`                   | This user is online, and may be asking for an answer                                          |
| `{ "type": "pong" }`                                         | The answer to `ping`                                                                          |
| `{ "type": "prekeys", "remaining" }`                         | How many of your one-time prekeys are left. Sent on connecting, and when someone asks for one |
| `{ "type": "login", "id" }`                                  | Someone logged in to your account. `id` is the one in the list of logins                      |

Errors: `invalid_message`, `unknown_user`, `queue_full`, `blocked`, `rate_limited`, `internal_error`. The `ref`
is only present when a `send` message was understood. `blocked` does not say who blocked whom. A `typing` or `online` message that
cannot be passed on gets no answer, so nobody learns from the server who is connected. `queue_full` stands for every limit on waiting messages.

The server closes the connection with code `4001` when the session ends, `1009` when a frame is too large, `1001` when it is
stopped, and `1013` when the database was busy. After the last two, the app should connect again.

### Delivery

- Messages are saved before they are delivered, and deleted when the recipient acknowledges them.
- Waiting messages are sent on connection, oldest first. At most 50 can be unacknowledged at a time.
- A client that leaves more than 4 MiB of replies unread is disconnected.
- A message can arrive **more than once**, for example if the connection drops before the
  acknowledgement. Clients must drop repeated message IDs from the encrypted message header.
- With several connections, each one receives every message, and the first acknowledgement deletes it.
- Unacknowledged messages are deleted after 30 days, or earlier if `MESSAGE_DAYS` says so. `expiresAt` in the reply to the sender says when. Files
  are deleted after the same time.

## Limits

| What                                   | Limit                     |
| -------------------------------------- | ------------------------- |
| HTTP body                              | 32 KiB                    |
| Encrypted payload                      | 32 KiB                    |
| WebSocket frame                        | 48 KiB                    |
| Waiting messages, sender to recipient  | 500                       |
| Waiting messages of one sender         | 5,000, and 20 MiB         |
| One file                               | 25 MiB                    |
| Files per user                         | 1,000, and 250 MiB        |
| Uploads at once, per user              | 3                         |
| Uploads per user                       | 100 per hour              |
| Fetching and deleting files, per user  | 120 per minute            |
| Database                               | 1 GiB (`MAX_DATABASE_MB`) |
| All files                              | 4 GiB (`MAX_FILES_MB`)    |
| Connections per user                   | 5                         |
| Registrations per IP address           | 20 per hour               |
| Login requests per IP address          | 30 per minute             |
| WebSocket connections per user         | 30 per minute             |
| Names that do not exist, per user      | 60 per hour               |
| The same at the login, per IP address  | 60 per hour               |
| User and identity lookups per user     | 60 per minute             |
| Bundles per user                       | 30 per minute             |
| One-time prekeys of one user, per user | 10 per hour               |
| Prekey uploads per user                | 10 per minute             |
| Listing and ending logins, per user    | 60 per minute             |
| WebSocket messages per user            | 600 per minute            |
| Blocking and unblocking, per user      | 60 per minute             |
| Users that one user can block          | 1,000                     |

Acknowledging a waiting message does not count as a WebSocket message, so a long queue can always be
emptied.

Going over a rate limit returns `429 rate_limited`. Counters are held in memory. For IPv6, a whole /64 network counts as one address.

Behind a reverse proxy, set `TRUSTED_PROXIES` to its address. Only then does the server believe the `X-Forwarded-For` header. Without it, all users
share one address and its limits. With a wrong value, anyone can invent addresses.

## Health

`GET /health` returns `200 { "status": "ok" }`, or `503` if the database does not work.

## Page and scripts

Files under `/assets` have their content's hash in the name, so browsers keep them for a year. They are sent with Brotli if the browser accepts it. The
precompressed files come from the build, so nothing secret is ever compressed together with text of others.

## Metrics

With `METRICS_PORT`, a second server answers `GET /metrics` in the text format of Prometheus, only for programs on the same computer, unless
`METRICS_HOST` is set. With `compose.monitoring.yaml`, other containers of this setup can reach it, but nobody outside. It has numbers of users online, connections, files, events, answers, times and free space, but no name, address, key or token.
[DEPLOYMENT.md](DEPLOYMENT.md#monitoring) lists them.

## What the server cannot check

The payload is opaque. The server cannot tell whether it is really encrypted, so clients are
responsible for only sending the output of `sealMessage`.
