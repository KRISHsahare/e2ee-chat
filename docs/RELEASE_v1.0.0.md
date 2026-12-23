# E2EE Chat v1.0.0

The first release of an educational end-to-end encrypted web chat.

> **It has not been audited. Do not use it for real secrets.**

## What is in it

- One-to-one chat, encrypted in the browser with the Web Crypto API
- An X3DH-style handshake on P-256, so you can write to someone who is offline
- A Double Ratchet, which gives every message its own key
- Safety numbers with a QR code, and a warning that blocks sending when keys change
- A server that never receives private keys or readable messages, and deletes messages once delivered. It
  does store usernames, login sessions, and who sent each waiting message to whom and when
- A Security Lab with five demos: reading the server's records, tampering, replay, man in the middle,
  and stepping through the key ratchet
- A threat model, protocol description, message format and API reference

## Try it

```sh
docker compose up --build
```

Then open <http://localhost:3001>, or <http://localhost:3001/lab.html> for the lab.

## Known limits

- The server sees who writes to whom, when, and how long each message is.
- The server delivers the page's code, so a hacked server could send code that leaks messages.
- A server that swaps keys from the start is noticed only if users compare safety numbers.
- One device per user, with no backup.
- Browser tests run only in Chrome.

The full list is in the threat model, `docs/THREAT_MODEL.md`.

## Credits

The protocol follows Signal's [X3DH](https://signal.org/docs/specifications/x3dh/) and
[Double Ratchet](https://signal.org/docs/specifications/doubleratchet/) specifications, with the
differences listed in `docs/PROTOCOL.md`. It is not compatible with Signal, and not
affiliated with it.
