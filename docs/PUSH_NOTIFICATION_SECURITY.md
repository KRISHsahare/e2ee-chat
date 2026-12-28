# Push notifications: security and privacy

- **Status: 27 December 2026. Built and switched off.** An operator turns it on with `PUSH=on`, and then each user has to turn it on for each browser. Nobody outside the project has reviewed it. What was tested is in the [report](PUSH_IMPLEMENTATION_REPORT.md).
- **Push always costs some privacy.** A company that you did not choose learns when your device should wake up. No design avoids that. This one keeps it as small as we could.

## In short

1. **A push is empty.** It holds no text, no name, no kind and no ID. It only means "look at AEGIS".
2. **The notification says the same every time:** "There may be something new. Open AEGIS to look." The program that shows it has no keys, and cannot open the chats.
3. **The app then fetches everything itself,** with its login and its keys, as it always does.
4. **One push, then silence,** until AEGIS was opened on that device. Only calls and security alerts may come again, at most once a minute and five in all.
5. **A push proves nothing.** It does not change "Sent" to "Delivered" or "Read". Only the app does that, after it has decrypted and saved the message.

```mermaid
sequenceDiagram
  participant A as Sender's app
  participant S as AEGIS server
  participant P as Push service (Google, Apple, Mozilla, Microsoft)
  participant W as Worker on the device
  participant B as Recipient's app
  A->>S: Encrypted message + label "message"
  Note over S: The device is not connected,<br/>the user wants this kind,<br/>and none was sent since the last visit
  S->>P: Empty push, signed by the server
  P->>W: Empty push
  W->>W: Shows the same text as always
  Note over W,B: The user opens AEGIS
  B->>S: Logs in with its key
  S->>B: Encrypted message
  B->>S: "Delivered", after decrypting and saving
```

## Who sees what

### The push service

It belongs to the maker of the browser: Google for Chrome and Android, Mozilla for Firefox, Apple for Safari and iPhones, Microsoft for Edge. The browser chooses it, not AEGIS.

| It sees                                                                           | It does not see                                |
| --------------------------------------------------------------------------------- | ---------------------------------------------- |
| That this browser wants pushes from this AEGIS server                             | The text, or that there is one                 |
| When each push was sent, and when the device got it                               | Who wrote, or the username of the recipient    |
| The network address of the device, and often the account at the company behind it | Whether it was a message, a call or a warning  |
| The address and the contact of the operator (`PUSH_CONTACT`)                      | How many messages wait. There is only one push |

**What it can guess:** a second push shortly after the first is a call or a security alert, because nothing else may repeat. If two people use the same service, it may see that one was active just before the other was woken, and connect them. States have asked Google and Apple for such records.

### The AEGIS server

| It learns, only because of push                                        | It knew before                                 |
| ---------------------------------------------------------------------- | ---------------------------------------------- |
| The address of the browser at the push service                         | Who writes to whom, when, and roughly how much |
| Which kinds this device wants                                          | When a device is connected                     |
| **A label on each new message:** `message`, `group`, `contact`, `call` | That someone linked or removed a device        |

**The label is the real price, and also people without push pay it.** The server cannot look into a message. Without a label it could not tell a new message from an automatic "Delivered", so it would wake people for nothing. It also could not respect which kinds someone has switched off.

- It is sent for everyone on a server with push, because an app must not find out whether a contact uses it.
- It confirms what the server could guess: groups send many messages at the same moment, and calls ask for a login at the relay. **It is still more certain than a guess,** and it weakens the [padding](MESSAGE_PADDING_DESIGN.md), which hides small differences between messages.
- Receipts, reactions, edits, deletions and all other changes get no label.
- **If push is off at the server, no app sends a label.** That is one reason why it is off by default.

### Other people

- **Contacts** learn nothing, neither that you use push nor that a push was sent.
- **Whoever sees your screen** learns that you use AEGIS and that something may be new.
- **The operating system** keeps notifications for a while. It can only keep the text above.

## Time

- A push leaves the moment that a message arrives. We add no random delay: a few seconds would hide little, and calls would not work.
- **One push for each absence is the better protection.** The push service sees that something came after a visit, not how much or how often.
- All pushes look the same: no content, the same urgency, the same lifetime of 28 days.

## The kinds

