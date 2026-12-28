# Threat model

> **This is an educational project and has not been audited.** Do not rely on it to protect real
> secrets. If you need secure messaging, use an established, reviewed app such as Signal.

This document describes what the app protects and what it does not. How it works is described in
[PROTOCOL.md](PROTOCOL.md).

## What we protect

The protected asset is the **contents of messages and files**. They are encrypted on the sender's device
and decrypted on the recipient's device. The server only stores and forwards ciphertext.

| Attacker                             | What they can do                                      | Goal                                                             |
| ------------------------------------ | ----------------------------------------------------- | ---------------------------------------------------------------- |
| Curious server operator              | Read the database, logs and all traffic through it    | Cannot read message contents                                     |
| Attacker who steals server data      | Copy the database and everything stored on the server | Cannot read message contents                                     |
| Someone watching the network         | Record traffic between clients and the server         | Cannot read message contents                                     |
| Someone who copies a browser's files | Read everything the app stored on a disk              | Cannot read message contents, **if a strong passphrase was set** |

### Conditions

- **Users must verify each other's keys.** The server distributes public keys, so a hacked server
  could hand out its own key and sit in the middle of a conversation. Encryption alone does not stop
  this; users must compare their safety number in person or on a call. The client remembers the first
  keys it sees for each user. If they change, it warns and sends nothing until the user accepts the new
  ones. It cannot tell whether the first ones were genuine, so **a user who never compares the number is
  not protected against a server that lied from the start.**
- **The client code must be genuine.** See "Malicious JavaScript" below.
- **Both devices must be trustworthy.** Plaintext and private keys exist on them.

## What the app does about each threat

