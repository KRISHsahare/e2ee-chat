# Message padding: design

- **Status: built in part 5B,** after the owner approved P1 to P4. Both on 25 December 2026. It closes PAD-01 (finding A20). The text below is the design as it was approved, so "today" in it means before. [What was built](#what-was-built) is at the end, and the [report](MESSAGE_PADDING_REPORT.md) has the tests and the measured cost.
- **In one sentence:** the app adds spaces to the content before it is encrypted, up to 512, 1,024, 2,048, 4,096, 8,192, 16,384 or 32,256 bytes, for every kind of message.
- **It hides how long a message is. It does not hide who writes to whom, when, or how often.** Padding alone is no protection against traffic analysis.

## The problem

AES-GCM does not change the length. The server therefore sees the length of the content exactly, and so does the size of every waiting message in its database and log. Today "No" has 27 bytes and "Yes" has 28.

Measured with the app's own encoder and made-up content, without header, IV and tag:

| Content                      | Format 3 | Format 4 | Copy for own devices |
| ---------------------------- | -------- | -------- | -------------------- |
| Text "No"                    | 27       | 102      | 227                  |
| Text "Yes"                   | 28       | 103      | 228                  |
| Contact accepted             | 36       | 111      | 236                  |
| Contact requested            | 37       | 112      | 237                  |
| Deleted                      | 57       | 132      | 257                  |
| Read                         | 58       | 133      | 258                  |
| Delivered                    | 61       | 136      | 261                  |
| Reaction                     | 74       | 149      | 274                  |
| Text of 50 letters           | 75       | 150      | 275                  |
| Text of 50 letters, in group | 239      | 314      | 439                  |
| Document                     | 265      | 340      | 465                  |
| Voice message                | 483      | 558      | 683                  |
| Group log, 1 change          | 646      | 721      | 846                  |
| Photo, small preview         | 3,306    | 3,381    | 3,506                |
| Group log, 20 changes        | 11,495   | 11,570   | 11,695               |
| Photo, largest preview       | 15,302   | 15,377   | 15,502               |

So almost every kind of message has a length of its own. In the model below, the size alone tells texts from receipts and reactions in 99 % of cases.

## Where the padding goes

```text
content  →  JSON (with the list of devices, in format 4)  →  UTF-8  →  + spaces  →  AES-GCM  →  header || IV || ciphertext || tag
```

- **After everything that has a length, and before the encryption.** Added earlier, the list of devices or the envelope for own devices would give the length away again. Added after the encryption, it would not be authenticated, and anyone
  could cut it off.
- **In one place:** `encodeContent` in `apps/web/src/client/content.ts`. Every message goes through it: private, group, receipts, and copies for own devices, in formats 3 and 4. A place in `packages/crypto` was considered, but that part does not
  know that the text is JSON, and the Lab and other callers encrypt plain texts with it.
- **Counted in bytes, not letters.** "ü" has two bytes and an emoji four or more.
- **Nothing says how long the content was.** Not the header, not the additional data, not the server's API. The spaces themselves are encrypted.
- **Nothing is compressed before encryption,** and that must stay so. Compression would make the length depend on the content again.

### The format

**Padding format 1:**

```text
padded = JSON || 0x20 × (T(n) − n)          n = length of the JSON in bytes
T(n)   = the smallest of 512, 1024, 2048, 4096, 8192, 16384, 32256 that is at least n
```

- **How it is versioned.** The first byte of a message is its version. It is authenticated and says how the content is read. Padding format 1 belongs to versions 3 and 4, whose rule is "the content is JSON". JSON allows spaces at the end, so
  those versions do not change. **Any padding that a JSON reader cannot skip needs a new message version.** The app as it is now, with part 4D, keeps such a message until an update. Released versions cannot read it.
- **The sizes are not part of the format.** Receivers do not need to know them. They can change later without asking anyone.
- **No field says "padded".** A receiver would do nothing with it.

### Other ways that were considered

| Way                                      | Why not                                                                                                                 |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| An extra field in the JSON, `"pad": "…"` | Old apps ignore it as well, but the field itself needs bytes, and the size has to be worked out around it               |
| Zero bytes at the end, as in MLS         | **Tried:** a JSON reader refuses them. v1.0.0 gives up, later versions show something unknown                           |
| A mark and zero bytes, for format 4 only | Would work, as format 4 is not released. But format 3 is the one in use, and two kinds of padding are more to get wrong |
| A new message version                    | Old apps could not read it. Nothing gained over spaces                                                                  |
| Padding outside the encryption           | Not authenticated, and visible as padding                                                                               |
| Every message at the largest size        | 32 KiB for every "read"                                                                                                 |

### Taking it off

1. `openMessage` checks the tag with the whole header, and that the sender, the recipient and the devices are the expected ones. If anything is wrong, it throws, and there is **no text at all**.
2. Only then `JSON.parse` reads the text, and skips the spaces.

There is no step in between that looks at the padding and could fail in a different way. So a server cannot learn anything by sending changed messages and watching the answers, as in padding attacks on CBC. Anything but white space after the JSON is no
valid content, and is shown as something unknown.

## Which sizes

There are no measurements of real conversations: the server must not collect them, and it would be wrong to look into the owner's. The sizes were therefore compared with a model of three kinds of chat. The middle one starts from a
[study of a dating app](https://arxiv.org/pdf/1607.03320), with a median of about 50 and a mean of about 59 letters. **We know these two numbers only from a search result, because the paper could not be opened here.** So the other two are much shorter and much
longer on purpose, and the choice must hold for all three. Each had 100,000 texts.

**How much the size still says about the length of a text, in bits** (0 is nothing):

| Chat, median length | Envelope                | None | Padmé from 256 | Doubling from 256 | **Doubling from 512** | Doubling from 1,024 |
| ------------------- | ----------------------- | ---- | -------------- | ----------------- | --------------------- | ------------------- |
| Short, 20           | Format 3, private       | 6.2  | 0.04           | 0.03              | **0.00**              | 0.00                |
|                     | Format 3, group         | 6.2  | 0.67           | 0.43              | **0.01**              | 0.00                |
| Middle, 50          | Format 3, private       | 6.8  | 0.03           | 0.03              | **0.00**              | 0.00                |
|                     | Format 3, group         | 6.8  | 1.62           | 0.88              | **0.00**              | 0.00                |
|                     | Format 4, for ourselves | 6.8  | 2.80           | 0.72              | **0.01**              | 0.00                |
| Long, 150           | Format 3, private       | 9.3  | 2.62           | 1.34              | **0.64**              | 0.21                |
|                     | Format 3, group         | 9.3  | 4.61           | 1.60              | **0.94**              | 0.28                |

**What it costs.** For each text also one "delivered" and one "read", and a reaction for every tenth. With header, tag and base64:

| Scheme                | Middle chat, for each text | Long chat, for each text | Text told from other kinds by size (guessing gives 68 %) |
| --------------------- | -------------------------- | ------------------------ | -------------------------------------------------------- |
| None                  | 0.92 KiB                   | 1.17 KiB                 | 99 %                                                     |
| Blocks of 160         | 1.30 KiB                   | 1.54 KiB                 | 69 % and 85 %                                            |
| Padmé                 | 0.94 KiB                   | 1.19 KiB                 | 93 % and 98 %                                            |
| Padmé from 256        | 1.68 KiB                   | 1.82 KiB                 | 68 % and 79 %                                            |
| Doubling from 256     | 1.68 KiB                   | 1.93 KiB                 | 68 % and 79 %                                            |
| **Doubling from 512** | **2.72 KiB**               | **2.85 KiB**             | **68 % and 72 %**                                        |
| Doubling from 1,024   | 4.78 KiB                   | 4.84 KiB                 | 68 % and 69 %                                            |

### Why 512 and doubling

- **256 is too small, although an [earlier note](AEGIS_GAP_ANALYSIS.md#2-padding-of-text) proposed it.** In a group, 189 bytes are used before the first letter. The step would lie at 67 letters, in the middle of ordinary messages.
  With 512 it lies at 487 letters in private and 323 in groups. In format 4: 412, 248, and 287 for own devices, or 123 when that copy belongs to a group.
- **1,024 costs almost twice as much** and only helps chats with long texts.
- **Doubling and not Padmé.** Padmé is right for files, where 12 % is a lot of data. A message is small, and Padmé leaves many more sizes: a long text would still tell its length to within a few percent. Seven sizes can tell at most 2.8 bits.
- **Fixed steps and not random lengths.** With random padding, whoever sees many messages can work out the true length from the average. [RFC 8467](https://www.rfc-editor.org/rfc/rfc8467.html) advises against it for DNS for this reason. Fixed steps also
  give the same bytes when a message is sent again, and the same size for all copies.
- **Others do it, too.** [iMessage](https://security.apple.com/blog/imessage-pq3/) pads messages with Padmé before encrypting, and [MLS](https://www.rfc-editor.org/rfc/rfc9420.html) has room for padding inside the encryption and leaves the size to the app.

### Overhead in everyday use

| Case                                                  | Today   | Padded                    |
| ----------------------------------------------------- | ------- | ------------------------- |
| 100 texts a day, with receipts                        |         | +0.2 MiB                  |
| 1,000 texts a day, with receipts                      |         | +1.8 MiB                  |
| One text of 50 letters, 20 members with 3 devices     | 39 KiB  | 54 KiB                    |
| 500 waiting short messages of one pair (the most)     | 115 KiB | 328 KiB                   |
| 5,000 waiting short messages of one sender (the most) | 1.1 MiB | 3.2 MiB of the 20 allowed |

That is three times as much for short chats, but little in absolute terms: a day of 100 texts costs less than a typical photo. The limits of the server can stay as they are.

## Limits

- The server takes 32,768 bytes for one message. The largest header with IV and tag has 493 bytes (format 4, first message, two names of 32 letters). **32,275 bytes remain, so the top step is 32,256.**
- **The limit for a text has to get a little lower:** from 31,744 to 31,000 bytes of content. With every addition, the largest copy for own devices comes to 32,298 bytes today. That is above the top step, and 23 bytes more than the server takes (see below). A text of 31,000 letters is still about 10 pages. Longer ones that already exist
  stay readable, but cannot be forwarded or edited at full length.
- `checkLength` has to measure the content **without** padding.
- **Found on the way:** a text of the greatest length, with a reply, a timer, a group and the first message to an own device all together, would be refused by the server in format 4. This can only happen with several devices, which are switched off.
  The lower limit fixes it: the largest copy is then 31,554 bytes.
- Content above the top step is a fault in the app. It must throw, and never go out unpadded.

## Every kind of message

| Kind                                                                                  | Padded size                            | What that means                                                                     |
| ------------------------------------------------------------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------- |
| Receipts, reactions, deleting, pins, timers, contact requests, profiles, `group-sync` | 512                                    | Same as a short text. All of them are padded, because leaving one out would mark it |
| Short texts, replies, edits, documents                                                | 512                                    |                                                                                     |
| "Read" for many messages at once                                                      | 512 up to 13 IDs (format 3), then more | Many at once stay visible                                                           |
| Voice messages                                                                        | 512 or 1,024                           | The server sees the file next to it anyway                                          |
| Photos and videos with a preview                                                      | 2,048 to 16,384                        | **Stays recognisable.** Its file is on the server at the same time                  |
| Group log                                                                             | 1,024 to 32,256                        | **A long list of changes stays recognisable,** as when someone joins an old group   |
| Copies for own devices                                                                | Like the message, or one step up       | The envelope adds up to about 150 bytes                                             |
| Files themselves                                                                      | No change                              | Already padded with Padmé                                                           |

**Not encrypted, so not padded:** typing signals, being online, acknowledgements, prekeys and device lists. They have their own form, and the server has to understand them.

## Old and new versions

| Sender | Receiver            | Result                                                                                                        |
| ------ | ------------------- | ------------------------------------------------------------------------------------------------------------- |
| New    | Old, from v1.0.0 on | Reads it as before. **Tried** with the decoders of v1.0.0, of commit `9f8f041` and of today                   |
| Old    | New                 | No padding, read as before. An unpadded message is never refused: that would lose messages and protect nobody |
| New    | New                 | Padded                                                                                                        |

- No new message version, no new keys, no change to the server or to any database, and no safety number changes.
- What already waits in the outbox encrypted goes out as it is. It cannot be padded later.
- **Undoing it** is safe at any time, because receivers do not depend on it.
- While people use both versions, **the size also tells the server who has an old app.** This ends with the updates.

## Is it secure?

| Question                                             | Answer                                                                                                                       |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Does it weaken AES-GCM?                              | No. The padding is ordinary plaintext. Keys, IVs and additional data stay as they are, and each message has a key of its own |
| Can someone change or remove the padding?            | Not without breaking the tag                                                                                                 |
| Can the server learn something from errors?          | No. The padding is only read after the tag was right                                                                         |
| Does known plaintext (spaces) help an attacker?      | No. AES-GCM is made for attackers who know parts of the text, and JSON was predictable before                                |
| Can a contact put something in place of the padding? | Only white space. Anything else is no valid content. Contacts can write whatever they want anyway                            |
| Can the time for reading it tell something?          | The app needs a little longer for larger steps. The size of the step is public already                                       |

This is our own reasoning and has not been reviewed by anyone outside.

## What stays visible

- **Who writes to whom, when, how often,** and from which address
- **The kind of message, by its timing:** something that goes back at once after every message is a receipt, whatever its size
- **The step.** "Longer than 487 letters" is visible, and so are photos and long lists of changes
- **Groups:** many copies of one size at one moment. Copies of one message have the same ID in format 4
- **Whether a message starts a session,** the names and, in format 4, the devices: they are in the header
- **Files:** rough size and time
- The app of whoever has not updated

To hide timing, an app would have to send at a fixed pace, with made-up messages in between. That costs battery and data all day, and is not proposed. **No text in the app or README may say that padding protects against traffic analysis.**

## The plan for building it

1. Tests first, see below.
2. `encodeContent`: add the spaces. About ten lines, with the table of sizes and the reason for it.
3. `checkLength`: measure without padding, with the new limit.
4. PROTOCOL.md, MESSAGE_FORMAT.md, THREAT_MODEL.md and README.md: say what is hidden now, and what is not.
5. Explain it in the Security Lab, if wanted.

### Tests

| Test                                                                                                                      | Fails today |
| ------------------------------------------------------------------------------------------------------------------------- | ----------- |
| "Yes" and "No", a reaction and both receipts have the same size **on the server**, in private and in groups               | Yes         |
| Everything that the clients in the existing tests send has one of the seven sizes, whatever it is. Finds a forgotten path | Yes         |
| Exactly at a step, one byte below and above, with emoji and "ü"                                                           | Yes         |
| The longest text with every addition, names of 32 letters, the first message, for own devices: the server takes it        | No          |
| One byte too much throws, and nothing is sent                                                                             | No          |
| Spaces at the end that the user typed are still there                                                                     | No          |
| A message without padding is read. The real old app reads a padded one, and the other way round                           | No          |
| A changed bit anywhere in the padding: "Could not decrypt", and the ratchet stays as it was                               | No          |
| Sent again after a restart: the same bytes                                                                                | No          |
| The independent receiver in `interoperability.test.ts` understands it                                                     | No          |

Then each protection is broken once on purpose: no padding at all, padding before the list of devices is added, letters counted instead of bytes, and receipts left out. A test has to notice each.

**Done when** all of this passes, also in format 4, and the sizes in the server's database are the seven of the table plus the header.

## Decisions of the owner

All four were approved as recommended.

| #   | Decision                                           | Recommendation                                                                           |
| --- | -------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| P1  | Smallest size                                      | **512.** 256 saves about 1 KiB for each text and shows more in groups and on own devices |
| P2  | Pad receipts and other small messages              | **Yes.** They are most of the cost, but an exception would mark them                     |
| P3  | Lower the longest text from 31,744 to 31,000 bytes | **Yes.** Otherwise the largest messages have no step                                     |
| P4  | A setting to turn it off                           | **No.** Whoever turns it off stands out, and the cost is small                           |

## What was not done

- No real conversation was measured. The model is an assumption, above all the number of receipts and reactions.
- The two numbers of the study were not checked at the source.
- Nothing was tried on a slow network or a phone.

## What was built

- **As designed:** `encodeContent` pads, `contentSize` measures without padding, and a text may have 31,000 bytes of content. Nothing changed on the server, in a database, in keys or in the message version.
- **More than planned, in the Security Lab:** its samples are padded too, as in the app. "Tampering" would have got more than 500 buttons, one for each byte, so it leaves out the padding and says so. "What the server sees" shows the beginning of the encrypted text
  and how much is padding.
- **Every test with the real server** now ends with a check that all it sent has one of the seven sizes. So a kind of message added later cannot be forgotten.
- **The real app from before part 4** and today's app understand each other in both directions (7 tests).
- **Broken on purpose:** no padding, padding before the list of devices, letters instead of bytes, receipts, "read" or copies for own devices left out, too large content sent unpadded, and the old limit. A test noticed each of the 8.
- **Not tried:** a slow network, a phone, and real conversations.
