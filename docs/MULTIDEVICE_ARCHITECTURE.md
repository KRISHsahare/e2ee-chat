# Several devices: architecture

- **Status: the design for path A, approved on 25 December 2026.** Everything in it is built and tested: the [server](#server), [linking](#linking), messages, groups, history and recovery ([report](MULTIDEVICE_SYNC_REPORT.md)). **It is switched off, because nobody outside has reviewed the design.**
- The reasons are in the [decision](MULTIDEVICE_CRYPTO_DECISION.md). [How path B would differ](#the-same-with-path-b) is at the end.
- Today's protocol is in [PROTOCOL.md](PROTOCOL.md).

## In short

- **Every device has its own keys. Private keys never move.**
- **The first device signs a numbered list of all devices.** Contacts trust the list because they trust the first device. Safety numbers do not change.
- **A message is encrypted separately for each device**, with the ratchet that exists today. Groups work the same way.
- **Only the first device adds and removes devices.**
- The server stores and passes on. It can hold things back, but it cannot add a device.

## What assumes one device today

Checked in the code:

| Area              | Today                                                                                                   | Where                             |
| ----------------- | ------------------------------------------------------------------------------------------------------- | --------------------------------- |
| Account identity  | One ECDH and one signing key, both non-extractable. They are account and device in one                  | `crypto/handshake.ts`, `keys.ts`  |
| Prekeys           | In the row of the user, one set                                                                         | `server/database.ts`              |
| Login             | The one signing key signs a challenge                                                                   | `server/http-api.ts`              |
| Sessions          | Stored by contact and session ID                                                                        | `client/schema.ts`                |
| Message header    | Sender and recipient are usernames. The four keys of both users are authenticated                       | `crypto/message.ts`               |
| Delivery          | One queue for each user. The first "received" deletes the message for all                               | `server/store.ts` `deleteMessage` |
| Message ID        | Random, in the header. Receipts, replies and edits refer to it                                          | `crypto/message.ts`               |
| Safety number     | Hash of both keys and the username                                                                      | `crypto/safety-number.ts`         |
| Groups            | The signed list of changes names both keys of each member, and members sign with the key of the account | `client/groups.ts`                |
| Own sent messages | Exist only in the browser that sent them                                                                | `client/key-store.ts`             |
| Tabs              | Only one tab uses the account                                                                           | `client/chat-client.ts`           |

## Identities

| Term                 | What it is                                                                                                             |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **Account identity** | The two public keys of the **first device**, as today. Contacts remember them, and the safety number is made from them |
| **Account key**      | The signing key among them. It signs the device list                                                                   |
| **Device identity**  | Two own keys for each device: one for the handshake, one for signing. The first device uses the account identity       |
| **Device ID**        | The first 16 bytes of a labelled SHA-256 over both device keys. Nobody can choose it, and new keys mean a new ID       |
| **Recovery key**     | Optional. A signing key that exists only in a file, encrypted with a code                                              |

**Why the first device's key and not a new account key?** A new key would change every safety number. The price: the first device is special, and losing it is worse than losing another.

**Why does each device have its own identity?** Sharing one key would mean copying private keys. A removed device would still have them, and the whole account would need new ones.

## The signed device list

The list is a JSON text, signed exactly as it is written. Groups do the same today, so the code for it exists.

| Field      | Meaning                                                                              |
| ---------- | ------------------------------------------------------------------------------------ |
| `v`        | `1`                                                                                  |
| `user`     | The username, so that a list cannot be used for another account                      |
| `number`   | `1` for the first list, then one higher each time                                    |
| `prev`     | Hash of the list before, or `null`                                                   |
| `at`       | When it was signed. The first device signs a new one every week, as with prekeys     |
| `account`  | Both public keys of the account                                                      |
| `recovery` | The public recovery key, or `null`                                                   |
| `devices`  | For each: ID, both public keys, the signature that links them, the date, and `proof` |

- **Signature:** by the account key, with a new label, `e2ee-chat/v1/signature/device-list`.
- **`proof`:** the **device** signs the username and the account key, with a label of its own. So nobody can put another person's device into their own list.
- **Names of devices are not in it.** "Work laptop" is nobody's business. Names are sent encrypted, between the user's own devices only.

### What an app checks

1. The account keys are the ones known for this contact. Otherwise it is a changed identity, handled as today.
2. Signature, `user`, each proof and each device ID are right. **There is exactly one account key, and unknown fields are refused.**
3. `number` never goes down. The same number with another content is an alarm, because the first device signs each number once.
4. If the next number is there, `prev` has to match.
5. The first device is in the list. There are at most 10 devices, and no two have the same key.
6. The list is less than 45 days old. If not, messages go only to the first device (D6).

**A contact with a list never goes back to "no list".** Otherwise the server could undo everything by hiding it.

### How a new list becomes known

- The server says so when someone sends with an old number, and refuses that copy.
- **Without trusting the server:** every encrypted message contains the number and hash of the sender's own list. If a contact sees a higher number, the app asks for that list, and
  shows a warning if the server does not give it. Groups use this idea today.

## Registering and linking

**Registering** works as today, plus list number 1 with one device.

### Linking

> **About the picture in the request.** There, the phone scans a code that the **new** computer shows. We recommend the opposite. In February 2025, [Google described](https://cloud.google.com/blog/topics/threat-intelligence/russia-targeting-signal-messenger) how attackers
> sent Signal users such codes, hidden in fake group invitations. One scan linked the attacker's device. If the **old** device shows the code, there is nothing harmful to scan.
> The picture also shows a green tick while the text still says "Scanning". AEGIS shows success only after it happened.

Built on 25 December 2026, and switched off. The [user guide](DEVICE_LINKING_USER_GUIDE.md) shows it from the outside.

```mermaid
sequenceDiagram
  participant O as First device
  participant S as Server
  participant N as New device
  O->>O: Makes a random code, 160 bits
  O->>S: 1. Offer: username and account keys
  Note over O,N: The user scans or types the code. It never goes through the server
  S->>N: Offer
  N->>N: Creates and saves its own keys
  N->>S: 2. Request: its public keys and proof
  S->>O: Request
  Note over O: Checks the proof
  Note over O,N: N shows 20 digits. The user types them into O
  O->>O: Signs and saves the next device list
  O->>S: The list
  O->>S: 3. Answer: the list and its signature
  S->>N: Answer
  N->>N: Checks everything, then logs in and uploads prekeys
  N->>S: 4. Done: signature of its own key over the list
  S->>O: Done
  Note over O: Checks it. Only now it says "linked"
```

All four messages are encrypted. The server keeps them in memory for five minutes, takes each once and in this order, and forgets them at a restart.

- **The code** has 32 characters, like the recovery code of backups. It works once, for five minutes. A new one ends the old one.
- **The ID of the mailbox and two keys come from it** with HKDF and different labels, one key for each direction. Messages use AES-GCM and are bound to the ID and to their place, so none can be used as another.
- **The new device takes the account keys only from the offer,** never from the server.
- **The number** is the start of a SHA-512 over the mailbox ID, both account keys and both keys of the new device, as 20 digits (about 66 bits). It is typed, not only confirmed. After three wrong ones, linking ends.
- **Why not six digits?** The new device sees the account keys before it chooses its own. It could try keys until six digits fit. Shorter numbers need a protocol in which both sides commit first.
- **The list is saved before it is sent.** If the answer gets lost, the same list goes out again, so no number is signed twice. If the new device cannot get it any more, a further list without the device is signed.
- **The new device saves its keys before it sends them,** so it can go on after a reload.
- **Not a short code of six digits** instead of the long one either. The server could try them all. Preventing that takes a special protocol (PAKE), which Web Crypto does not have.
- **Never a link.** There is no address that opens linking, so none can be sent to anybody.
- **It is announced** in the list of security events, and as an alert on the other linked devices. Contacts learn it with the next message, and see it in their own security events.
- **Scanning** uses the reader in the browser, if it has one. No decoder was added. The page may ask for the camera only on a server where linking is on.

**Changed from the first design:** the offer comes first, the comparison is new, and "done" is a signature. It was meant to be the first message of a normal session between the two devices, which needs format 4.

**Checking lists in the app:** a linked device takes only higher numbers with a right signature, and checks `prev` if the number is the next one. Anything else is an alert and is ignored. The first device never takes a list from the
server. If the server has an older one, it sends its own again.

**A linked device never sends format 3.** Contacts would see its keys as a changed identity. To a contact with an old app, it says that only the first device can write.

## Keys and sessions of each device

- Each device has its own signed prekey, one-time prekeys and rotation. The rules stay the same.
- One request returns the keys of **all** devices of a user. Otherwise a group would need up to 57 requests for its first message, and 30 a minute are allowed.
- Sessions are stored by user, **device** and session ID, at most 5 for each device.
- One device's stolen session says nothing about another's.

## Message format 4

| Change                                                                            | Why                                                                        |
| --------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Version `0x04`, and new labels for all keys derived from the handshake            | A key must never belong to two versions                                    |
| Header: device IDs of sender and recipient                                        | The recipient knows which session is meant                                 |
| Authenticated but not sent: the keys of both **devices** and of both **accounts** | Binds a device to its account. If the server mixes them up, nothing opens  |
| **The same random message ID in all copies of one message**, except in groups     | Receipts, replies, edits and reactions work on every device as they do now |
| Content: number and hash of the sender's own list                                 | Finds lists that the server holds back                                     |

The ratchet, AES-GCM and the content types stay as they are. Groups keep their own message IDs, because equal IDs would show the server who is in a group.

**As built:** the content field is `list: { number, hash }`. The details are in [MESSAGE_FORMAT.md](MESSAGE_FORMAT.md#which-version-is-used). An app keeps a message in a format that it does not know, and reads it after an update.

## Sending and receiving

```mermaid
flowchart LR
  A1["Alice, phone"] --> B1["Bob, phone"]
  A1 --> B2["Bob, computer"]
  A1 -- "what I wrote" --> A2["Alice, computer"]
```

1. The app encrypts one copy for each device of the recipient, and one for each other own device. All are saved with the new ratchet states **in one transaction**, then sent.
2. The copy for own devices says to whom the message went. Only the user's own devices may send such a copy.
3. Each copy has the list number it was made for. If the list is newer, the server refuses it. The app checks the new list and makes the missing copies.
4. Each device confirms its own copy. The server deletes only that one.

| Status    | Meaning with several devices                                                 |
| --------- | ---------------------------------------------------------------------------- |
| Sent      | The server has all copies                                                    |
| Delivered | **At least one** device of the recipient has saved it                        |
| Read      | Seen on one device. The reader's other devices learn it, and clear the badge |

**Receipts:** "Delivered" goes only to the device that sent the message. "Read" goes to all of them.

**Offline:** every device has its own queue. A copy that nobody collects for 30 days is deleted, as today. If a device was away for longer, it says that messages are missing. Another own
device can then send the history again.

**Files** are uploaded once. Each copy contains the token and the key.

**Disappearing messages:** once it is read on one device, the time runs on all of the reader's devices, as soon as they hear of it.

**What own devices tell each other** (list in [MESSAGE_FORMAT.md](MESSAGE_FORMAT.md#what-devices-of-one-user-tell-each-other)): what was sent, edited, deleted, reacted to, pinned and read, contacts and blocks, timers, and the keys that were
seen first for someone. **Not told:** which contacts were compared, archived and muted chats, settings, and messages deleted only on one device. A mark for a compared contact comes along only with the history, from the first device.

**Order:** messages from one device stay in order. Messages written on two devices at the same moment are shown as they arrive, so two devices can show them the other way round. Nobody signs a common order, except for
[changes to groups](PROTOCOL.md#two-changes-at-the-same-moment).

## Removing a device

1. On the first device, the user removes it from the list. The app signs the next number **without** it.
2. The server ends its logins and deletes its prekeys and its waiting messages.
3. Contacts get the new list, end their sessions with it, and send it nothing more.
4. The removed device says that it was removed. An honest app then offers to delete its data.

- **No other key has to change**, because no two devices share one.
- **What it already has, it keeps.** The dialog has to say so. For a stolen device, only its passphrase helps.
- A linked device can always log out. It asks the first one to sign the new list.
- **Removing and revoking are the same step.** There is no separate list of bans, because a device ID never comes back.

## Groups

- **One encrypted copy for each device of each member.** With 20 members and 3 devices each, that is 57, plus 2 for own devices.
- **The list of changes does not change its format.** It names the account keys of the members, and those stay. The devices follow from each member's own list.
- **In the first version, only the first device joins, invites and manages.** Changes are signed with the account key, which linked devices do not have. They can read and write.
  Letting them manage would need a new kind of change that proves which devices were valid at that time.
- A new device joins the groups by getting the signed changes from the first device.

## Moving the history

- **Optional, and off at first.** The user chooses in the linking dialog.
- The first device makes the same content as for a backup: chats, contacts, people and groups, **without private keys, sessions and disappearing messages**. The strict checks for reading it exist.
- It is encrypted with a new random key like any file. Token and key go through the new session between the two devices. The new device deletes it from the server after reading it.
- **Marks for compared contacts** come along, because the account is the same.
- Files are not included in the first version. 25 MB is the limit for one upload, so long histories need parts.

## Losing the first device

| Situation                             | What happens                                                                                                                    |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Recovery file and code exist          | A new device proves itself with the recovery key and becomes the first device. All old devices are removed                      |
| No recovery file, but a linked device | That one goes on, but nobody can add or remove devices. After 45 days contacts stop writing to it (D6). A new account is needed |
| Neither                               | The account is lost, as today. A backup brings back the chats                                                                   |

**Why an extra recovery key?** The account key was made so that it can never be exported. This cannot be changed for existing accounts, so no backup can contain it. The recovery key is
new: made when the user asks for it, encrypted with a random code of 160 bits, written to a file, and then forgotten. Its public half is in the device list.

**As built:** the file is made under Security on the first device, and only where several devices are allowed. A new file replaces the old one. Whoever recovers has the account, the contacts' warnings, and no chats: those come from a
backup. Messages that waited for the old devices are deleted, because no key can open them any more. The request is in the [API](API.md#recovery).

**After a recovery, the safety number is new.** Contacts are told that the account was recovered with a key it had announced before, and have to accept it, as with changed keys today. The mark for
compared numbers goes away. This is on purpose: whoever steals file and code could do the same. Groups have to invite the account again.

## Server

Built on 25 December 2026. The exact form is in the [API](API.md#devices), and the [report](PHASE_MULTIDEVICE_BACKEND_REPORT.md) lists what differs from the first design.

| Endpoint                            | Purpose                                                                  |
| ----------------------------------- | ------------------------------------------------------------------------ |
| `GET /api/users/:username/devices`  | The newest signed list, and older ones by number                         |
| `PUT /api/devices`                  | A new list. Checked for signature and number, only from the first device |
| `GET /api/devices`                  | The own devices and their state                                          |
| `POST /api/users/:username/bundles` | The keys of all devices. `bundle` stays as it is, for apps of today      |
| `/api/links`                        | The mailbox for linking. Small, in memory, each message once             |
| Login                               | Names the device. Its own key signs the challenge                        |
| WebSocket `send` and `ack`          | `send` can name the device and the list number                           |

The server checks lists so that a mistake is noticed early. **Apps never rely on that.** Limits have to grow with the devices, among them the 600 messages a minute. The tables are in the
[migration plan](MULTIDEVICE_MIGRATION_PLAN.md#the-database-of-the-server).

**The server learns more than today:** how many devices someone has, which one is used when, and which copies belong together. Contacts learn the number of devices, when they
were added, and which one wrote.

## The same with path B

With the Matrix SDK, its device keys and cross-signing replace the identities, lists and linking above, and Megolm replaces the copies in groups. The server would have to offer the requests
that the library expects. Queues for each device, the mailbox, the copies of own messages, the screens and the new limits are needed all the same. **History, recovery and deletion would follow
the library's rules,** and everyone would get a new identity.
