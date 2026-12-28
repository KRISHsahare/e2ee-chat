# Protocol

How two users agree on a key and exchange messages. The handshake is based on
[Signal's X3DH](https://signal.org/docs/specifications/x3dh/), and the messages after it on
[Signal's Double Ratchet](https://signal.org/docs/specifications/doubleratchet/). Both are adapted to
P-256, because that is what the Web Crypto API supports everywhere.

> This is an educational design that has not been audited. It is **not** the Signal protocol and is
> not compatible with it.

- Handshake: `packages/crypto/src/handshake.ts`
- Double Ratchet: `packages/crypto/src/ratchet.ts`
- Client: `apps/web/src/client`
- Byte layout: [MESSAGE_FORMAT.md](MESSAGE_FORMAT.md)
- Server endpoints: [API.md](API.md)

## Keys

| Key              | Type        | Lifetime                                     | Purpose                                |
| ---------------- | ----------- | -------------------------------------------- | -------------------------------------- |
| Identity key     | P-256 ECDH  | Permanent                                    | Proves who takes part in a handshake   |
| Signing key      | P-256 ECDSA | Permanent                                    | Signs the other keys, and logs in      |
| Signed prekey    | P-256 ECDH  | Replaced after 7 days, deleted 30 days later | Lets others start while we are offline |
| One-time prekeys | P-256 ECDH  | Deleted after one use                        | Protects past conversations            |
| Ephemeral key    | P-256 ECDH  | One handshake, never stored                  | Makes every handshake different        |

All private keys are created in the browser and stored in IndexedDB as non-extractable `CryptoKey`
objects. The ephemeral private key is only ever in memory. Only public keys and signatures are
uploaded. Keys are saved **before** they are uploaded, so the server never offers a key that the device
has lost.

### Every key and secret

"In the browser" means IndexedDB. **None of the private keys there is encrypted by the passphrase.** Keys marked with * are kept in a form that scripts can use but not read (non-extractable). Some of them exist as bytes in memory for a moment: chain and message keys while they are worked out, and the data key of the vault inside the browser while a passphrase is set or changed.

| Key or secret                  | Made                                      | Kept                                                              | Ends                                                              |
| ------------------------------ | ----------------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------- |
| Identity and signing key *     | When signing up, or on a new device       | In the browser                                                    | **Never replaced.** Deleted with the account                      |
| Signed prekey *                | Every 7 days                              | In the browser                                                    | 30 days after it was replaced                                     |
| One-time prekeys *             | 50 at first, then as they are used up     | In the browser                                                    | After one use. One that was given out and not used stays          |
| Ephemeral key *                | For each handshake                        | Memory                                                            | After the handshake                                               |
| Root key                       | At each change of direction               | In the browser, **as bytes**                                      | At the next change                                                |
| Ratchet key pair, chain keys * | At each change of direction, each message | In the browser                                                    | When the next one replaces it                                     |
| Message key *                  | For each message                          | Memory, or in the browser if skipped                              | After one use, or 30 days after it was skipped                    |
| Data key of the vault *        | With the first passphrase                 | Encrypted in the browser, and in memory while unlocked            | When the passphrase is turned off                                 |
| Key from the passphrase *      | At each unlocking                         | Memory                                                            | After the data key is open                                        |
| Secret and token of a file     | For each upload                           | In the message                                                    | With the message                                                  |
| Recovery code of a backup      | For each backup                           | Only where the user writes it down                                | With the file. The app cannot take it back                        |
| Code and keys for linking      | For each linking                          | Memory. On the new device in the browser, to go on after a reload | After 5 minutes, and 5 more after the answer                      |
| Recovery key of the account    | When the user asks for it                 | Only in a file, encrypted with a code                             | When a newer list names another one                               |
| Certificate of a call *        | For each call                             | Memory                                                            | With the call                                                     |
| Login                          | At each login, 32 random bytes            | Cookie. The server has only its hash                              | After 24 hours, or 2 hours without use                            |
| Secret shared with the relay   | By whoever runs the server                | Settings of server and relay                                      | By hand. Logins made from it last 6 hours                         |
| Key for pushes                 | By the server                             | In the server's database                                          | Stays. It proves to push services who sends, and opens no message |

## Starting a conversation

Alice wants to write to Bob, who may be offline.

1. Alice fetches Bob's bundle: identity key, signing key, signed prekey, and one one-time prekey if any
   remain.
2. Alice checks that Bob's signing key signed both his identity key and his signed prekey. If she
   already knows Bob, she checks that his identity and signing keys are the same as before. If anything
   is wrong, she stops. If the prekey is [too old](#the-signed-prekey), she waits.
3. Alice creates an ephemeral key and computes:

   | Result | Alice's private key | Bob's public key        |
   | ------ | ------------------- | ----------------------- |
   | DH1    | Identity key        | Signed prekey           |
   | DH2    | Ephemeral key       | Identity key            |
   | DH3    | Ephemeral key       | Signed prekey           |
   | DH4    | Ephemeral key       | One-time prekey, if any |

4. The session secret is `DH1 || DH2 || DH3 || DH4`, used only as HKDF-SHA-256 input. The first root key
   of the Double Ratchet is derived from it, without a salt and with the info `e2ee-chat/v3/ratchet/initial-root-key`.
5. Alice saves the session, then sends the message with the handshake in its header: her identity key,
   signing key and signature, the ephemeral key, and the IDs of the prekeys she used.

When Bob receives it:

1. He checks the signature on Alice's identity key, and that her keys are the ones he knows, if any.
2. He computes the same results with his private keys and decrypts the message.
3. Only if that succeeds, he saves the message, the session and Alice's identity, and deletes the
   one-time prekey. This is one database transaction, so it happens completely or not at all.
4. Then he acknowledges the message, and the server deletes its copy.

Alice includes the handshake in every message until she receives one in this session. Her first message
might be lost, and each one must be readable on its own.

## A key for every message

After the handshake, the Double Ratchet gives each message its own key. It has two parts.

### The symmetric ratchet

Each side has a **sending chain** and a **receiving chain**. One side's sending chain is the other's
receiving chain. For every message, the chain moves one step:

```text
message key    = HMAC-SHA-256(chain key, 0x01)   encrypts one message with AES-256-GCM
next chain key = HMAC-SHA-256(chain key, 0x02)   replaces the chain key
```

The used chain key and message key are then deleted. HMAC cannot be run backwards, so the current chain
key says nothing about earlier ones.

### The Diffie-Hellman ratchet

A chain alone is not enough: someone who steals a chain key could calculate every later key in it. So each
message also carries the sender's current **ratchet public key**. When a message arrives with a new one:

1. ECDH between our ratchet private key and the peer's new public key gives our new receiving chain.
2. We create a new ratchet key pair, and delete the old private key.
3. ECDH between our new private key and the peer's key gives our new sending chain.

Each ECDH result is mixed into the **root key**:

```text
root key  = HKDF-SHA-256(ECDH result, salt = old root key, info = "e2ee-chat/v3/ratchet/root-key")
chain key = HKDF-SHA-256(ECDH result, salt = old root key, info = "e2ee-chat/v3/ratchet/chain-key")
```

So there is a new key pair every time the conversation changes direction. Delivery receipts are messages
too, which means this happens even if only one person writes.

At the start, the recipient's signed prekey serves as their first ratchet key. That is why the sender can
write at once, and the recipient only after receiving something.

### Late, missing and repeated messages

The header has a counter for the message's position in its chain, and the length of the sender's previous
chain. If messages are missing, their keys are calculated and stored, so they can still be opened later.
Each is deleted once used.

- One message may skip at most **1,000** others. Beyond that it is refused, before any keys are calculated.
- At most **1,000** skipped keys are stored per session. The oldest are deleted first.
- The app shows how many keys are stored for a user as missing messages. A message at the end of a chain is noticed only
  when a later one arrives, and a missing receipt cannot be told apart from a missing text.
- Skipped keys are deleted after **30 days**. The message can then never be read, but the count of missing messages stays.
- A message that arrives after later ones is marked "Arrived late", because its place in the chat is otherwise misleading.
- The sender sees a note when the other device confirmed a later message and not an earlier one, among the newest 200.

A used key is gone, so a replayed message cannot be decrypted. The server may repeat a message for
harmless reasons, such as a lost acknowledgement. Therefore the client first checks whether it has already
saved a message with that ID, and if so only acknowledges it again.

A first message is a special case, because it creates the session it needs. Its one-time prekey is deleted, but without one it could be
opened again. So the IDs of ended sessions are remembered until every signed prekey from their time is deleted, and a message that would
start one again is refused.

### How many sessions

At most **5** are kept for each contact. The one used longest ago is ended when there is another, but never the one used for sending. Messages
of an ended session cannot be read.

### Saving the state

- **The ratchet functions never change a state.** They return a new one, and only if decryption succeeds.
  A forged message has no effect, even if it announces a new ratchet key.
- **State and message are saved together.** A received text is saved in the same database transaction as
  the state that opened it. A sent message is saved, encrypted, in the same transaction as the state after
  it, before it is sent. After a crash at any moment, no key is lost and none is used twice.
- **Only one tab can use an account.** The page holds a browser lock. In addition, opening the account
  writes a new owner ID to the database, and every change first checks that ID in the same transaction. A
  tab that lost the account in the middle of something can no longer save anything.
- **The browser database has a version.** Each version adds one step to the list in `schema.ts`, and all missing steps
  run in one transaction. A tab with an older version closes the database when a newer one asks for it.

## Padding

AES-GCM does not hide the length of a text. So the app adds spaces to every content before it encrypts it, up to the next of seven sizes. They are authenticated like the rest, and come off after the tag was checked. The ratchet moves on only after that check, whatever
the content is. The exact form is in [MESSAGE_FORMAT.md](MESSAGE_FORMAT.md#content), the reasons in the [design](MESSAGE_PADDING_DESIGN.md), and the cost in the [report](MESSAGE_PADDING_REPORT.md).

**It hides the exact length, and nothing else.** The server still sees who writes to whom, when and how often.

## Identity binding

The AAD of every message includes both users' identity keys and signing keys. If the server gives the
two sides different ideas of who is talking, decryption fails.

The first time a user is seen, their keys are accepted and remembered. This is called trust on first
use. After that, different keys are refused with an `IdentityChangedError`. Accounts cannot replace
their keys, so a change always means something is wrong. **A server that lies from the very first
contact is only caught if users compare their safety number.**

### Safety numbers

The safety number shows whether the server gave two users each other's real keys. Each user has 30 digits:

```text
hash   = SHA-512("e2ee-chat/v1/safety-number" || 0x00 || identity key || signing key || username)
digits = the first 6 groups of 5 bytes, each modulo 100,000
```

Both halves are sorted and joined into 60 digits, so both screens show the same number. The QR code contains
the same digits. If someone in the middle gave each user a key of their own, the numbers differ, and finding
a key that matches 30 given digits would take about 2^100 attempts.

**Users must compare the number in person or on a call.** Whoever controls the chat could replace a number
sent through it. They can also paste or type the other number, and the app compares it, ignoring spaces. A different one removes the verified
mark and is recorded. The mark and its date are stored only on this device. Signal uses the same idea, but
hashes 5,200 times to make guessing slower still.

### When keys change

A change is noticed when the client needs the user's keys for a new session, or receives a message that
starts one. Then:

1. The new keys are remembered next to the old ones, and the verified mark is removed.
2. Nothing more is sent to that user. Messages still waiting are marked as "Not sent", and stay so even if
   the user accepts the new keys, because they were written for the old ones.
3. The page shows a warning, with the safety number for the new keys.
4. Only if the user accepts, the new keys replace the old ones and the old sessions end. The new keys are not
   verified.

If further keys appear before the user decides, the first new ones stay, so they cannot change while being
compared. A swap on the server alone does not affect an existing session, which keeps using the real keys.

## The signed prekey

The [X3DH specification](https://signal.org/docs/specifications/x3dh/) says to replace it between once a week and once a month.

- **Replacing:** when the prekey is 7 days old, the client creates one with the next ID. It checks at every login and about once an hour while the
  page is open. The new private key is saved before the public one is uploaded. The login answer names the ID that the server has, so an upload
  that failed is noticed and repeated.
- **Keeping:** the private keys before it stay for 30 days, for messages on their way. Then they are deleted, and nobody can
  open those messages any more.
- **Signature:** it covers the ID, the creation time and the key, under a label of its own. The server can change none of them.
- **Checking:** the sender refuses a prekey older than 45 days, or with a lower ID than one seen from this contact before. The message waits,
  the app says why, and it is sent once there is a newer prekey.
- **Old form:** prekeys from before this rule have no date and an older signature. They are accepted only from contacts who never offered a
  dated one. Each app replaces its own at the next login.

## One-time prekeys

- The client uploads 50 when signing up.
- When fewer than 10 are left, it uploads enough to return to 50. The server says how many are left at login, on
  every connection, and whenever someone asks for one.
- One user gets at most 10 of another user's one-time prekeys within an hour, and bundles without one after that.
  A dishonest server can always claim that none are left.
- IDs only increase and are never reused.
- If none are left, the handshake uses three results instead of four. It still works, with the weaker
  protection described in [THREAT_MODEL.md](THREAT_MODEL.md). The app records this and says so.
- A prekey that was given out but never used stays on the device, because the message may still arrive.

## When both users start at the same moment

Alice and Bob may each send a first message before receiving the other's. This creates two valid
sessions. Each has its own ratchet. The rules are:

1. **Both are accepted.** Every message can be decrypted with the session it names, so nothing is lost.
2. **Both users send with the session that has the lowest ID.** IDs are compared byte by byte.

Session IDs come from the ephemeral keys, so both devices see the same IDs and make the same choice
without any extra messages. The rule is the same for every message, not a special case. Until a user has
received the other's first message, they know only their own session and use that. This is safe because
those messages include the handshake.

The other session is kept, because messages that use it may still be on their way.

## Sending and delivery

A message goes through these states:

| State             | Meaning                                                            |
| ----------------- | ------------------------------------------------------------------ |
| Sending           | Saved on this device, and not yet confirmed by the server          |
| Sent              | The server has it                                                  |
| Delivered         | The recipient's device has decrypted and saved it                  |
| Read              | The recipient has seen it, and their settings allow telling us     |
| Not sent          | It can never be sent, for example because the user's keys changed  |
| Not delivered     | The server has deleted it, because nobody collected it in time     |
| Could not decrypt | Something arrived that this device cannot read. Shown to recipient |

**Nothing is lost.** The text is saved in an outbox before anything else happens, and leaves it only when
the server confirms. The server keeps its copy until the recipient has saved the message, but for 30 days at most. It says when that is, and
the sender's app then shows the message as not delivered, unless a receipt has come.

**Nothing is shown twice.** The encrypted message is saved before it is sent. If the connection breaks
before the answer, the same bytes are sent again after reconnecting. The recipient recognises the
message ID and ignores the copy.

**Delivered is confirmed by the recipient, not the server.** After saving a message, the recipient sends
an encrypted receipt through the same outbox. The server cannot forge one, but it can hold one back. A
receipt means that the message reached the device, not that someone read it. Receipts are not confirmed
themselves.

**Read is confirmed separately,** only between contacts or in groups, and only if the reader allows it. Both kinds of receipt are
messages like any other for the server, but it may guess them from their timing. Their size is the same as that of a short text.

**Order.** Messages are shown in the order in which they arrived, and late ones are marked. An edit, deletion, reaction or pin that arrives before its message is kept until
that message is there. Of two edits, the one with the higher version counts, in whatever order they come. Edits and
deletions only count if they come from the author, which is known from the session that decrypted them.

**Reconnecting** is automatic, with a wait that grows after each failure and some randomness. The client
also tries at once when the browser comes online or the page becomes visible. It sends a `ping` every 25
seconds and reconnects if no answer comes within 10. If the server no longer knows the account, it stops
trying and says so.

## Files

1. The app prepares the file. Photos are drawn again, which removes the place and other hidden details, and get a small preview. Other files stay as they
   are.
2. It encrypts the file with a new random key and saves the result, together with the message, in its own database.
3. It uploads the encrypted file. If that breaks off, or the browser is closed, it starts again later with the same bytes and the same ID.
4. Only when the server has the file is the message sent, encrypted for each recipient as always. In a group there is one file and one message for each member.
   Members are worked out at that moment, so someone removed during the upload does not get the key.
5. The recipient's app fetches the file only when the user opens it, checks its hash, and then keeps the **encrypted** file. The key stays in the message, which the
   passphrase protects.

Deleting a message for everyone deletes the file on the server and in every app that follows the request. Otherwise the server deletes it after 30 days, or
earlier if it is set up so. Someone who has not opened it by then can no longer get it.

The formats are in [MESSAGE_FORMAT.md](MESSAGE_FORMAT.md#files).

## Messages that disappear

Each chat has a timer. In a private chat both people can change it, in a group only administrators. The newest change counts, and a date in the future is
treated as now. When someone joins a group, the administrators' apps tell them the timer.

Each device deletes for itself: text, preview, file, and what was still waiting to be sent. Only the ID stays, so that a repeated message is not shown
again. An app that is closed or locked deletes when it is next opened, before anything is shown. A reader's time starts when they see the message, so someone who was
offline still gets it. Disappearing messages are not in backups, and their text is never in a notification.

**This is a wish, not a guarantee.** Nobody can take back what was copied, photographed or saved, and a changed app can ignore it.

## Being online

This is off at first. If two contacts have both turned it on and one opens the chat, their app asks the other through the server and repeats this every 30 seconds. An answer counts
for 70 seconds. Strangers and blocked users get none. It is not encrypted: the server learns whose chat is open.

## Stored data

### The passphrase

By default the browser stores messages readable. With a passphrase they are encrypted.

```text
data key     = 32 random bytes, encrypts every record with AES-256-GCM and a random IV
wrapping key = PBKDF2-HMAC-SHA-256(passphrase in Unicode form NFKC, 16-byte random salt, 600,000 rounds)
stored       = salt, rounds, IV, AES-256-GCM(wrapping key, data key, AAD = "e2ee-chat/v1/vault-key")
```

- 600,000 rounds is what [OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) recommends for PBKDF2.
  Argon2id would resist guessing better, but Web Crypto does not have it.
- **Encrypted:** messages, chats, contacts, people, groups, settings, the outbox and the list of security events.
- **Readable:** the usernames and IDs by which records are found, their order, whether a message is pinned, sessions, and all keys. Private keys are
  non-extractable, so nothing can encrypt them.
- **Bound:** the AAD of a record is a JSON list with `e2ee-chat/v1/record`, the name of its store and its readable fields. So
  a record cannot be moved to another place, and one that is not encrypted is refused.
- **Turning it on or off** converts 200 records at a time, and saves first what it is doing. After a crash it
  continues when the app is unlocked.
- **A new passphrase** only wraps the same data key again.
- **Locking** forgets the data key, disconnects and logs out. It happens on request, on every reload, and after a time without use.

### Backup

```text
recovery code = 32 random characters out of 32, 160 bits
key           = HKDF-SHA-256(recovery code, 16-byte random salt, info = "e2ee-chat/v1/key/backup")
file          = "e2ee-chat/v1/backup" || 0x00 || salt || IV || AES-256-GCM(key, content, AAD = everything before the IV)
```

The content is JSON with messages, chats, contacts, people and groups. It has **no private keys and no sessions**: an old session could use a message key
twice, and copied keys would let two devices act as one user.

- It can be read into any account, and only adds chats that are not there yet. All of it is checked first, and one wrong value refuses the whole file.
- **Known keys** of contacts come along, so that a key swapped since is noticed. **Verified marks** come along only into the account that made the
  backup, because every account has other safety numbers.
- **Groups** come back as history. Taking part needs a new invitation, because the account's keys are not those in the group.

## Checking our own keys

At every login, every hour, and when someone else logs in to the account, the app asks the server for its own user's public keys and compares them with
the ones on the device. Any difference is recorded and shown. An older signed prekey of ours is not a difference, because its replacement may not have
arrived yet.

If the signing key was swapped, the login itself fails. The app tries a second time, in case the challenge had only expired, and then reports the same.

**This does not prove that others get the right keys.** The server knows who is asking and could lie to everyone else. It finds a changed database, or an
attacker who did not think of it. Only comparing safety numbers finds the rest.

## Logins and deleting an account

- The app compares the server's list of logins with its own, and reports any other. The user can end one, or all others.
- Every login ends the one before in the same browser, so a stolen cookie works until then at most.
- Deleting the account needs a new signature with a label of its own. The server is asked first, and the browser's copy is deleted after it agreed. If
  it cannot be reached, the user decides whether to delete only the copy.
- Usernames are never given out again, or a stranger could take the place of a known contact.

## Contacts and blocking

Who is a contact is decided by the two apps, with encrypted messages. The server does not know.

- **Asking:** a `contact` request, or simply a first message. The other user sees a request, and learns nothing back except that it
  arrived.
- **Accepting:** pressing "Accept", or answering. Only then are read receipts, typing signals and profiles exchanged.
- **Declining:** deletes the request. Whatever this user sends later is dropped without a word, so they only ever see "Sent". This is
  reversed by writing to them.
- **Blocking:** both the app and the server refuse everything from this user. The app does so at once, even when offline, and tells the
  server as soon as it can. The other user's app says that no messages can be exchanged, which reveals the block. Messages they had sent
  in between are lost, which leaves gaps in the ratchet's count. The app therefore stops reporting missing messages for them.

A blocked user can still be in the same group. Their messages are then not shown, and ours are not sent to them.

## Groups

A group has at most 20 members, or 50 if it is of [kind 2](#large-groups). There is **no group key**. Every message is encrypted separately for each member, with the same one-to-one sessions as
private messages. So nothing has to be shared, replaced or revoked when someone leaves: they are simply no longer written to. All
properties of the ratchet hold for every copy. The price is one encrypted message for each member.

### The list of changes

The server knows nothing about groups. Members agree on them with a list of signed changes: `create`, `invite`, `join`, `leave`, `remove`,
`role` and `info` (name and description). Each one is a JSON text with these fields:

| Field    | Meaning                                                                 |
| -------- | ----------------------------------------------------------------------- |
| `v`      | `1`, or `2` in a [large group](#large-groups)                           |
| `group`  | The ID of the group, or `null` in the first change                      |
| `number` | `0` for the first change, then one higher each time                     |
| `prev`   | The hash of the change before, or `null`                                |
| `by`     | The username of the author                                              |
| `key`    | Their public signing key                                                |
| `action` | What changes. An invitation contains both public keys of the new member |

The author signs the text exactly as it is written, with their identity signing key and the label
`e2ee-chat/v1/signature/group-change`. The hash is SHA-256 over the label `e2ee-chat/v1/hash/group-change`, a zero byte and the same text. The ID of
the group is the first 16 bytes of the hash of its first change. That change contains a random number, so nobody can make two groups with
the same ID, or change who created one.

Everyone checks the whole list and works out members and administrators from it. A change that breaks a rule is dropped:

- Only administrators who joined can invite, remove, give the role and change the name.
- An administrator can only remove, or demote, someone who got the role after them, or who has none.
- Members join by signing it themselves. Nobody can add someone without their consent.
- If the last administrator leaves, the member who was invited first takes over.
- An invitation only counts for us if it was sent by someone whom we accepted or asked as a contact.

### Which keys messages go to

The keys of each member are part of the signed list. Before sending, the app compares them with the keys it uses for that person. If they
differ, nothing is sent to that member. The list of members shows whose keys you have compared yourself. A server that swaps the keys of someone in a group is therefore noticed by everyone who was not deceived
before the invitation. **The person who invites decides which keys count.** If they were deceived, so is the group, for that member. Comparing safety
numbers is still the only protection against that.

**A message goes to the members who had joined as far as the sender knew** when it was written. Someone who joined a moment earlier does not get it, and it is not sent again later.

### Two changes at the same moment

Then there are two changes with the same `prev`, and everyone has to choose the same one, in whatever order they arrive. The branch in which the
more senior administrator took part counts, or else the one with the lower hash. So someone who was removed cannot undo it by building on an older
change. Two rules soften this:

- Whoever was removed, or left, in the branch that does not count is out anyway, if the remover had the right to do so.
- The author of a change that did not count makes it again, automatically, if it is still allowed.

### Large groups

A group whose first change has `v: 2` is of kind 2. New ones are only made if the server has them [switched on](DEPLOYMENT.md). They use the same sessions, signatures, labels and hashes. **There is no new cryptography.** Two rules differ:

- **50 members instead of 20.**
- **Accepting at the same moment counts for everybody.** If a `join` is in a branch that does not count, its author is a member anyway, if all of this is true:
  - The change follows the rules in its own branch, so the author signed it and had been invited there.
  - The branch that counts has an invitation for the same username **with the same signing key**. Otherwise a former administrator could invite keys of their own in someone's name, and accept with them.
  - That invitation is not newer than the place where the branches part. Whoever was removed and invited again has to accept again.
  - No removal, or leaving, from another branch puts them out. **Being out wins over being in.**

The author still makes the change again, but only after up to 2 seconds for each member, because nobody waits for it.

**All changes of a group must have the same `v`.** The ID of a group comes from its first change, so nobody can turn one kind into the other. Apps from before kind 2 drop every change with `v: 2`, and show no group.

**Who can be invited.** The profile message has a field `groups`, the newest kind that the app understands. Contacts tell each other once, through the encrypted chat. Whoever says nothing understands only kind 1, and is not invited to kind 2: the app says who it is, and does nothing. A profile without the field takes an earlier claim back, and so do new keys.

### Late and missing changes

Every group message names the newest change its author knew.

- We do not know that change: the message waits, and the author is asked for the list. It may turn out that they are no longer a member.
- We know newer ones: after 30 seconds the author is sent the list, because they seem to have missed something.
- The author is not a member in our list, or not with these keys: the message is dropped.

This means that a message written by someone just before they learned of their removal is not shown to those who already know. Different members may
also see messages in a different order. There is no check that everyone in the group got the same text.

### Why not a group protocol

Established protocols were compared in December 2026, before files and timers were added:

| Option                                               | For                                                        | Against                                                                                                                   |
| ---------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| One encrypted copy for each member (used)            | Nothing new, all properties of the ratchet, simple removal | The work grows with the group, which has at most 50 members                                                               |
| Sender keys                                          | One encrypted copy                                         | Weaker after a theft of keys, and every removal needs new keys from everyone                                              |
| MLS ([RFC 9420](https://rfc-editor.org/rfc/rfc9420)) | A standard, scales to large groups, also for many devices  | Needs a server that puts changes in order, and a new identity and storage design                                          |
| - ts-mls                                             | TypeScript, MIT license                                    | Its own [README](https://cdn.jsdelivr.net/npm/ts-mls@1.6.2/README.md) warns of undiscovered weaknesses. We found no audit |
| - OpenMLS, mls-rs                                    | Rust, established                                          | We found no official package for browsers                                                                                 |

Files do not change this: they are encrypted once, and only the small message with the key is copied. It was looked at again in part 11: [research](GROUP_SCALABILITY_RESEARCH.md), and the [decision](GROUP_PROTOCOL_DECISION.md) to keep this design, also for [large groups](#large-groups).

**Making a lost change again** waits a random time of up to 0.2 seconds for each member. Without that, many people who join at the same moment collide again and again. With 20 people it still takes about 14 seconds until everybody sees everybody ([measured](GROUP_PROTOCOL_DECISION.md#what-was-built-for-s3)).

## Calls

Switched off until someone independent has reviewed them. The [architecture](CALLING_ARCHITECTURE.md) has all details.

- Sound and picture are encrypted by the browser (DTLS-SRTP) from one browser to the other. A relay passes the packets on and has no key. We add no cipher of our own.
- Each side makes a new certificate for each call. Its fingerprint travels in a normal message of the chat, so the server cannot swap it. Another certificate later in the call ends it.
- The first thing on the new connection is a text with the call ID and the usernames and keys of both. **Sound and picture are only sent after it fits.** Otherwise a contact could connect two others who both believe to talk to them.
- An invitation older than 45 seconds is a missed call. Nothing is opened or connected before someone accepts.
- The keys of a call live in memory and are new for each one. They are not replaced during a call.
- A call is as trustworthy as the chat: without a compared safety number, a server that lied from the start could be in the middle.

## Several devices

**Switched off** until someone independent has reviewed it. The design and its reasons are in [MULTIDEVICE_ARCHITECTURE.md](MULTIDEVICE_ARCHITECTURE.md). In short:

- **Keys and sessions.** Every device has its own keys, prekeys, sessions and ratchets, and its own queue on the server. No two devices share a private key.
- **Who belongs to an account** is in a numbered list, signed with the account's key, which only the first device has. Safety numbers are made from the account's key, so they stay the same.
- **Sending.** The app encrypts one copy for each device of the recipient and one for each other own device. All copies, their ratchet states and the message are saved in one transaction before the first is sent. After a restart, the
  same bytes go out again.
- **Receiving.** The sender's device has to be in the sender's list. If it is unknown, the app gets the newest list and looks again. Otherwise the message is refused.
- **States.** _Sent_: the server has a copy for every device. _Delivered_: at least one device of the recipient has saved it. _Read_: it was seen on one of them.
- **Order.** Messages from one device arrive in order. Messages written on different devices at the same moment are shown in the order in which they arrive, so it can differ between devices.
- **Old lists.** Numbers never go down. Every message has the number and hash of the sender's own list, so a list that the server holds back is noticed. A list that nobody confirmed for 45 days counts only for the first device.
- **Removal.** A new list without the device. The server ends its logins and deletes its prekeys and waiting messages. Contacts stop writing to it as soon as they know the new list, and the server refuses copies made with an old
  one. **What the device already has, it keeps. Nothing can take that back.**
- **Groups** stay separate messages for each member, now one for each of the member's devices. Only the first device changes a group, because changes are signed with the account's key.
- **Old apps** go on with message format 3 and the first device, which passes their messages on to the others.

### Exact bytes

`||` joins bytes, `0x00` is one zero byte, and keys are 65 bytes. Fixed examples of all of them are in [`vectors.json`](../packages/crypto/vectors.json).

```text
device ID      = SHA-256("e2ee-chat/v1/hash/device-id" || 0x00 || identity key || signing key), first 16 bytes
hash of a list = SHA-256("e2ee-chat/v1/hash/device-list" || 0x00 || list as text)
proof signs      account signing key || username

code           = 32 random characters out of 32, 160 bits, without dashes
mailbox ID     = HKDF-SHA-256(code, no salt, info = "e2ee-chat/v1/link/id"), 16 bytes, as hex
key 1          = HKDF-SHA-256(code, no salt, info = "e2ee-chat/v1/key/link-from-first-device")
key 2          = HKDF-SHA-256(code, no salt, info = "e2ee-chat/v1/key/link-from-new-device")
message        = IV || AES-256-GCM(key, content, AAD = "e2ee-chat/v1/link-message" || 0x00 || mailbox ID || 0x00 || place)
                 place is "offer" or "answer" with key 1, "request" or "done" with key 2
"done" signs     hash of the list, by the new device
number         = SHA-512("e2ee-chat/v1/link-comparison" || 0x00 || mailbox ID || account's identity key || account's signing key
                 || device's identity key || device's signing key), first 4 groups of 5 bytes, each modulo 100,000

recovery file  = as a backup, with "e2ee-chat/v1/recovery" and "e2ee-chat/v1/key/recovery"
its content    = public key || length of the next part (1 byte) || private key as PKCS #8 || username
recovery signs   hash of the last list || new identity key || new signing key || username
```

Each signature has a [label](API.md#signatures) of its own.

## Errors

- **The message can never be read** (changed, unknown session, wrong keys, too many skipped): it is acknowledged
  and shown as "Could not decrypt". Otherwise it would come back at every connection and block the queue.
  The sender is not told, so for them it stays at "Sent".
- **Anything else** (such as a full disk): it is not acknowledged, and the server sends it again later.
- **The message has a newer format than this version knows**: it is confirmed, kept encrypted, shown as needing a newer version, and read after an update.
- **The message is larger than any can be** (32 KiB): it is refused before it is decoded, and shown as "Could not decrypt". The server has the same limit, but the app does not rely on that.
- **The content is of a type that this version does not know, or has something other than white space as padding**: it was genuine, so it is saved and confirmed like any
  other message, and shown as needing a newer version of the app.
- **The server sends something that does not follow [API.md](API.md)**, such as a sender name that is not a valid username: it
  is ignored and not acknowledged.
- **The same message arrives twice**: the IDs of messages and receipts are saved, so the second is
  acknowledged and ignored.
- **Sending fails without an answer**: the same encrypted message is sent again, as described above.

## Differences from Signal's X3DH

### Different on purpose

| Topic              | Signal's X3DH                                      | This project                                                                                        |
| ------------------ | -------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Curve              | X25519 or X448                                     | P-256                                                                                               |
| Identity           | One key for both ECDH and signatures, using XEdDSA | Separate ECDH and ECDSA keys, because Web Crypto keys have one purpose                              |
| Identity signature | Not needed                                         | The signing key signs the identity key, which links the two                                         |
| HKDF input         | 32 or 57 bytes of `0xFF` before the DH results     | No such prefix. It separates X3DH from XEdDSA, which is not used here                               |
| HKDF output        | One 32-byte secret, `SK`                           | The DH results stay inside a non-extractable HKDF key, which derives the first root key             |
| Associated data    | Initiator's, then responder's identity key         | The whole header, then the sender's and recipient's identity **and** signing keys, for each message |
| Key encoding       | Curve type byte and u-coordinate                   | 65-byte uncompressed point                                                                          |
| Encryption         | Any AEAD                                           | AES-256-GCM with random IVs                                                                         |
| First message      | Identity key, ephemeral key and prekey IDs         | Also the signing key and its signature, so the recipient does not need the server to check them     |
| Session ID         | None                                               | Hash of the ephemeral key                                                                           |

### Weaker than Signal

- **Not post-quantum secure.** Signal has moved on to PQXDH and the Triple Ratchet, which add
  post-quantum key exchanges.
  Someone who records messages today could read them with a future quantum computer.
- **Raw ECDH results are briefly in JavaScript memory.** Web Crypto cannot join secrets internally. They
  are overwritten after use, but JavaScript cannot guarantee that no copy remains.
- **One device per user,** as long as [several](#several-devices) are switched off. A backup brings back the chats, but not the account. If the browser deletes its data,
  the account is lost.

### The same

- The four DH results, their order, and leaving out the fourth when there is no one-time prekey.
- SHA-256 in HKDF, with a salt equal to 32 zero bytes. An empty salt means exactly that in HKDF.

## Differences from Signal's Double Ratchet

| Topic           | Signal's specification                                  | This project                                                                                      |
| --------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Curve           | X25519 or X448                                          | P-256                                                                                             |
| Root step       | One HKDF output, split into a root key and a chain key  | Two HKDF outputs with different labels, so the chain key is never visible to JavaScript as bytes  |
| Encryption      | Recommends AES-256-CBC with HMAC, keys and IV from HKDF | AES-256-GCM. The HMAC output is the key, and the IV is random                                     |
| Associated data | X3DH's associated data and the ratchet header           | The whole message header, including the ratchet fields, and all four identity keys                |
| Skipped keys    | A limit, and deletion after a suitable time             | A limit of 1,000 per message and per session, and 30 days                                         |
| Header          | Can optionally be encrypted                             | Not encrypted. The server sees counters and ratchet keys, and so how the conversation takes turns |

**The root key is stored as bytes**, not as a non-extractable key, because Web Crypto accepts an HKDF salt
only as bytes. All other secret keys in the state are non-extractable.
