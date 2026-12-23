# Threat model

> **This is an educational project and has not been audited.** Do not rely on it to protect real
> secrets. If you need secure messaging, use an established, reviewed app such as Signal.

This document describes what the app protects and what it does not. How it works is described in
[PROTOCOL.md](PROTOCOL.md).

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
  this; users must compare their safety number in person or on a call. The client remembers the first
  keys it sees for each user. If they change, it warns and sends nothing until the user accepts the new
  ones. It cannot tell whether the first ones were genuine, so **a user who never compares the number is
  not protected against a server that lied from the start.**
- **The client code must be genuine.** See "Malicious JavaScript" below.
- **Both devices must be trustworthy.** Plaintext and private keys exist on them.

## What we do not protect

### Metadata

The server can see who talks to whom, when, how often, and the exact length of each message, because
the app adds no padding. It also sees IP addresses, who is online, and how a conversation takes turns. Someone watching the network can see IP addresses, timing and traffic size.

The database holds usernames, public keys, login sessions, and the sender, recipient, time and size of
every message that is still waiting. Messages are deleted when the recipient acknowledges them. The
server's logs do not contain usernames or message bodies.

### A compromised device

Malware, a malicious browser extension, or a person with access to an unlocked device can read
messages and steal keys. Encryption between devices cannot help once a device is compromised.

Private keys are stored as non-extractable keys, so a script cannot copy them. It can still **use**
them while it runs in the page, and someone who copies the browser's files may be able to recover
them. The ratchet's root key is an exception: Web Crypto needs it as bytes, so a script could copy it.
The message history is stored in the browser **without extra encryption**. It is never uploaded.
Clearing the browser's data deletes the account and history, and they cannot be recovered.

### Injected JavaScript

A script hidden in a message could read everything and use the keys, which would defeat the encryption.
Several layers prevent this:

- Messages are shown as plain text only. Links and formatting are deliberately not supported, and ESLint
  refuses code that turns text into HTML.
- The Content Security Policy blocks everything except scripts, styles, images and connections from the
  app's own server. It also blocks inline scripts, `eval`, framing by other sites, and, in browsers with
  Trusted Types, the functions that turn text into HTML.
- The app loads nothing from other servers.

During development the policy is weaker, because Vite needs inline scripts. This does not stop altered
code from the server itself, as described next, or browser extensions.

### Malicious JavaScript from the server

The browser downloads the app from the server each time it loads. A hacked or dishonest server can
send altered code that leaks messages or keys, and the user is unlikely to notice. **This limits the
protection against a hacked server:** data it has already stored stays unreadable, but users who load
the page while it is serving malicious code are not protected.

### Stolen keys

Every message has its own key, which is deleted after use. If someone copies the keys from a device:

- **Earlier messages stay protected** (forward secrecy). Someone who also recorded all the encrypted
  traffic cannot decrypt what was already received.
- **Later messages become protected again** (post-compromise security), once both sides have exchanged new
  ratchet keys. This needs a message in each direction, and receipts count. It only works if the attacker
  has lost access to the device and does not interfere with the messages in between.

This has limits:

- **It protects the encrypted traffic, not the saved history.** The app keeps decrypted messages on the
  device so you can read them again, without extra encryption. Someone who controls the device can simply
  read that history. Deleting keys does not help there.
- **The identity key is not replaced.** Someone who steals it can start new conversations as that user.
- **Keys for messages that never arrived are kept**, up to 1,000 per session. A thief could use them for
  exactly those messages.
- **The first messages are weaker without a one-time prekey.** Messages sent before the first reply can then
  be decrypted by someone who later steals the recipient's long-term keys, because the signed prekey is
  never replaced.
- **Deleting a chat deletes your copy only.** The other user keeps theirs. Your browser also keeps the keys, the
  verification and the IDs of the messages, so that the chat can continue and repeats are still recognised.
- **Deleted may not mean erased.** The app deletes keys and messages from the browser's database, but cannot make sure
  that the browser or the disk keeps no old copy.

### Known weaknesses

Two reviews of the whole codebase in December 2026 found these and left them open. None of them alone reveals
the contents of messages.

**A dishonest server**

- **It can delay, drop or hold back messages.** The app shows how many are missing, but only once a later message from the
  same user arrives. It cannot notice that the newest ones are missing.
- **It can invent messages that cannot be read,** from any valid username. They appear as "Could not decrypt", and never
  contain text.
- **It can hold back one-time prekeys** by claiming that none are left. New conversations then start with the weaker
  protection described under "Stolen keys", and the app cannot tell.
- **It can make first messages unreadable.** The signature on the signed prekey does not cover its ID. If the server changes
  the ID, the recipient cannot open the message, while the sender sees "Sent".
- **It can raise a false alarm.** By sending made-up keys, it can trigger the key change warning. The user
  loses the verified mark and has to compare the number again.

**Other users**

- **Anyone can write to anyone.** There are no contact requests and no way to block a user.
- **One-time prekeys can be used up.** One user gets at most 10 an hour from another, and the app replaces them while it
  is online. Someone with many accounts can still empty the supply of a user who is offline, which weakens the first messages
  of new conversations, as described under "Stolen keys". Unused prekeys stay on the owner's device, so such an attack
  also uses up its storage.
- **A contact can start any number of sessions,** each of which takes some storage on the device.
- **Usernames can be guessed.** Sign-up, login and search all tell whether an exact name exists.
- **Message times come from the sender's clock.** Only times in the future are corrected.

**Running the server**

- **Accounts and logins cannot be ended.** Deleting an account removes it from the browser only. The server keeps the
  username and public keys, and the login stays valid for up to 24 hours.
- **It has no TLS of its own.** It has to run behind a proxy that provides HTTPS.
- **Behind a proxy, all users share the limits per IP address,** because the server then sees only the
  proxy's address. One person could use up everyone's sign-ups and logins. The proxy has to set its own limits.
- **Storage is not limited overall.** Someone with many accounts can fill the disk. Messages for a user who
  never returns are kept forever, together with who sent them and when.
- **The database file has the system's default permissions,** so other accounts on the same machine may
  be able to read the metadata in it.

### Also out of scope

- **Recipients:** a recipient can copy, screenshot or share anything they receive.

## Rules that follow from this

- The server never receives plaintext or private keys, and never logs message bodies.
- `packages/crypto` contains no UI or network code, so it can be reviewed and tested on its own.
- Use well-reviewed cryptographic primitives. Never invent new ones.
- Production traffic must use TLS, as a second layer that also hides some metadata from the network.

The Security Lab at `/lab.html` demonstrates several of these claims. ESLint and a browser test keep it
away from real accounts, conversations and the server's API.

Update this document whenever a change affects any of these claims.
