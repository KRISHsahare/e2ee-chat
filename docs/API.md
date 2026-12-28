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
| Device list             | `e2ee-chat/v1/signature/device-list`      | `deviceList`      |
| Device proof            | `e2ee-chat/v1/signature/device-proof`     | `deviceProof`     |
| New device is ready     | `e2ee-chat/v1/signature/device-linked`    | `deviceLinked`    |
| Recovery                | `e2ee-chat/v1/signature/recovery`         | `recovery`        |

The server never sees group changes, or the signature that a new device is ready. They travel inside encrypted messages.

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

Send `{ "username", "deviceId"? }`. Without `deviceId`, it is for the first device. Returns `200 { "challenge", "expiresAt" }`. The challenge is 32 random bytes,
works once, and expires after 60 seconds. Errors: `404 unknown_user`, `404 unknown_device`, also
for a removed one, and `429 rate_limited` after 60 different names in an hour that
do not exist. After that, asking for an existing name fails as well.

### `POST /api/login`

Send `{ "username", "deviceId"?, "challenge", "signature" }`, signed with the key of that device. The challenge is used up even if the signature is
wrong.

Returns `200 { "username", "sessionId", "deviceId", "signedPrekeyId", "oneTimePrekeysRemaining", "pushKey", "largeGroups" }` and sets the session cookie. Every failure
returns `401 login_failed`.