Phase 3 added the following. The design is in [PROTOCOL.md](PROTOCOL.md), and the tests are listed in
[PHASE_3_SECURITY_PLAN.md](PHASE_3_SECURITY_PLAN.md#5-results). Each line has limits, which follow below.

| Threat                                            | Protection                                                                                                          |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| A copied disk or browser profile                  | Messages are encrypted with a key that needs the passphrase, if one is set                                          |
| Someone at an unattended browser                  | The app locks after a time without use, and with every reload. Failed attempts are shown                            |
| Keys stolen now, used later                       | Signed prekeys are replaced every week and deleted 30 days later. Keys of skipped messages expire too               |
| The server offers an old or changed prekey        | The signature covers ID and date. Old ones, and lower IDs than before, are refused                                  |
| The server repeats messages                       | Used keys are gone, and IDs of messages and ended sessions are remembered                                           |
| The server drops, delays or reorders messages     | Gaps are shown to the recipient and the sender, and late messages are marked                                        |
| The server swaps keys                             | The app compares safety numbers, remembers when, and lists who was never compared                                   |
| Someone changes our keys in the server's database | The app compares them with its own at every login and every hour, and warns                                         |
| A stolen cookie                                   | Logins end after 2 hours without use. The user can see and end them. Deleting the account needs the keys            |
| An attack goes unnoticed                          | Security events are recorded, and shown until they were seen                                                        |
| The browser's data is lost                        | An encrypted backup without private keys                                                                            |
| The server reads, changes or swaps a file         | Encrypted with a random key before the upload. The message has its hash                                             |
| Someone learns the ID of a file                   | Fetching needs a secret token as well, which only the encrypted message has                                         |
| A harmful file                                    | Only known pictures, sound and video are shown, by their content and not their name. HTML and SVG can only be saved |
| A photo gives away where it was taken             | Photos are drawn again before sending                                                                               |
| Someone fills the server                          | Limits for each user and for everything, and all is deleted after 30 days                                           |

## What we do not protect

### Metadata

The server can see who talks to whom, when, how often, and roughly how long each message is. It also sees IP addresses, who is online, and how a conversation takes turns. Someone watching the network can see IP addresses, timing and traffic size.

**Length.** Every message is padded before encryption, so the server sees only which of seven sizes it has. Short texts, receipts and reactions all have the smallest one. It still sees that a text is longer than about 480 letters (320 in a group), and photos
and long lists of group changes stay recognisable. Receipts can be told by their timing, because they come back at once. Whoever uses an older version sends messages without padding, which also shows that they do. **Padding alone is no protection against
traffic analysis.** The [design](MESSAGE_PADDING_DESIGN.md) has the numbers, and the [report](MESSAGE_PADDING_REPORT.md) the cost. Nobody outside has reviewed it.

**Size.** The app refuses messages above 32 KiB itself, so a hostile server cannot fill the storage of a device with them. It can still send a lot of useless data, which the browser receives before the app can look at it.

**Blocking** has to be known to the server, because it refuses the messages. It stores who blocked whom. **Typing signals** pass through it without
being stored. They tell it that someone is writing before anything is sent, and can be turned off in the settings.

**Files.** The server sees who uploaded a file, when, who fetches it and when, and its rough size. Padding hides only the exact one. So it can work out who sent a file
to whom.

**Being online** is off at first. While it is on, the server learns whose chat is open, about every 30 seconds.

**Groups** are not announced to the server, but it can recognise them: one message leaves as many copies, of the same length, at the same moment. The larger the group, the easier this is to see.
Their receipts come back in the same way. Names, members, reactions, requests and profiles are encrypted.

The database holds usernames (also of deleted accounts), public keys, when each login began and was last used, blocks, the owner, size and time of each file, and the sender, recipient, time and size of
every message that is still waiting. Messages are deleted when the recipient acknowledges them, or after 30 days. The
server's logs and metrics do not contain usernames or message bodies.

### A compromised device

Malware, a malicious browser extension, or a person with access to an unlocked device can read
messages and steal keys. Encryption between devices cannot help once a device is compromised.

Private keys are stored as non-extractable keys, so a script cannot copy them. It can still **use**
them while it runs in the page, and someone who copies the browser's files may be able to recover
them. The ratchet's root key is an exception: Web Crypto needs it as bytes, so a script could copy it.
The message history is stored in the browser and never uploaded. **Unless a passphrase is set, it is not encrypted there.** The same is true for unsent text. Where messages disappear, unsent text stays in memory only.
**If the operator turns on pushes, two others learn more.** The maker of the browser learns when a device is told something. The server learns whether each message is a message, a group message, a request or a call, also from people who do not use pushes. Neither learns a text ([more](PUSH_NOTIFICATION_SECURITY.md)). They are off by default.

**The chats open without a connection,** so a login at the server does not protect them. A passphrase does. The browser also keeps the public files of the page, and no message, key or login is among them ([more](PWA_THREAT_MODEL.md)).
Clearing the browser's data deletes the account and history. A backup file brings back the history, but not the account.

**What a passphrase protects.** Someone who copies the browser's files, or opens a locked app, cannot read messages, names in profiles, group names,
settings or the list of security events. It has limits:

- **It does nothing while the app is unlocked.** Then whoever uses the browser, and any harmful script in the page, sees what you see.
- **Some things stay readable:** the usernames you wrote to, group and message IDs, how many messages there are, and which are pinned.
- **Private keys and sessions are not covered,** because non-extractable keys cannot be encrypted. Someone who copied the
  files may still be able to log in as you and read messages that arrive later. Someone with developer tools at a locked browser can use the keys.
- **A weak passphrase can be guessed** on the attacker's own computer, as fast as it can do 600,000 rounds of PBKDF2 for each guess. The app asks for 12
  characters, but cannot judge how random they are.
- **Old copies may remain on the disk** from before the passphrase was set. Likewise, someone who copied the files earlier can open that copy with
  the passphrase of that time, even after it was changed.
- **Someone who can write to the disk** can delete records, or put back an older version of one. Changing or swapping records is noticed, but this is not.

### Injected JavaScript

A script hidden in a message could read everything and use the keys, which would defeat the encryption.
Several layers prevent this:

- Messages are shown as plain text only. Links and formatting are deliberately not supported, and ESLint
  refuses code that turns text into HTML.
- The Content Security Policy blocks everything except scripts, styles, images and connections from the
  app's own server. It also blocks inline scripts, `eval`, framing by other sites, and, in browsers with
  Trusted Types, the functions that turn text into HTML.
- Pictures, sound and video may also come from `blob:` addresses, which the page makes from decrypted files. Scripts and frames may not.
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
  ratchet keys. This can take two answers from the person whose keys were copied, and receipts count. It only works if the attacker
  has lost access to the device and does not interfere with the messages in between.

This has limits:

- **It protects the encrypted traffic, not the saved history.** The app keeps decrypted messages on the
  device so you can read them again. Someone who controls the device can read that history while the app is unlocked, or at any time
  if no passphrase is set. Deleting keys does not help there.
- **The identity key is not replaced.** Someone who steals it can log in and start new conversations as that user. The app reports the login, but
  only a new account ends the danger.
- **Keys for messages that never arrived are kept**, up to 1,000 per session. A thief could use them for
  exactly those messages, for up to 30 days.
- **Someone who steals the keys of a device can also pretend to be others to it.** With the signed prekey, they can start a conversation with that device in the name of anybody. X3DH has the same limit. It ends
  when the keys do.
- **The first messages are weaker without a one-time prekey.** Messages sent before the first reply can then
  be decrypted by someone who steals the recipient's keys while the signed prekey still exists. That is up to 37 days if the recipient uses the app
  regularly, and longer if they do not.
- **Deleting a chat deletes your copy only.** The other user keeps theirs. Your browser also keeps the keys, the
  verification and the IDs of the messages, so that the chat can continue and repeats are still recognised.
- **Deleted may not mean erased.** The app deletes keys and messages from the browser's database, but cannot make sure
  that the browser or the disk keeps no old copy.

### Known weaknesses

Reviews of the whole codebase in December 2026, by its own authors, found these and left them open. None of them alone reveals
the contents of messages.

**A dishonest server**

- **It can delay, drop or hold back messages.** The app shows how many are missing, but only once a later message from the
  same user arrives, and tells the sender only once a later one was confirmed. A server that holds back **everything** looks the same as a contact who
  is offline. No app can tell these apart without another channel.
- **It can invent messages that cannot be read,** from any valid username. They appear as "Could not decrypt", and never
  contain text.
- **It can show us our real keys and give others false ones.** The app checks its own keys regularly, but the server knows who is asking. Only
  comparing safety numbers finds this.
- **It can hide a login** from the list, because it makes that list.
- **It can keep what it promised to delete,** such as the data of a deleted account.
- **It can hold back one-time prekeys** by claiming that none are left. New conversations then start with the weaker
  protection described under "Stolen keys". The app says so, but cannot tell whether the claim is true.
- **It can offer a first contact any genuine prekey up to 45 days old,** or an even older one from before prekeys had dates. There is nothing to
  compare with yet.
- **It can stop new conversations** by offering only old prekeys. The message then waits, and the app says why.
- **It cannot bring back an old profile, an old pin or lift a block** by holding back a message and delivering it after a newer one. The app compares the times inside the messages ([fixed on 28 December 2026](OPEN_SECURITY_FINDINGS.md#closed)).
- **It can raise a false alarm.** By sending made-up keys, it can trigger the key change warning. The user
  loses the verified mark and has to compare the number again.

**Other users**

- **Anyone can send a request to anyone,** and it contains text. Strangers get no read receipt and no profile, and can be declined or blocked, but someone
  with many accounts can send many requests.
- **A blocked user can tell that they are blocked,** and can sign up again under another name.
- **A receipt tells a stranger that a device is online,** because "Delivered" is confirmed for everyone who was not declined or blocked.
- **Deleting and editing for everyone is a request.** The app of the other user follows it, but a changed app can keep every version.
- **Names in profiles are not checked.** Anyone can use any name, so the app always shows the username first. Similar usernames are not detected.
- **A block hides a lost message.** Refused messages leave gaps, so the app no longer reports missing ones from someone who was blocked before.
- **One-time prekeys can be used up.** One user gets at most 10 an hour from another, and the app replaces them while it
  is online. Someone with many accounts can still empty the supply of a user who is offline, which weakens the first messages
  of new conversations, as described under "Stolen keys". Unused prekeys stay on the owner's device, so such an attack
  also uses up its storage.
- **A contact can push out their own sessions.** Only 5 are kept for each contact, so whoever starts many makes their own older messages unreadable.
- **Usernames can be guessed.** Sign-up, login and search all tell whether an exact name exists. After 60 wrong names in an hour, an address or user gets no more
  answers. Someone with many addresses can go on. In a network where many people share one address, someone can use this up on purpose, and nobody there can log in
  for up to an hour.
- **Message times come from the sender's clock.** Only times in the future are corrected.
- **Prekey dates come from the owner's clock.** If the clocks of two users differ by weeks, a good prekey can be refused, and messages wait.

**Security events, verification and backups**

- **The list of events can be changed** by a harmful script in the page, or by someone with the unlocked browser. It is not signed, exists only in this browser, and keeps 500. Everyday events are deleted before warnings.
- **A downloaded security report is not encrypted.** It has no messages or keys, and names of contacts only if the user adds them.
- **A login can be reported although it was yours,** for example if the connection broke before the server's answer arrived. The app cannot tell the difference.
- **Comparing numbers only helps over another channel.** The app cannot check where a pasted number came from.
- **Whoever has the backup file and its recovery code can read everything in it,** for as long as both exist. The app cannot take a backup back.
- **A backup does not bring back the account.** A new one has new keys and another name, so contacts have to compare numbers again.

**Groups**

- **Whoever invites someone decides which keys the group uses for them.** If the server deceived the inviter, the group is deceived too.
- **Removing someone does not take back anything.** They keep all messages, and the list of members up to then.
- **Someone can send different texts to different members.** Nothing compares them.
- **An administrator can fill the list of changes,** which ends after 1,000. The group can then no longer be changed, and a new one is needed. A former
  administrator can still add old-looking changes that do not count, but use up the space.
- **The server can hold back a removal.** Members who have not heard of it go on writing to the removed person, until a message from someone
  who knows arrives.
- **Large groups make each of these larger.** Up to 49 others get every message, and one stolen or dishonest device is enough to read it. Their rule for people who
  [accept at the same moment](PROTOCOL.md#large-groups) is our own, and nobody outside has reviewed it. They are switched off by default.
- **With large groups switched on, somebody who misuses the server can send more:** 2,000 messages a minute for each device instead of 600. What may wait for one sender stays at 5,000 messages and 20 MB ([measured](GROUP_PROTOCOL_REPORT.md#misuse)).

**Files**

- **A picture or video can attack the browser itself.** The app checks the type, but the browser's own decoder reads the rest. Keep the browser updated. A very large
  picture can also use a lot of memory.
- **A saved file is no longer protected.** It lies readable on the disk, and a document can be harmful in the program that opens it. The app and the server do not look for viruses.
- **Only photos lose their hidden details.** Videos, GIFs, sound and documents are sent as they are, and may say where, when or by whom they were made. The app says so
  before sending.
- **Whoever got a file can pass it on,** also with its token and key, as long as the server has it. Removing someone from a group does not change that for earlier files.
- **Someone can claim a wrong preview, length or size in pixels.** The preview can show something else than the file.

**Messages that disappear**

- **They can be kept.** Anyone can copy, photograph or save them first, and a changed app need not delete anything. The app cannot prevent screenshots.
- **A device that is off, or an app that is locked, still has them** until the app is next opened.
- **The encrypted file can stay on the server** until its time is over, if the sender's app is not opened again. Without the key, it cannot be read.
- **Each device uses its own clock.** A wrong one deletes too early or too late.
- **Deleted may not mean erased** on the disk, as described above.

**Notifications**

- They work only while the page is open. If the user allows them outside the browser, the operating system may keep them. They therefore show who
  wrote, but the text only if the user chooses so. The name can be hidden as well.

**Running the server**

- **An account whose browser data is gone cannot be deleted.** That needs its keys. The server keeps its username and public keys.
- **Deleting an account also deletes what it sent and nobody has received yet.** Its contacts keep everything that arrived.
- **It has no TLS of its own.** It has to run behind a proxy that provides HTTPS.
- **Behind a proxy, it has to be told so** with `TRUSTED_PROXIES`. Without that, all users share the limits per IP address, and one person can use up everyone's
  sign-ups. If the setting names an address that others can use, they can invent addresses and escape the limits.
- **Someone with many accounts can still fill it.** The limits for the database and the files then protect the disk, but nobody can send or upload until
  something is deleted.
- **After 30 days a message is lost** if nobody collected it. The sender's app says so.
- **Whoever can reach the metrics** learns how busy the server is, but no names. They are off at first, and then only for the same computer or the containers beside it.
- **A backup of the server holds all the metadata, and is not encrypted.** It has no message text, private key or login. Whoever copies it learns who has messages waiting from
  whom at that time. It also keeps messages and accounts that were deleted later, as long as it exists.
- **Going back to a backup undoes deletions.** Deleted accounts and lifted blocks return. Accounts made after the backup are gone, and someone else can take their names.
  Contacts are then warned about the changed keys.
- **Whoever runs the server can start other programs beside it,** such as Prometheus. Each one is more code to trust and to update.
- **The database file has the system's default permissions,** so other accounts on the same machine may
  be able to read the metadata in it.

### What can be proven to others

**AEGIS does not promise that you can deny having written something.** A normal message has no signature, so the recipient could have made it up. But everybody signs changes to groups, device lists and prekeys, and these signatures
can be shown to anybody. They prove, for example, who created a group and who invited whom.

### Also out of scope

- **Recipients:** a recipient can copy, screenshot or share anything they receive.

## Calls

They are switched off and have a [threat model of their own](CALLING_THREAT_MODEL.md).

## MLS metadata exposure

**This is only planned** ([step 2](GROUP_MIGRATION_PLAN.md#step-2-mls)). It is written down before anybody decides. Groups with MLS would tell the server more than today's groups:

| The server would see                                   | Today                            |
| ------------------------------------------------------ | -------------------------------- |
| The ID of each group, and its current step             | Nothing. It can guess from times |
| Which devices belong to a group, and when that changes | The same                         |
| How often and when somebody writes in a group          | Only to whom, not in which group |
| The size, up to the seven steps of the padding         | The same                         |

- **It could also hold back a change, or show different members different ones.** MLS alone does not notice. Members have to compare a code over another way.
- Texts, names of groups and private keys must never reach it.
- **AEGIS must not say that MLS hides who is in a group.**

## Rules that follow from this

- The server never receives plaintext or private keys, and never logs message bodies.
- `packages/crypto` contains no UI or network code, so it can be reviewed and tested on its own.
- Use well-reviewed cryptographic primitives. Never invent new ones.
- Production traffic must use TLS, as a second layer that also hides some metadata from the network.

**AEGIS has no key transparency.** The [key log in the Lab](KEY_TRANSPARENCY_LAB.md) is a simulation and protects nobody.

The Security Lab at `/lab.html` demonstrates several of these claims, also attacks that succeed. ESLint and a browser test keep it
away from real accounts, conversations and the server's API.

Update this document whenever a change affects any of these claims.
