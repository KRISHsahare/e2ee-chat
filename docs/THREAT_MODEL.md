# Threat model

> **This is an educational project and has not been audited.** Do not rely on it to protect real
> secrets. If you need secure messaging, use an established, reviewed app such as Signal.

This document describes the intended design. The encryption library and the server exist, but the web
app does not use them yet, so the app does not provide these protections today.

## What we protect

The protected asset is the **contents of messages**. Messages are encrypted on the sender's device
and decrypted on the recipient's device. The server only stores and forwards ciphertext.

| Attacker                        | What they can do                                      | Goal                         |
| ------------------------------- | ----------------------------------------------------- | ---------------------------- |
| Curious server operator         | Read the database, logs and all traffic through it    | Cannot read message contents |
| Attacker who steals server data | Copy the database and everything stored on the server | Cannot read message contents |
| Someone watching the network    | Record traffic between clients and the server         | Cannot read message contents |

### Conditions

- **Users must verify each other's keys.** The server distributes public keys, so a hacked server
  could hand out its own key and sit in the middle of a conversation. Encryption alone does not stop
  this; users need a way to compare keys outside the app.
- **The client code must be genuine.** See "Malicious JavaScript" below.
- **Both devices must be trustworthy.** Plaintext and private keys exist on them.

## What we do not protect

### Metadata

The server can see who talks to whom, when, how often, and the approximate size of each message. It
also sees IP addresses. Someone watching the network can see IP addresses, timing and traffic size.

The database holds usernames, public keys, login sessions, and the sender, recipient, time and size of
every message that is still waiting. Messages are deleted when the recipient acknowledges them. The
server's logs do not contain usernames or message bodies.

### A compromised device

Malware, a malicious browser extension, or a person with access to an unlocked device can read
messages and steal keys. Encryption between devices cannot help once a device is compromised.

### Malicious JavaScript from the server

The browser downloads the app from the server each time it loads. A hacked or dishonest server can
send altered code that leaks messages or keys, and the user is unlikely to notice. **This limits the
protection against a hacked server:** data it has already stored stays unreadable, but users who load
the page while it is serving malicious code are not protected.

### Past messages, if a private key is stolen

There is no forward secrecy. Each pair of users keeps the same key, so anyone who obtains a private
key can read every message between those users, including old messages they recorded.

### Also out of scope

- **Replays:** the server can deliver a genuine message twice. Clients must drop repeated message
  IDs; the crypto library does not do this.
- **Availability:** the server can delay, drop or refuse to deliver messages.
- **Recipients:** a recipient can copy, screenshot or share anything they receive.

## Rules that follow from this

- The server never receives plaintext or private keys, and never logs message bodies.
- `packages/crypto` contains no UI or network code, so it can be reviewed and tested on its own.
- Use well-reviewed cryptographic primitives. Never invent new ones.
- Production traffic must use TLS, as a second layer that also hides some metadata from the network.

Update this document whenever a change affects any of these claims.
