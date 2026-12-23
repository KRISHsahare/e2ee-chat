# Server API

How clients use these endpoints is described in [PROTOCOL.md](PROTOCOL.md).

The server stores public keys and forwards encrypted messages. It never needs a private key or
plaintext, and no endpoint has a field for either.

- The HTTP API takes and returns JSON, under `/api`. Send `Content-Type: application/json`.
- Bytes are standard base64 with padding.
- Public keys are 65-byte uncompressed P-256 points. Signatures are 64-byte ECDSA P-256 with SHA-256.
- Usernames are 3 to 32 characters: `a-z`, `0-9` and `_`.
- Unknown fields are refused, not ignored.
- Errors look like `{ "error": "code" }`.

The server also hosts the built web page from `apps/web/dist`. Every response has a strict Content
Security Policy, which is explained in [THREAT_MODEL.md](THREAT_MODEL.md).

## Signatures

A signature covers a label, one zero byte, and then the data. `sign` in `packages/crypto` adds the
label.

| Signs             | Label                                    | `sign` purpose   |
| ----------------- | ---------------------------------------- | ---------------- |
| Identity ECDH key | `e2ee-chat/v1/signature/ecdh-public-key` | `ecdhPublicKey`  |
| Signed prekey     | `e2ee-chat/v1/signature/signed-prekey`   | `signedPrekey`   |
| Login challenge   | `e2ee-chat/v1/signature/login-challenge` | `loginChallenge` |

## Registration

### `POST /api/register`

```json
{
  "username": "alice",
  "identityKey": "<ECDH public key>",
  "identityKeySignature": "<signature of identityKey>",
  "signingKey": "<ECDSA public key>",
  "signedPrekey": { "keyId": 1, "publicKey": "<ECDH public key>", "signature": "<signature>" },
  "oneTimePrekeys": [{ "keyId": 1, "publicKey": "<ECDH public key>" }]
}
```

Up to 100 one-time prekeys. The server checks that every key is on the curve and that both signatures
are valid.

Returns `201 { "username" }`. Errors: `400 invalid_request`, `400 invalid_keys`, `409 username_taken`.

## Login

There are no passwords. A client proves it holds the identity signing key.

### `POST /api/login/challenge`

Send `{ "username" }`. Returns `200 { "challenge", "expiresAt" }`. The challenge is 32 random bytes,
works once, and expires after 60 seconds. Error: `404 unknown_user`.

### `POST /api/login`

Send `{ "username", "challenge", "signature" }`. The challenge is used up even if the signature is
wrong.

Returns `200 { "username", "oneTimePrekeysRemaining" }` and sets the session cookie, which lasts 24
hours. Every failure returns `401 login_failed`.

The cookie is `HttpOnly` and `SameSite=Strict`. It is also `Secure` when every allowed origin uses
HTTPS.

### `POST /api/logout`

Ends the session and closes its WebSocket connections. Returns `204`.

## Users and prekeys

These endpoints require login, and return `401 not_logged_in` without it.

### `GET /api/users/:username`

Checks whether a user exists. Only exact names work, so nobody can list all users. Returns
`200 { "username" }`. Error: `404 unknown_user`.

### `POST /api/users/:username/bundle`

Returns a user's public keys. This is a `POST` because each call uses up a one-time prekey.

```json
{
  "username": "bob",
  "identityKey": "...",
  "identityKeySignature": "...",
  "signingKey": "...",
  "signedPrekey": { "keyId": 1, "publicKey": "...", "signature": "..." },
  "oneTimePrekey": { "keyId": 7, "publicKey": "..." }
}
```

`oneTimePrekey` is `null` when none remain, or when you already got 10 from this user within an hour. The owner is
told how many are left, with a `prekeys` message. Error: `404 unknown_user`.

**Clients must verify both signatures themselves**, and users must compare their safety number
outside the app. A hacked server could return its own keys.

### `POST /api/prekeys`

Adds one-time prekeys: `{ "oneTimePrekeys": [{ "keyId", "publicKey" }] }`. Up to 100 per request and
200 unused in total. Returns `201 { "oneTimePrekeysRemaining" }`.

If any key or key ID was uploaded before, or there would be too many, nothing is saved and the answer
is `409 prekeys_rejected`.

## WebSocket: `/ws`

The connection needs the session cookie and an `Origin` header from the allowed list. The server
answers `401` without a valid session, `403` for a wrong or missing origin, and `429` when there are
too many connections. All messages are JSON text.

### Client to server

| Message                                      | Meaning                                                                         |
| -------------------------------------------- | ------------------------------------------------------------------------------- |
| `{ "type": "send", "ref", "to", "payload" }` | Queue an encrypted payload. `ref` is any 1–64 characters, returned in the reply |
| `{ "type": "ack", "id" }`                    | The message is safely stored, so the server can delete it                       |
| `{ "type": "ping" }`                         | Asks for a `pong`, to find out whether the connection still works               |

There is no sender field. The server takes the sender from the session and refuses messages that try
to name one.

### Server to client

| Message                                                      | Meaning                                                                                       |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `{ "type": "queued", "ref", "id" }`                          | The message is saved in the queue                                                             |
| `{ "type": "message", "id", "from", "payload", "queuedAt" }` | A message for you                                                                             |
| `{ "type": "error", "ref"?, "error" }`                       | A request failed                                                                              |
| `{ "type": "pong" }`                                         | The answer to `ping`                                                                          |
| `{ "type": "prekeys", "remaining" }`                         | How many of your one-time prekeys are left. Sent on connecting, and when someone asks for one |

Errors: `invalid_message`, `unknown_user`, `queue_full`, `rate_limited`, `internal_error`. The `ref`
is only present when a `send` message was understood.

The server closes the connection with code `4001` when the session ends, and `1009` when a frame is
too large.

### Delivery

- Messages are saved before they are delivered, and deleted when the recipient acknowledges them.
- Waiting messages are sent on connection, oldest first. At most 50 can be unacknowledged at a time.
- A client that leaves more than 4 MiB of replies unread is disconnected.
- A message can arrive **more than once**, for example if the connection drops before the
  acknowledgement. Clients must drop repeated message IDs from the encrypted message header.
- With several connections, each one receives every message, and the first acknowledgement deletes it.
- Unacknowledged messages are kept without a time limit.

## Limits

| What                                   | Limit          |
| -------------------------------------- | -------------- |
| HTTP body                              | 32 KiB         |
| Encrypted payload                      | 32 KiB         |
| WebSocket frame                        | 48 KiB         |
| Waiting messages, sender to recipient  | 500            |
| Connections per user                   | 5              |
| Registrations per IP address           | 20 per hour    |
| Login requests per IP address          | 30 per minute  |
| WebSocket connections per IP address   | 30 per minute  |
| User lookups per user                  | 60 per minute  |
| Bundles per user                       | 30 per minute  |
| One-time prekeys of one user, per user | 10 per hour    |
| Prekey uploads per user                | 10 per minute  |
| WebSocket messages per user            | 240 per minute |

Acknowledging a waiting message does not count as a WebSocket message, so a long queue can always be
emptied.

Going over a rate limit returns `429 rate_limited`. Counters are held in memory. Behind a reverse
proxy, all users share one IP address, so the per-IP limits need changing before deployment.

## Health

`GET /health` returns `200 { "status": "ok" }`, or `503` if the database does not work.

## What the server cannot check

The payload is opaque. The server cannot tell whether it is really encrypted, so clients are
responsible for only sending the output of `sealMessage`.
