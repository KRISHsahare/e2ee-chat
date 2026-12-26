# Decision: how calls are encrypted

- **Status: path A with the defaults C1 to C10 was approved by the owner on 25 December 2026, for stages 0 to 2.** Calls between two people are built and switched off ([implementation report](CALLING_IMPLEMENTATION_REPORT.md)). Task: CALL-01.
- **Who decides:** the owner of the project.
- **Belongs to it:** [architecture](CALLING_ARCHITECTURE.md), [threat model](CALLING_THREAT_MODEL.md), [implementation plan](CALLING_IMPLEMENTATION_PLAN.md).
- Written by the authors of AEGIS. **Nobody outside has reviewed it.**

## The question

AEGIS had no calls when this was written. A call needs live media, which cannot go through the message queue. Which established protocols protect the media, and how does each side know that the keys belong to the person in the chat?

## Transport encryption is not end-to-end encryption

WebRTC always encrypts media, with keys that the two ends of **one connection** agree on (DTLS-SRTP). Two questions decide whether that is end-to-end:

1. **Who is at the other end of the connection?** The keys are tied to a certificate, and its fingerprint travels through signaling. Whoever can change the signaling can put themselves in the middle ([RFC 8826](https://www.rfc-editor.org/rfc/rfc8826), section 4.3.2). An ordinary app sends the fingerprint through its server, so it has to trust that server.
2. **Where does the connection end?** In a call between two people it ends at the other person, also with a TURN relay in between, because the relay only passes packets on. With a server that distributes media to a group (SFU), it ends **at that server**. The media is readable there, unless it is encrypted a second time.

| Way of the media              | DTLS-SRTP alone                                   | What makes it end-to-end                            |
| ----------------------------- | ------------------------------------------------- | --------------------------------------------------- |
| Direct, between two people    | End-to-end **only if** the fingerprint is genuine | A fingerprint that the server cannot change         |
| Through TURN                  | The same                                          | The same. The relay has no key                      |
| Everyone with everyone (mesh) | The same, for each pair                           | The same, for each pair                             |
| Through an SFU                | **Not end-to-end.** The server reads it           | A second encryption of every frame, with other keys |

## Recommendation

**Path A: DTLS-SRTP from the browser, with fingerprints that travel inside the encrypted AEGIS messages. No media server.**

- **Calls between two people:** each side makes a new certificate for each call. Its fingerprint goes to the other side in an ordinary encrypted message, which only the known keys of the two people can produce. The browser then refuses any other certificate.
- **Small groups:** the same connection between every two participants, for at most 4 people. No new cryptography.
- **Larger groups:** not now. They need an SFU and SFrame, which is [a decision of its own](#larger-groups-later).

This is not a new idea. **Wire says that it does the same:** DTLS-SRTP, with fingerprints checked over its authenticated Double Ratchet sessions ([Wire](https://wire.com/en/security)). The WebRTC security documents name an independent check of the fingerprint as the protection against a dishonest calling service.

### How a call is bound to an AEGIS identity

```text
safety number   compared by people         covers both identity keys and signing keys
      ↓
session         X3DH-like, Double Ratchet  both users' keys are in the AAD of every message
      ↓
call message    AES-256-GCM                holds the call ID and the certificate's fingerprint
      ↓
DTLS            by the browser             fails if the certificate has another fingerprint
      ↓
SRTP            by the browser             keys come from this DTLS connection only
```

So a call is exactly as trustworthy as the chat. **If the numbers were never compared, a server that lied from the start could also be in the middle of the call.** The call must say so.

### One gap, and how to close it

A fingerprint proves which certificate is used, not for whom it was meant. Mallory is a contact of Alice and of Bob. Alice calls Mallory, and Mallory passes Alice's fingerprint on to Bob as his own, and Bob's back to Alice. Alice and Bob are then connected, and each believes to be talking to Mallory. Mallory hears nothing, but both are deceived. [RFC 8844](https://www.rfc-editor.org/rfc/rfc8844) describes this family of attacks.

Its remedy is a value in the DTLS handshake that names the identity. We found no way to set it from a web page. **Proposal:** the first thing that goes through the new connection, over a WebRTC data channel, is "call ID, my username and keys, your username and keys". Each side compares it with what it expects, and only then switches on the microphone. Mallory cannot change it, because the connection belongs to Alice and Bob.

This is a comparison inside an encrypted channel, not a new cipher or key exchange. **It is still our own step, and the first thing a reviewer should look at.**

## The options

| Question                         | A: DTLS-SRTP, checked fingerprints | B: A and SFrame for two people | C: SFU, SFrame, keys over AEGIS messages | D: SFU, MLS and SFrame      | E: RingRTC                | F: no calls |
| -------------------------------- | ---------------------------------- | ------------------------------ | ---------------------------------------- | --------------------------- | ------------------------- | ----------- |
| Media cipher made by             | **The browser**                    | Browser, and our worker        | Browser, and our worker                  | Browser, and our worker     | Signal                    | –           |
| New cryptographic code from us   | **None.** One comparison           | SFrame                         | SFrame, and changing keys                | SFrame, and an MLS library  | Little                    | None        |
| Server can read media            | No                                 | No                             | No, if our code is right                 | No, if our code is right    | No                        | –           |
| Bound to safety numbers of today | **Yes**                            | Yes                            | Yes                                      | **No.** New identities      | We would have to build it | –           |
| Forward secrecy                  | **Yes,** new keys for each call    | Yes                            | Needs new keys for each change           | Yes                         | Yes                       | –           |
| People in a call                 | 2, and up to 4 as a mesh           | 2                              | More                                     | Many                        | 2, more with its server   | –           |
| Runs in a browser                | **Yes**                            | Yes, recent ones               | Yes, recent ones                         | Yes, recent ones            | **No.** For native apps   | –           |
| License                          | –                                  | –                              | mediasoup ISC, LiveKit Apache-2.0        | Depends                     | **AGPL-3.0**              | –           |
| New servers                      | TURN                               | TURN                           | TURN and SFU                             | TURN, SFU, order of changes | TURN and its server       | None        |
| **Result**                       | **Recommended**                    | No                             | **Later, for larger groups**             | Look at again with D8       | No                        | Valid       |

**Why not B.** A second encryption helps when somebody stands in the middle who has the first key. Between two people nobody does. It would add our own code to the most sensitive path, and no protection.

**Why not SDES,** where the media key itself is sent through signaling: WebRTC forbids it. Whoever got that message later could open a recorded call.

**Why not the identity feature of WebRTC,** where a provider vouches for people: it needs a trusted provider, which AEGIS does not have, and as far as we know it is not available in all browsers.

**F is a fair choice.** The [gap analysis](AEGIS_GAP_ANALYSIS.md) advised to postpone calls. A relay costs money every month, and a server that delivers changed scripts could listen, as the [threat model](CALLING_THREAT_MODEL.md#what-gets-worse) explains.

## Larger groups, later

In a mesh everyone sends their media once for each other person. With more than about 4 people, that is too much for a normal upload and for phones. Then an SFU is needed: a server that gets each stream once and passes it on.

- **Cipher:** SFrame ([RFC 9605](https://www.rfc-editor.org/rfc/rfc9605)), a standard since 2024. It encrypts whole frames before WebRTC packs them.
- **Keys:** the "sender keys" from its section 5.1. Each participant makes a key and sends it to the others over an existing encrypted channel, which AEGIS has. When someone leaves, everybody makes a new one. Signal describes the same for its group calls ([Signal](https://signal.org/blog/how-to-build-encrypted-group-calls/)): new keys at every joining and leaving.
- **Problem 1: nobody's browser does it for us.** W3C's draft of June 2026 has ready-made SFrame classes. Chrome 159 has none of them, as we tried, and MDN lists none. We would run SFrame ourselves in a worker (`RTCRtpScriptTransform`: Chrome 141, Firefox 117, Safari 15.4).
- **Problem 2: participants can imitate each other.** Whoever has a key to listen can also send with it (RFC 9605, section 7.2).
- **Problem 3: it is easy to get wrong.** An audit of Discord's protocol for exactly this found 15 issues, one of high severity: a key that never changed ([Trail of Bits](https://trailofbits.com/library/discord-dave/)).

So path C should only be built **with a reviewer from outside**, and after calls between two people work.

## Points to decide

Approving path A means deciding these too. Each has a recommended default. **All ten defaults were approved.** One differs in the code: the setting in C2 for direct connections was not built, so calls always go through the relay. That is the more private half of it.

| #   | Point                         | Recommended default                                                                                | Alternative                                                                   |
| --- | ----------------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| C1  | Path                          | **A**                                                                                              | F, no calls                                                                   |
| C2  | Who sees your network address | **Only the relay.** Contacts never see it. A setting allows direct connections with contacts       | Direct first, relay as a fallback: cheaper and faster, but shows your address |
| C3  | Relay                         | Our own coturn, beside the server. No public STUN server                                           | A paid relay. Another company then sees who calls whom                        |
| C4  | Who can call                  | Only accepted contacts                                                                             | Everyone                                                                      |
| C5  | Contact was never compared    | The call works, and says "not compared" all the time                                               | No calls before comparing                                                     |
| C6  | Sound                         | Constant bit rate, and no loudness beside the encrypted part                                       | The browser's setting. Saves data, but shows when someone speaks              |
| C7  | Call history                  | One line in the chat, on the device only. Not in backups                                           | None at all                                                                   |
| C8  | Group calls                   | Up to 4, as a mesh. An SFU is decided separately                                                   | No group calls                                                                |
| C9  | Switched on                   | **Off for everyone, until someone outside has reviewed the design.** The same condition as linking | On for operators who set up a relay, marked as not reviewed                   |
| C10 | Automatic lock during a call  | A call counts as use. The time starts when it ends                                                 | The lock ends the call                                                        |

## Conditions

Stop and ask again if one of these is true:

- The [experiments of stage 0](CALLING_IMPLEMENTATION_PLAN.md#stage-0-experiments) show that a browser we support accepts a wrong fingerprint, or cannot connect through the relay only.
- The identity check on the data channel turns out to be possible to get around.
- Someone wants a media server before SFrame is reviewed.

## What we read and tried

**Read on 25 December 2026:** RFC [8826](https://www.rfc-editor.org/rfc/rfc8826), [8827](https://www.rfc-editor.org/rfc/rfc8827), [8828](https://www.rfc-editor.org/rfc/rfc8828), [8844](https://www.rfc-editor.org/rfc/rfc8844), [6562](https://www.rfc-editor.org/rfc/rfc6562), [9335](https://www.rfc-editor.org/rfc/rfc9335), [8656](https://www.rfc-editor.org/rfc/rfc8656) and [9605](https://www.rfc-editor.org/rfc/rfc9605), W3C [WebRTC](https://www.w3.org/TR/webrtc/) and [Encoded Transform](https://www.w3.org/TR/webrtc-encoded-transform/), MDN's [compatibility data](https://github.com/mdn/browser-compat-data), and pages by Wire, Signal, Discord, Trail of Bits, LiveKit, mediasoup and coturn. Some long documents were partly read as summaries, among them sections 6 to 9 of RFC 9605. The claims from them that this decision needs were looked up a second time. **Read them in full before building.**

**Not read:** the documents of WhatsApp and the section on calls of Matrix could not be opened. How RingRTC agrees on keys for two people was not found in what we read, except that its offer carries a public key.

**Tried in Chrome 159 on Windows,** with two connections in one page, without a server:

| Question                                                | Result                                                                         |
| ------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Does a wrong fingerprint stop the call?                 | **Yes.** Both sides end as "failed"                                            |
| Which encryption is used?                               | DTLS 1.3 with AES-128-GCM, and SRTP with AES-128 and HMAC-SHA1-80              |
| Does the size of sound packets follow the sound?        | **Yes.** 42 sizes from 3 to 113 bytes. With a constant bit rate: always 80     |
| Is the loudness sent beside the encrypted part?         | **Yes,** as `ssrc-audio-level`. It can be switched off. Cryptex is not offered |
| Does the page learn the computer's own addresses?       | **Yes, all of them,** once the microphone is allowed                           |
| "Relay only" without a relay                            | No address leaves the browser, and no connection is made                       |
| Can the page's policy forbid WebRTC (`webrtc 'block'`)? | **No.** It is in the standard's draft, but Chrome ignores it                   |

Firefox, Safari, a real relay and real networks were not tried then. What was tried since is in the [implementation report](CALLING_IMPLEMENTATION_REPORT.md).