| Kind       | When                                                                            | Who knows it             |
| ---------- | ------------------------------------------------------------------------------- | ------------------------ |
| `message`  | A message or file from one person                                               | The sender's app says it |
| `group`    | A message in a group, or an invitation to one                                   | The sender's app says it |
| `contact`  | A contact request, or a yes to yours                                            | The sender's app says it |
| `call`     | Somebody calls                                                                  | The sender's app says it |
| `security` | A device was linked or removed, or the account was moved to new keys (recovery) | The server knows it      |

- **Each can be switched off,** in the same place as the notices of the open app. The server then sends no push for it. Nothing is sent first and hidden later.
- **Some warnings cannot come as a push.** That a contact has new keys is only found by the app, when it is open. A login with your own key looks like yours to the server.
- **Muted chats still count.** Only your device knows what is muted, and telling the server would tell it who bothers you.

## Permission

- Off until the user turns it on in the settings. Only that press asks the browser. AEGIS never asks by itself, and says there who learns what.
- "No" is remembered by the browser. AEGIS says where to change it, and does not ask again.
- **Taken back in the browser:** at the next start AEGIS notices it, tells the server, and shows push as off. Until then the push service refuses, and the server deletes the address.
- The choice belongs to this browser. A backup or a linked device does not carry it.

## The address of a browser ("subscription")

The address at the push service is a secret of a kind: whoever has it knows which browser to wake. It is useless without the key of this server, because the browser ties it to that key.

| Question                | Answer                                                                                                                                                                                                                                          |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Rotation**            | AEGIS asks for a new address after 30 days, when it is open. If the browser changes it earlier, AEGIS notices it at the next start. In between, pushes can be missing, never messages                                                           |
| **Revocation**          | It is deleted at the server when push is turned off, the app is locked, the login is ended, the device is removed, the account is deleted or moved, or the permission is gone. Turning it off also ends it at the push service                  |
| **Expired**             | Answers 404 and 410 from the push service delete it at once. An address that no app has confirmed for 30 days is deleted too (`MESSAGE_DAYS`)                                                                                                   |
| **After logging out**   | No push. AEGIS has no button for that, but **locking ends the login,** also when it locks itself. After unlocking, push works again. Without a connection the server cannot hear of it, and goes on under the usual limits until the next visit |
| **One for each device** | A new one replaces the old one. An address belongs to one device only                                                                                                                                                                           |

## Late, double and false pushes

- **Late:** if a device was off, the push can arrive when the message was read elsewhere or has disappeared. So the text says "may". The app closes the notification when it opens.
- **Double:** a new notification takes the place of the old one. There is never more than one.
- **False:** the worker never reads what a push contains. Even a push with text in it, for example from a hacked server, shows the same sentence. It can still wake the device for nothing.
- **Lost:** push services promise nothing. If the service has a problem, the push is dropped, and the next message tries again. **The message itself waits on the server either way.** One is also missing if a connection broke without a word less than a minute ago, because the server still takes the device for connected.

## Abuse

| Danger                                                                  | Answer                                                                                                                                                             |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A user gives a false address, so that the server attacks something else | Only HTTPS, only the known hosts of the four services, only the normal port, no redirects, 10 seconds at most. The answer is not read                              |
| Someone writes a lot, to make a phone ring all the time                 | One push until the owner comes back                                                                                                                                |
| A changed app says "call" for everything                                | At most once a minute and five in all, until the owner comes back. **A stranger can do this,** because the server does not know who is a contact. Blocking ends it |
| A stolen login registers its own address, to learn when messages come   | The real app writes its own address back whenever it connects. Ending the other login deletes the address                                                          |
| The database is stolen                                                  | The thief gets the addresses and the key for pushes, and can wake devices with the same sentence. Not more. The remedy is below                                    |

## The key of the server

- Push services want to know who sends. Each push is signed with ECDSA P-256, as [RFC 8292](https://www.rfc-editor.org/rfc/rfc8292) says. Node.js makes the signature. **This key has nothing to do with the encryption of messages,** and no private key of a user is involved.
- The server makes it at the first start with `PUSH=on`, and keeps it in its database.
- **Backups hold neither this key nor any address.** After a restore, apps register again by themselves.
- **To replace it,** stop the server, delete the only row of `push_key`, and start again. Apps notice the new key and ask the browser for a new address.
- **Because pushes are empty, there is no encryption of their content** ([RFC 8291](https://www.rfc-editor.org/rfc/rfc8291)), and AEGIS does not keep the keys that a browser offers for it.

## What we do not claim

- That push is anonymous, or that the push service learns nothing
- That a push arrives, or arrives in time for a call
- That a push means "delivered" or "read"
- That somebody independent has reviewed this
