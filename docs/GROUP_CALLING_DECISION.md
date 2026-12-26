# Decision: calls in groups

- **Status: the design with the defaults G1 to G10 was approved by the owner on 26 December 2026. Nothing is built.** Task: part 8C.
- **Building waits for the [open gates](CALLING_IMPLEMENTATION_REPORT.md#gates-before-anyone-uses-it-or-group-calls-start) of calls between two people:** the review by someone outside, and real phones and networks. A group call here is several of those calls side by side, so a fault in them would be in every group call too.
- Belongs to it: [threat model for group calls](GROUP_CALLING_THREAT_MODEL.md), [calls between two people](CALLING_PROTOCOL_DECISION.md).
- Written by the authors of AEGIS. Nobody outside has reviewed it, so nobody may call group calls secure.

## Recommendation

**Up to 4 people, each connected to each other one (a mesh). No media server, no shared key, no new cryptography.** Voice first, video after it was measured on a weak phone.

Each pair has its own connection, exactly like a call between two people today: a new certificate, its fingerprint in an encrypted message, and the identity check before anything is sent. **More than 4 people need a media server, and that stays a decision of its own.**

## Mesh or media server

| Question                                  | Mesh, up to 4                                               | Media server (SFU) with SFrame                                                                                    |
| ----------------------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Who can read the media                    | Only the two ends of each connection                        | The server could, unless **our own code** encrypts every frame correctly                                          |
| New cryptographic code                    | **None**                                                    | SFrame in a worker, and handing out keys                                                                          |
| Can a participant speak as somebody else? | **No.** Every pair has other keys                           | **Yes.** Whoever can listen has the key to send ([RFC 9605](https://www.rfc-editor.org/rfc/rfc9605), section 7.2) |
| Someone is removed                        | Their connections end. They have no key of anyone else      | Everyone needs a new key, and there is a short time in between                                                    |
| What each person sends                    | One copy for each other person                              | One copy                                                                                                          |
| Practical size                            | About 4. Common advice, and it depends on upload and device | Our groups have at most 20 members, which an SFU can serve                                                        |
| New server                                | None, only the relay                                        | One more that everybody on the internet can reach                                                                 |

**The limit is work, not security.** Each browser has to compress its picture once for each other person, so a fourth person means three times. Sources that compare the two: [BlogGeek](https://bloggeek.me/webrtc-p2p-mesh/), [Fora Soft](https://www.forasoft.com/learn/video-streaming/articles-streaming/sfu-mcu-mesh-topologies). Neither is an independent measurement, so we have to measure ourselves.

### What it costs

Our arithmetic, for 4 people with 450 kbit/s for each picture and its sound:

| What                   | Value                                                                                                                                                |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Each person sends      | 1.35 Mbit/s, and receives as much                                                                                                                    |
| Connections            | 6                                                                                                                                                    |
| The relay moves        | 5.4 Mbit/s in and 5.4 out, about 4.9 GB in an hour                                                                                                   |
| Places at the relay    | Up to 36, because each browser asks for one at each of three addresses, for each connection. **The range of 101 ports is full after two such calls** |
| Places for one account | Up to 9 of the 30 that are allowed. Changes of network add more for some minutes                                                                     |

So `min-port` and `max-port` need a larger range before group calls, and `total-quota` too.

## How it works

### Starting, joining and leaving

All messages go inside encrypted group messages, one copy for each member as always. The server cannot read them.

| Step                  | What happens                                                                                                                                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Start**             | A member opens a call. Every member who has joined the group hears of it. It rings once, and after that the chat shows "Call in progress" with a button "Join"                                               |
| **Join**              | The new person writes to everyone. Each participant answers "I am here". Then each pair connects                                                                                                             |
| **Who offers**        | In every pair the one with the lower username. This never changes, so two offers cannot cross, also if both join at the same moment                                                                          |
| **Leave**             | Closes the own connections, and tells the others. **Nobody can end the call for everyone.** It is over when fewer than two are left                                                                          |
| **Two start at once** | The lower call ID counts, as for two people today. The others move over                                                                                                                                      |
| **Too many**          | Each app connects to at most 3 others and tells anyone else "full". Whoever hears "full" once leaves completely. If two people want the last place at the same moment, both can be turned away and try again |
| **Rejoin**            | Like joining. Every pair gets a new number, a new certificate and a new check. Nothing old is used again                                                                                                     |

**There is no list of participants that somebody hands out.** Each app shows only those whom it is connected to and has checked itself. Anyone who is said to be there but is not connected is shown as "not connected to you".

### Who may take part

- Only members who have joined, with the keys from the group's signed list. The call does not add rights.
- Members of a group do not have to be contacts. Today only contacts can call each other (C4), so this is a new decision: **G4**.
- Two people who have blocked each other are not connected. Both see that the other one is missing for them.

### The parts that were asked for

| Asked for                      | Answer                                                                                                                                                                                                                                                                       |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Participant authentication** | The check of calls between two people, for each pair. The keys come from the signed list                                                                                                                                                                                     |
| **Media key distribution**     | None is needed. The browsers of each pair agree on keys (DTLS-SRTP), and nobody else gets them                                                                                                                                                                               |
| **Membership changes**         | Each app follows the signed list. Someone new gets connections of their own and nothing from before                                                                                                                                                                          |
| **Participant removal**        | Each app ends its connection as soon as it knows the signed `remove`. So that the server cannot hold this back, participants tell each other over their connections which change is their newest. Whoever is behind asks for the list, and shows a warning until it is there |
| **Rejoining**                  | New connections. Someone who was removed needs a new invitation first                                                                                                                                                                                                        |
| **Key rotation**               | New keys for each connection, not during one. **When someone leaves, nothing has to change,** because nobody else's key was known to them                                                                                                                                    |
| **Compromised participant**    | Hears and sees everything in the call and can pass it on. Cannot pretend to be another participant, and cannot read earlier calls. See the [threat model](GROUP_CALLING_THREAT_MODEL.md)                                                                                     |

For comparison: in Discord's design a removed person can still read media for about two seconds ([DAVE](https://github.com/discord/dave-protocol/blob/main/protocol.md)). In Signal's, new keys are used after 3 seconds ([Signal](https://signal.org/blog/how-to-build-encrypted-group-calls/)). Both need that time because they use a media server.

### On the screen

- **Tiles** for up to 4 people, with name, muted, camera off, weak connection, and whether you compared the safety number.
- **Who speaks** is measured by each app from the sound that it receives. It is not sent, because that would show loudness beside the encryption (C6).
- **The quality** is shown for each person, because every connection is another one.
- **You control only yourself.** Nobody can mute or remove others in the call. An administrator can remove someone from the group, and that ends their part.
- **Reconnecting** happens for each pair. If one breaks for good, only that pair is set up again. That also helps Firefox, where a call between two people ends today after a second change of network.

## If more than 4 people are wanted later

It needs its own approval, and a reviewer **before** it starts. What we know today:

| Part                                                           | State                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Cipher**                                                     | SFrame (RFC 9605). A standard, but no browser that we know offers it ready-made. W3C's [draft](https://www.w3.org/TR/webrtc-encoded-transform/) of 25 June 2026 describes it. We would run it ourselves in a worker: Chrome 141, Firefox 117, Safari 15.4 ([MDN](https://github.com/mdn/browser-compat-data/blob/main/api/RTCRtpScriptTransform.json)) |
| **Keys, first way**                                            | "Sender keys", section 5.1: everyone makes their own key and sends it to the others over the messages that exist. New keys when someone leaves. Fits our identities. Participants can imitate each other                                                                                                                                               |
| **Keys, second way**                                           | MLS, section 5.2, as Discord does. Stronger for large groups, but needs new identities and a server that puts changes in order. We found no audited library for browsers                                                                                                                                                                               |
| **[mediasoup](https://mediasoup.org/documentation/overview/)** | Fits best: a part for Node.js that only handles media. It offers no end-to-end encryption itself                                                                                                                                                                                                                                                       |
| **[LiveKit](https://docs.livekit.io/transport/encryption/)**   | Has end-to-end encryption, but its simple way is **one key for the whole room**, and our app would have to hand out all keys anyway. Its page does not name the format. It also brings its own rooms and logins                                                                                                                                        |
| **Easy to get wrong**                                          | One key belongs to one sender, a counter never repeats, short proofs can be guessed, pictures stop after a new key until a full picture comes. Repeated frames are ours to refuse (sections 4.4.1, 6.2, 7.4, 7.5)                                                                                                                                      |

## Points that were decided

All ten recommended defaults were approved on 26 December 2026. The approval is about the design. It does not replace the review.

| #   | Point                       | Recommended default                                                                           | Alternative                                                        |
| --- | --------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| G1  | Path                        | **Mesh**                                                                                      | Media server with SFrame, or no group calls                        |
| G2  | Size                        | At most 4 people, or 3 if a weak phone cannot do it                                           | 3 from the start                                                   |
| G3  | Order                       | Voice first. Video after a measurement                                                        | Both at once                                                       |
| G4  | Members who are no contacts | They can be in the same call. The tile says "not compared"                                    | Only contacts are connected. The others are missing for each other |
| G5  | Who can start a call        | Every member who has joined                                                                   | Only administrators                                                |
| G6  | Ringing                     | Once, in groups of up to 4 members. Larger groups only see "Call in progress"                 | Always, or never                                                   |
| G7  | Ending                      | Everyone only leaves for themselves                                                           | Administrators can end it for all                                  |
| G8  | Network address             | Always through the relay, as today (C2)                                                       | None that we recommend                                             |
| G9  | The identity check          | **Stays as it is until the review.** The reviewer is asked if the group has to be named in it | Add the group now, which changes an unreviewed step                |
| G10 | Switched on                 | Off for everyone, with a switch of its own, until this design was reviewed too                | On together with calls between two people                          |

## What it would change

| Part                        | Change                                                                                                               |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `packages/crypto`           | Nothing                                                                                                              |
| Bytes of the message format | Nothing. A new kind of content inside. Older apps show "not supported" for it, so old pages have to reload first     |
| Databases                   | Nothing in the server's. In the browser a new kind of line in the chat                                               |
| API                         | `GET /api/calls` also says if group calls are on                                                                     |
| `calls/link.ts`             | Used as it is, once for each pair                                                                                    |
| `calls/calls.ts`            | Knows exactly one call with one person. Groups need their own steps beside it, and only one of the two can be active |
| Several devices             | Not together, as today: the server refuses to start with both                                                        |
| Relay                       | More ports and a higher total limit                                                                                  |

## Tests that decide if it works

Every attack is first run without its protection, to see that the test can fail.

| Asked for                    | Test                                                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Two and more participants    | 2, 3 and 4 real browser windows hear each other. A fifth is told that the call is full                                    |
| Joins during a call          | Hears from then on, and the others hear no gap                                                                            |
| Leaves during a call         | The others go on. After the last one, no microphone or camera is live anywhere                                            |
| Removed during a call        | All connections to them end. Also when the server holds the news back from one participant                                |
| Network interruption         | One person loses the network: only their connections are repaired                                                         |
| Simultaneous joins           | Two at the same moment, also for the last place. Two who start at once                                                    |
| Incompatible browser         | No button, and a sentence that says why. The others are not disturbed                                                     |
| Invalid call credentials     | A wrong or ended login for the relay, another certificate, keys that are not in the list, a former member, a non-member   |
| Attacks between participants | One connects two others as if both talked to them. One claims that somebody is there. One sends the news of another group |
| Real hardware                | 4 phones or computers in different networks: sound, heat, battery, upload                                                 |

An implementation report follows when there is something to report.

## What we read

On 26 December 2026: [RFC 9605](https://www.rfc-editor.org/rfc/rfc9605) sections 4 to 9, W3C's draft (the later part only as a summary), MDN's data, and the pages of Signal, Discord, LiveKit, mediasoup, BlogGeek and Fora Soft that are linked above. Discord's protocol was read only in its first part. **Nothing was tried in a browser for this decision.** Read the sources in full before building anything with a media server.
