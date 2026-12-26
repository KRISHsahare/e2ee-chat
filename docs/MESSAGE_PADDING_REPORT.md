# Message padding: report

Part 5B, 25 December 2026. The [design](MESSAGE_PADDING_DESIGN.md) says why it is built this way. This page checks it against the requirements, and says what it costs.

**Padding hides how long a message is, to within seven sizes. It does not hide who writes to whom, when or how often, and it is no protection against traffic analysis.** Nobody outside the project has reviewed it.

## How it works

The content becomes JSON. Spaces are added until it has 512, 1,024, 2,048, 4,096, 8,192, 16,384 or 32,256 bytes. Then it is encrypted with AES-256-GCM. The receiver checks the tag first, and then the JSON reader skips the spaces.

## Requirements

| Requirement                          | Result                                                                                                                                                           |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pad before encryption                | Yes, in `encodeContent`. Every kind of message goes through it                                                                                                   |
| Integrity and authenticity           | The spaces are covered by the tag. One changed bit in them, and the message is refused                                                                           |
| A versioned format                   | **The first byte of a message, 3 or 4, says how the content is read. There is no new number.** Old versions can read padded messages because of that (see below) |
| Secure randomness where required     | None is required. The sizes are fixed on purpose: random lengths can be averaged out. Keys and IVs are as random as before                                       |
| Remove the padding after decryption  | Yes, and only after the tag was right                                                                                                                            |
| Reject malformed padding             | Anything but white space after the JSON is no valid content. The chat shows a message that it cannot display                                                     |
| Reject unsupported versions safely   | Kept encrypted, shown in the chat, and read after an update                                                                                                      |
| Size limits                          | 31,000 bytes of content to send, and 32 KiB for an encrypted message, on the server **and now also in the app**                                                  |
| Avoid memory exhaustion              | **One gap found and closed,** see below                                                                                                                          |
| Ratchet stays right                  | It moves on only after the tag was right. After damaged padding, the next messages arrive in both directions                                                     |
| Nothing is dropped silently          | Every refused message leaves a line in the chat                                                                                                                  |
| Old and new versions read each other | Yes, tried with the real app from before part 4                                                                                                                  |

**Why no new version number:** apps from before would refuse messages with one. JSON allows spaces at the end, so versions 3 and 4 already include this padding. Padding that a JSON reader cannot skip would need a new number. This was approved with the design.

**Why other sizes are not refused:** older apps send none, and the sizes may change. White space of another length harms nobody.

## The gap that was found

The server refuses messages above 32 KiB, but the app did not check it. The app does not trust the server. A hostile one could have sent huge messages with an unknown version. The app keeps up to 1,000 of those for a later update, so they could have filled the storage of the device.

Now the app refuses what is larger than any message can be, before it decodes it, and shows it as unreadable. **What remains:** the browser has received the data by then. A page cannot limit that, so a hostile server can still waste memory and data for a moment, or simply not deliver anything.

## What it costs

Measured with `npm run measure-padding -w @e2ee-chat/web` on a laptop (Core i5-13420H, Node 24.22). Bytes are what goes to the server for one message in format 3, with everything around it. The time is for encrypting and decrypting once, the median of 400.

| Message               | Bytes before | Bytes now | Factor | Time before | Time now |
| --------------------- | ------------ | --------- | ------ | ----------- | -------- |
| Empty text            | 324          | 972       | 3.00   | 1.17 ms     | 0.80 ms  |
| Text of 3 letters     | 328          | 972       | 2.96   | 0.80 ms     | 0.80 ms  |
| Text of 50 letters    | 388          | 972       | 2.51   | 0.83 ms     | 0.93 ms  |
| Text of 487 letters   | 972          | 972       | 1.00   | 0.87 ms     | 0.76 ms  |
| Text of 488 letters   | 972          | 1,656     | 1.70   | 0.78 ms     | 0.84 ms  |
| Text of 5,000 letters | 6,988        | 11,212    | 1.60   | 0.83 ms     | 0.88 ms  |
| Longest text          | 41,624       | 43,296    | 1.04   | 1.05 ms     | 1.13 ms  |
| "Delivered"           | 372          | 972       | 2.61   | 0.82 ms     | 0.86 ms  |
| "Read"                | 368          | 972       | 2.64   | 0.84 ms     | 0.82 ms  |

- **Time:** no clear difference. The values differ by about 0.1 ms in both directions, and the first row before padding is slower by chance. Adding the spaces takes about 1.4 µs.
- **Bandwidth:** a text of 50 letters with both receipts needs 2.8 KiB instead of 1.1, so 2.6 times as much. For 100 such texts a day that is about 175 KB more in each direction of the server.
- **Limit for every message:** the content has at most 512 bytes, or less than twice its own size. A test checks this.

**Is that acceptable?** We think so: a day of 100 texts costs less than one photo. The factor is large because short messages were small.

## Tests

| #   | Case                                | Where                                                                                       |
| --- | ----------------------------------- | ------------------------------------------------------------------------------------------- |
| 1   | Very short message                  | `padding`: "Yes", "No" and one letter                                                       |
| 2   | Empty message                       | `padding`, as content. The message box does not send one                                    |
| 3   | Typical text                        | `padding`                                                                                   |
| 4   | Longest text                        | `padding`: 31,000 bytes, with all that can come with it, to two devices                     |
| 5   | Unicode                             | `padding`: joined and separate accents, zero bytes, half a character                        |
| 6   | Emoji                               | `padding`: families, skin tones, flags                                                      |
| 7   | Many languages                      | `padding`: nine, in both directions of writing                                              |
| 8   | Damaged padding                     | `padding`: a changed bit. `padding-damaged`: five kinds that a faulty app encrypts properly |
| 9   | Invalid ciphertext                  | `chat-client`, and `message.test.ts` with every single bit                                  |
| 10  | Too large                           | `padding-damaged` for the app, `server.test.ts` for the server                              |
| 11  | Old format                          | `padding`: without padding. `old-app.manual.ts`: the real old app                           |
| 12  | New format                          | Every test with the real server checks that all it sent has one of the seven sizes          |
| 13  | Random round trips                  | `padding`: 3,000 texts over the sizes, each gets the smallest one that fits                 |
| 14  | Several messages of the same length | `padding`: one size, but every ciphertext is different                                      |
| 15  | Speed and bandwidth                 | `measure-padding`, and the limit above as a test                                            |

`padding` and `padding-damaged` are in `apps/web/test`. **The steps:** each size is tried when it is exactly full, one letter below and one above, with letters of 1, 2 and 4 bytes.

**Broken on purpose:** 8 rules when it was built, and 6 more now. A test noticed each.

## Known limits

- Timing, frequency, sender, recipient and the step itself stay visible. So do photos and long lists of group changes. The [threat model](THREAT_MODEL.md) has the full list.
- Whoever uses an older app sends messages without padding, and can be told apart by that.
- Damaged padding is shown with the same words as content from a newer app, because the app cannot tell the two apart.
- The time was measured in Node.js on a laptop, not in a browser or on a phone.
- No real conversations were measured. The sizes were chosen with a model.