`pushKey` is the public key that a browser needs for [pushes](#pushes), in Base64url. It is `null` if they are off.

`largeGroups` says whether apps should offer new groups of up to 50 members. The server cannot enforce it, because it is not told about groups.

A login lasts 24 hours at most, and ends after 2 hours without a request or an open connection. Logging in again as the same user in the same
browser ends the login before.

The cookie is `HttpOnly` and `SameSite=Strict`. It is also `Secure` when every allowed origin uses
HTTPS.

### `POST /api/logout`

Ends the session, closes its WebSocket connections and deletes the push address of the device. Returns `204`.

## Logins and account

These need login too.

### `GET /api/sessions`

Lists the account's logins, newest first:

```json
{
  "sessions": [
    {
      "id": "<UUID>",
      "deviceId": "<32 hex digits>",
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

The first ends one login, the second all except the current one. Their WebSocket connections close at once, and the push addresses of their devices are deleted. Returns `204`. Error:
`404 unknown_session`, also for the login of another user.

### `DELETE /api/account`

Send `{ "challenge", "signature" }`, with a new login challenge signed with the label for account deletion and the key of the
account. The cookie alone is not enough, and a linked device cannot do it.

Deletes the keys, logins, blocks and all waiting messages from and to this user. Only the username stays, so that nobody else can
take it. Returns `204`. Error: `403 not_confirmed`.

## Devices

An account can have several devices, each with its own keys, prekeys, logins and queue. **By default the server accepts only one**, until someone independent has reviewed the
[design](MULTIDEVICE_ARCHITECTURE.md). The setting is `devicesPerUser` in `config.ts`. The web app uses these
endpoints only where linking is switched on.

The keys from the registration are the identity of the account and the keys of its **first device**. Only that one adds and removes devices, by signing a new list. There is no endpoint that does it
without the signature.

The **ID of a device** is the first 16 bytes, as 32 hex digits, of the SHA-256 over `e2ee-chat/v1/hash/device-id`, a zero byte, its identity key and its signing key.

### `PUT /api/devices`

Only for the first device. Send `{ "list", "signature" }`. `list` is a text, because the signature covers exactly its characters:

```json
{
  "v": 1,
  "user": "alice",
  "number": 2,
  "prev": "<hash of the list before, or null in number 1>",
  "at": 1798000000000,
  "account": { "identityKey": "...", "signingKey": "..." },
  "recovery": null,
  "devices": [
    {
      "id": "<32 hex digits>",
      "identityKey": "...",
      "signingKey": "...",
      "identityKeySignature": "...",
      "proof": "<signature>",
      "addedAt": 1798000000000
    }
  ]
}
```

- It has to be written without spaces, as `JSON.stringify` does. No field may appear twice, and none may be unknown.
- `signature` is made with the account's signing key. `proof` is made by the device itself, over the account's signing key (65 bytes) and then the username.
- `prev` is the SHA-256 over `e2ee-chat/v1/hash/device-list`, a zero byte, and the text of the list before.
- `recovery` is `null` or a public key, whose private half is in the user's recovery file. See [recovery](#recovery).

A device that is new in the list is added, and has to log in and upload prekeys before others can write to it. A device that is missing is removed **at once**: its logins and connections end, and its prekeys and
waiting messages are deleted. It can never be added again.

Returns `200 { "number" }`. Sending the newest list again changes nothing.

| Error                  | Meaning                                                                                                   |
| ---------------------- | --------------------------------------------------------------------------------------------------------- |
| `400 invalid_list`     | A signature, key, ID or field is wrong, the first device is missing, or the date is more than a day ahead |
| `403 not_first_device` | A linked device asked                                                                                     |
| `409 outdated_list`    | The number is not higher than the newest, or `prev` does not fit. The answer has the newest `number`      |
| `409 device_removed`   | The list has a device that was removed before                                                             |
| `409 too_many_devices` | A new device would be one too many                                                                        |
| `503 server_full`      | There is no room for a new device. Removing one still works                                               |

A number may skip some. That happens after the server went back to a backup, when the first device knows newer lists.

### `GET /api/devices`

The account's own devices, the first one first. `number` is `0` as long as there is no signed list.

```json
{
  "number": 2,
  "limit": 3,
  "devices": [
    {
      "id": "<32 hex digits>",
      "isFirst": true,
      "isReady": true,
      "oneTimePrekeysRemaining": 87,
      "isCurrent": true,
      "isConnected": true
    }
  ]
}
```

`isReady` is `false` until the device has uploaded a signed prekey. `limit` is how many devices an account may have.

### Linking: `/api/links`

A mailbox for the four messages between a first and a new device. They are encrypted with keys from a code that the server never sees. It is held in memory, so a restart ends it. The steps are in the
[architecture](MULTIDEVICE_ARCHITECTURE.md#linking).

| Request                                         | Who                                                            | Answer                                                                                                                               |
| ----------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/links`                                | Anyone                                                         | `200 { "isOn" }`, whether linking is allowed here                                                                                    |
| `POST /api/links` with `{ "id", "offer" }`      | The first device, logged in                                    | `201 { "expiresAt" }`. Ends an earlier one of this user. `403 linking_off` or `not_first_device`, `409 link_used`, `503 server_full` |
| `GET /api/links/:id/:part`                      | Whoever knows the ID                                           | `200 { "message", "expiresAt" }`. `message` is `null` until it is there                                                              |
| `PUT /api/links/:id/:part` with `{ "message" }` | Whoever knows the ID. `answer` needs the login that started it | `204`. `409 link_used` if there is another one, `409 link_order` if the one before is missing                                        |
| `DELETE /api/links/:id`                         | Whoever knows the ID                                           | `204`, also if there is none                                                                                                         |

`:part` is `offer`, `request`, `answer` or `done`. The ID has 32 hex digits. A link lives for five minutes, and for five more after the answer. After that, everything returns `404 unknown_link`.

### Recovery

For someone who has lost the first device but has the [recovery file and its code](MULTIDEVICE_ARCHITECTURE.md#losing-the-first-device). No login, because there is none any more. The limits are those of the login.

| Request                                                     | Who       | Answer                                                                                                               |
| ----------------------------------------------------------- | --------- | -------------------------------------------------------------------------------------------------------------------- |
| `GET /api/recovery/:username`                               | Anyone    | `200 { "number", "list", "signature" }`, the last list. `404 unknown_user` or `unknown_list`                         |
| `POST /api/recovery` with `{ "registration", "signature" }` | Anyone    | `200 { "username" }`. `400 invalid_keys`, `403 recovery_refused`. Sending the same again gives the same answer       |
| `GET /api/users/:username/recovery`                         | Logged in | `200 { "list", "listSignature", "signature" }`, so that contacts can check it. `404 not_recovered` or `unknown_user` |

`registration` is the same as for [registering](#registration), with new keys. `signature` is made with the recovery key, with the label `e2ee-chat/v1/signature/recovery`, over:

```text
SHA-256 of the last list (32 bytes, as in prev) || identity key (65) || signing key (65) || username
```

So it works once, for these keys and this account. The server then replaces the account's keys, removes all devices with their logins, prekeys and waiting messages, and deletes the lists. The new device signs a list with number 1.
Blocks and files stay. **Apps must not trust the server's word:** they check the signature with the recovery key in the last list that they knew, and still ask the user about the new keys.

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

This is always the **first** device, so that apps which know no others go on working.

### `POST /api/users/:username/bundles`

The keys of all devices of a user, except the one that asks: `200 { "username", "number", "devices": [...] }`. Each has an `id` and the same keys as above. `signedPrekey` is `null` while a
device is not ready. This uses up a one-time prekey of each device, and counts as one request for both limits. Errors as above.

`number` is the list that the server believes to be the newest. **Apps must get that list, check it, and use only the devices in it.**

### `GET /api/users/:username/devices` and `GET /api/users/:username/devices/:number`

The newest signed list of a user, or an older one: `200 { "number", "list", "signature" }`, exactly as it was signed. The last 100 are kept. Errors: `404 unknown_user`, `404 unknown_list`, `403 blocked`.

### `POST /api/prekeys`

Adds one-time prekeys, for the device that is logged in: `{ "oneTimePrekeys": [{ "keyId", "publicKey" }] }`. Up to 100 per request and
200 unused in total. Returns `201 { "oneTimePrekeysRemaining" }`.

If any key or key ID was uploaded before, or there would be too many, nothing is saved and the answer
is `409 prekeys_rejected`.

### `PUT /api/signed-prekey`

Replaces the signed prekey of the device that is logged in, whose key has to sign it: `{ "keyId", "createdAt", "publicKey", "signature" }`. The ID has to be higher than the one before. Returns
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

## Calls

Off, unless the server has a relay in its [settings](DEPLOYMENT.md#calls). The server only gives out logins for the relay. Everything else about a call is inside encrypted messages.

### `GET /api/calls`

Returns `{ "isOn": false }`. Needs no login.

### `POST /api/calls/relay`

Needs a login. Returns `{ "urls": ["turn:relay.example:3478"], "username": "1766700000:9f…", "credential": "…" }`, which works for 6 hours. The name is the end time and a number that stays the same for one account for up to 6 hours, so the relay does not learn who calls. Fails with `403 calls_off`.

## WebSocket: `/ws`

The page adds its version, as in `/ws?app=1`. Without it, or if it is not a number of up to 6 digits, it counts as 0. The connection needs the session cookie and an `Origin` header from the allowed list. The server
answers `401` without a valid session, `403` for a wrong or missing origin, and `429` when there are
too many connections. All messages are JSON text.

### Client to server

| Message                                                           | Meaning                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{ "type": "send", "ref", "to", "payload", "device"?, "about"? }` | Queue an encrypted payload. `ref` is any 1–64 characters, returned in the reply. `device` is `{ "id", "list" }`: the device it is for, and the number of the list that you know. Without it, the message goes to the first device. `about` is `message`, `group`, `contact` or `call`, for a push. Apps send it only if `pushKey` is not `null`. It is not stored |
| `{ "type": "ack", "id" }`                                         | The message is safely stored, so the server can delete it                                                                                                                                                                                                                                                                                                         |
| `{ "type": "typing", "to" }`                                      | You are writing to this user. Passed on if they are connected, never stored                                                                                                                                                                                                                                                                                       |
| `{ "type": "online", "to", "isAsking" }`                          | You are online, and may ask whether they are. Passed on like `typing`                                                                                                                                                                                                                                                                                             |
| `{ "type": "ping" }`                                              | Asks for a `pong`, to find out whether the connection still works                                                                                                                                                                                                                                                                                                 |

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
| `{ "type": "devices", "number" }`                            | There is a new signed list of your own devices                                                |

Errors: `invalid_message`, `unknown_user`, `unknown_device`, `devices_changed`, `queue_full`, `blocked`, `rate_limited`, `internal_error`. The `ref`
is only present when a `send` message was understood. `internal_error` with a `ref` means that the message was not stored, for example because the disk is full. The app says so and tries again. `blocked` does not say who blocked whom. A `typing` or `online` message that
cannot be passed on gets no answer, so nobody learns from the server who is connected. `devices_changed` means that you know an old list. It has the newest number as `list`. `queue_full` stands for every limit on waiting messages.

The server closes the connection with code `4002` right after it opened if the page is older than `oldestApp` in its config. It delivers and accepts nothing before. The page must then stop trying and ask for a reload.

The server closes the connection with code `4001` when the session ends, `1009` when a frame is too large, `1001` when it is
stopped, and `1013` when the database was busy. After the last two, the app should connect again.

### Delivery

- Messages are saved before they are delivered, and deleted when the recipient's device acknowledges them. Every device has a queue of its own.
- Waiting messages are sent on connection, oldest first. At most 50 can be unacknowledged at a time.
- A client that leaves more than 4 MiB of replies unread is disconnected.
- A message can arrive **more than once**, for example if the connection drops before the
  acknowledgement. Clients must drop repeated message IDs from the encrypted message header.
- With several connections of one device, each one receives every message, and the first acknowledgement deletes it.
- Unacknowledged messages are deleted after 30 days, or earlier if `MESSAGE_DAYS` says so. `expiresAt` in the reply to the sender says when. Files
  are deleted after the same time.

## Limits

| What                                   | Limit                                     |
| -------------------------------------- | ----------------------------------------- |
| HTTP body                              | 32 KiB                                    |
| Encrypted payload                      | 32 KiB                                    |
| WebSocket frame                        | 48 KiB                                    |
| Waiting messages, sender to one device | 500                                       |
| Waiting messages of one sender         | 5,000, and 20 MiB                         |
| One file                               | 25 MiB                                    |
| Files per user                         | 1,000, and 250 MiB                        |
| Uploads at once, per user              | 3                                         |
| Uploads per user                       | 100 per hour                              |
| Fetching and deleting files, per user  | 120 per minute                            |
| Database                               | 1 GiB (`MAX_DATABASE_MB`)                 |
| All files                              | 4 GiB (`MAX_FILES_MB`)                    |
| Connections per device                 | 5                                         |
| Devices per user                       | 1 (`devicesPerUser`)                      |
| Signed device lists per user           | 20 per hour                               |
| Linking requests per IP address        | 300 per minute                            |
| One message for linking                | 12 KiB                                    |
| Links at the same time, all users      | 500                                       |
| Registrations per IP address           | 20 per hour                               |
| Login requests per IP address          | 30 per minute                             |
| WebSocket connections per user         | 30 per minute                             |
| Names that do not exist, per user      | 60 per hour                               |
| The same at the login, per IP address  | 60 per hour                               |
| User and identity lookups per user     | 60 per minute                             |
| Bundles per user                       | 30 per minute, 150 with `LARGE_GROUPS`    |
| One-time prekeys of one user, per user | 10 per hour                               |
| Prekey uploads per user                | 10 per minute                             |
| Listing logins and devices, per user   | 60 per minute                             |
| WebSocket messages per device          | 600 per minute, 2,000 with `LARGE_GROUPS` |
| Logins for the relay, per user         | 60 per hour                               |
| Changes of the push address, per user  | 30 per minute                             |
| Pushes to a device that stays away     | 5, one per minute                         |
| Blocking and unblocking, per user      | 60 per minute                             |
| Users that one user can block          | 1,000                                     |

Acknowledging a waiting message does not count as a WebSocket message, so a long queue can always be
emptied.

Going over a rate limit returns `429 rate_limited`. Counters are held in memory. For IPv6, a whole /64 network counts as one address.

Behind a reverse proxy, set `TRUSTED_PROXIES` to its address. Only then does the server believe the `X-Forwarded-For` header. Without it, all users
share one address and its limits. With a wrong value, anyone can invent addresses.

## Pushes

Only if the operator has turned them on. The [design](PUSH_NOTIFICATION_SECURITY.md) says who learns what. These need a login, and concern the device that is logged in.

### `PUT /api/push`

Send `{ "endpoint", "kinds" }`. `endpoint` is the address from the browser, at most 2,048 characters, and only at the push services of Google, Mozilla, Apple or Microsoft. `kinds` is a list of `message`, `group`, `contact`, `call` and `security`. It replaces what the device had before. Send it again with each connection, or it is deleted after 30 days. Returns `204`. Errors: `400 invalid_request` and `403 push_off`.

### `DELETE /api/push`

Deletes the address. Returns `204`, also if there was none.

## Health

`GET /health` returns `200 { "status": "ok" }`, or `503` if the database cannot be read, for example because another program has locked it, or if less than 1 MB of disk space is left.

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
