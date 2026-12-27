# Calls: architecture

- **Status: approved on 25 December 2026. Sections 1 to 14 are built and switched off,** section 15 (groups) is not. Where the code differs, the text was corrected, and the [implementation report](CALLING_IMPLEMENTATION_REPORT.md) lists the differences.
- The reasons are in the [decision](CALLING_PROTOCOL_DECISION.md), the attacks in the [threat model](CALLING_THREAT_MODEL.md), the order of work in the [plan](CALLING_IMPLEMENTATION_PLAN.md).

## Overview

```text
 Alice's browser                                                  Bob's browser
 ┌───────────────┐    encrypted AEGIS messages (signaling)       ┌───────────────┐
 │ ChatClient    │◄────────────► AEGIS server ◄─────────────────►│ ChatClient    │
 │ Double Ratchet│               stores and forwards ciphertext  │ Double Ratchet│
 ├───────────────┤                                               ├───────────────┤
 │ CallSession   │    DTLS-SRTP, one connection from end to end  │ CallSession   │
 │ WebRTC        │◄────────────► TURN relay ◄───────────────────►│ WebRTC        │
 └───────────────┘               passes packets on, has no key   └───────────────┘
```

| Part            | Where                          | Does                                                                                                            |
| --------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `Calls`, `Link` | `apps/web/src/calls`           | One call: states and recovery, and the connection. Gets and gives signaling as plain objects. No access to keys |
| Call messages   | `client/call-content.ts`       | A new kind of content, `call`, checked like all others                                                          |
| Sending         | `client/chat-client.ts`        | Encrypts and sends them with the existing sessions                                                              |
| Relay access    | Server, one new endpoint       | Gives a logged-in user a login for the relay that ends by itself                                                |
| TURN relay      | coturn, a container of its own | Passes encrypted packets on                                                                                     |

**The WebSocket, the queue, the sessions and `packages/crypto` stay as they are.** The server's database needs no change. The browser's database gets one new kind of line in a chat for the [history](#14-call-history), which needs no new version.

**ESLint has to enforce** that `src/calls` imports neither the key store nor `@e2ee-chat/crypto`, and that nothing else uses `RTCPeerConnection`.

## Call messages

All are encrypted contents between two people, like a receipt. The server cannot read them.

```ts
type CallContent = { type: 'call'; call: string /* 32 hex digits, random */ } & (
  | { do: 'invite'; media: 'voice' | 'video'; at: number; offer: string }
  | { do: 'ringing' }
  | { do: 'answer'; answer: string }
  | { do: 'update'; number: number; kind: 'offer' | 'answer'; description: string } // new ways
  | { do: 'restart' } // whoever was called asks the caller for an update
  | { do: 'end'; reason: 'hangup' | 'declined' | 'cancelled' | 'failed' }
);
```

- **Size.** In Chrome, a description for sound had 1,039 characters and one with video 2,186, after everything unnecessary was removed. With one or two relay addresses, that is one message of 2 KiB or 4 KiB after padding. **Most short texts have 512 bytes, so the server can guess a call from sizes and timing.** We do not claim to hide it.
- **Few messages.** With "relay only" there are one to three addresses. The app waits half a second after the first one and sends all with the description. Later ones are not sent.
- **Old apps** show "not supported" for each of these messages. So calls are switched on only after old pages are asked to reload ([how](DEPLOYMENT.md#asking-old-pages-to-reload)).

### What the receiver checks

A contact's app may be changed, so a description is untrusted input to the browser's own parser. Before it gets there:

- At most 8 KiB, and only kinds of lines from a fixed list.
- Exactly one fingerprint value, with SHA-256. Only `UDP/TLS/RTP/SAVPF` for media. No `a=crypto`.
- Only Opus, VP8 and the data channel.
- In "relay only", addresses that are not from a relay are thrown away. Those of the other side are only used if our own browser has a place at the same address, because both always use the same relay.
- For a call ID that is not active, only `invite` counts. An `answer` counts once.
- At most one invitation at a time and 6 in a minute from each contact. More are dropped.

## 1. Outgoing calls

1. The button is there only for accepted contacts who are not blocked and whose keys did not change.
2. The press asks for the microphone, and for the camera in a video call. If it is refused, nobody was called.
3. The app gets a login for the relay, makes a **new certificate** (P-256, valid for one day, never stored) and an offer.
4. It sends `invite` and shows "Calling". After `ringing` it shows "Ringing".
5. Without an answer it stops after 45 seconds and sends `end`.

## 2. Incoming calls

1. The app decrypts the invitation. Only an accepted contact whose keys are the known ones can make it ring. It sends `ringing`.
2. It shows a dialog with the name, voice or video, and whether the numbers were compared. "Decline" and "Accept" have the same size.
3. **Nothing about WebRTC starts before "Accept".** So nobody can find out an address by calling.
4. "Accept" asks for the microphone. The camera is a choice of its own: a video call can be taken without it.
5. "Decline", and being in another call, look the same to the caller: "did not take the call".

**Ringing works only while a page is open and unlocked.** Since 27 December 2026 a server can allow [pushes](PUSH_NOTIFICATION_SECURITY.md), which can wake a closed AEGIS, but do not say that it is a call. Otherwise the person finds "Missed call" later. A sound needs an earlier click or key press on the page ([Chrome's rule](https://developer.chrome.com/blog/autoplay)), so the dialog and the notification must be enough without it.

## 3. Call invitation

- The invitation goes through the normal queue, so it also arrives late. **It rings only if it is at most 45 seconds old.** Messages carry no time from the server, so both apps learn its clock from the `Date` of its HTTP answers. A wrong clock on one computer does not matter then. An older one is a missed call.
- A server can lie about the time. Then the phone rings for a call that is over. The caller's app no longer knows it and answers with `end`. No old call can come back to life, because its private keys were only in memory.
- **Both call each other at the same moment:** the call with the lower ID counts, like with [sessions](PROTOCOL.md#when-both-users-start-at-the-same-moment). The other one ends by itself, and the app with the higher ID accepts, because its user wanted to talk anyway.
- **Several devices** (switched off today): every device gets the invitation. The first answer counts, and the others get `end`. This needs message format 4.

## 4. Authenticated signaling

Every call message is encrypted and authenticated by the Double Ratchet session. The AAD holds the keys of both people. The server cannot write, change, repeat or read one. It can drop or delay them, and then there is no call.

When the connection is made, each side does three things **before its microphone is on**:

1. The browser checks the certificate against the fingerprint from the message.
2. Both send the identity check over the data channel: call ID, own username and keys, the other's username and keys. ([Why](CALLING_PROTOCOL_DECISION.md#one-gap-and-how-to-close-it))
3. Both compare. If anything differs, the call ends with a warning, and a security event is recorded.

If no check arrives within 5 seconds, the call ends too.

## 5. Audio sessions

- Opus, with echo cancellation, noise suppression and automatic gain by the browser.
- **Constant bit rate** (`cbr=1`), and no pause in sending while nobody speaks (`usedtx=0`). Otherwise the size of the packets follows the speech. [RFC 6562](https://www.rfc-editor.org/rfc/rfc6562) recommends it for sensitive calls. In the standard both are only a **wish of the receiver**, and a contact's app could ask for something else. So our app writes them into the description it received, before the browser gets it: what we send is always constant.
- **The loudness is not sent.** WebRTC puts it beside the encrypted part, where the relay can read it. The app removes that line from both descriptions.
- Mute switches the track off. The app shows if the browser or the system has muted it, for example with a button on a headset.

## 6. Video sessions

- VP8, which every browser with WebRTC has to support. At most 720p, and less if the connection is slow.
- A voice call prepares an empty place for video. Turning the camera on fills it, without new signaling. **The other side's camera never turns on by itself.** Each side turns on its own.
- The small picture of oneself is what is really sent. Turning the camera off stops the device, so its light goes off.
- Sharing the screen is not part of this design, and stays forbidden by `Permissions-Policy`.

## 7. Media encryption

| Property        | How                                                                                                                    |
| --------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Cipher          | SRTP, chosen by the browsers. Chrome 159 took AES-128 with HMAC-SHA1-80                                                |
| Key agreement   | DTLS with ephemeral keys, straight between the two browsers. DTLS 1.2 at least, 1.3 between new browsers               |
| Who is it       | The fingerprint from an encrypted message, and the identity check                                                      |
| Forward secrecy | New certificate and new keys for each call. Whoever steals all AEGIS keys **later** cannot open a recorded call        |
| Stolen earlier  | Whoever has the current session keys **before** the call and controls the way in between can stand in the middle of it |
| Private key     | The browser gives scripts no access to it. A script in the page could still take the sound itself                      |
| Data channel    | Encrypted by the same DTLS connection. Only for the identity check, "muted" and "camera off"                           |

There is no second encryption, because nobody in between has the first key.

## 8. Call termination

| Reason                     | What happens                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------- |
| Someone hangs up           | Microphone, camera and connection stop **first**. Then `end` is sent                                    |
| The `end` message is lost  | The other side sees the connection fail, and ends after the time for [recovery](#9-connection-recovery) |
| Page closed or reloaded    | The same. The call cannot be continued after a reload                                                   |
| Contact blocked or removed | Ends the call at once                                                                                   |
| The contact's keys change  | Ends the call at once, with the usual warning                                                           |
| Locked by hand, logged out | Ends the call                                                                                           |

One function ends every call and stops every track. The [plan](CALLING_IMPLEMENTATION_PLAN.md#tests) has a test that no microphone stays on, whatever the reason.

## 9. Connection recovery

| State of the connection  | What the app does                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------- |
| `disconnected`           | Shows "Connection is weak". Often repairs itself. After 4 seconds: looks for new ways |
| `failed`                 | Looks for new ways at once                                                            |
| No success in 30 seconds | Ends the call: "The connection was lost", with "Call again"                           |

The media does not need the AEGIS server. **If only the chat's WebSocket breaks, the call goes on.** Repairing it needs the WebSocket, so the app connects that first.

## 10. Camera and microphone permission

- Asked only after a press on "Call", "Accept" or "Camera on". Never when the page opens, and never both if one is enough.
- Before the browser's own question, the app says in one line what it is for.
- **Refused:** the app says how to allow it in the browser. A call can be taken without a camera, not without a microphone.
- **No device, or used by another program:** each has its own message, as with voice messages today.
- **The device disappears during the call:** the app says so, and offers the others.
- `Permissions-Policy` has to allow the camera. The server already does this for linking, and would do it only if calls are switched on.

A browser may remember the permission. That is comfortable, and [a risk](CALLING_THREAT_MODEL.md#what-gets-worse).

## 11. ICE renegotiation

- `update` carries a new description with a number that goes up. Older numbers are ignored, also when two arrive together.
- **Only the caller sends offers.** Whoever was called asks for one with `restart`. So two can never cross.
- **The fingerprint must stay the same for the whole call.** An `update` with another one ends it. So the identity check stays valid.
- An `update` never turns on a microphone or camera.

## 12. Network changes

From Wi-Fi to mobile data, all addresses change. The browser reports `disconnected`, or the page gets the `online` event. Then:

1. Connect the WebSocket again.
2. If the login for the relay ends soon, get a new one (`setConfiguration`).
3. `restartIce()` and an `update`.

The encryption stays, only the way changes. The call is silent for some seconds.

## 13. TURN fallback

**Default: relay only** (`iceTransportPolicy: 'relay'`). Contacts never learn each other's address, and calls also work where direct connections fail. A setting for direct connections was planned and **not built**: nobody needs it before calls are switched on, and it would show addresses.

Without a relay in the server's settings there are no calls.

**Ways to the relay,** in this order: UDP, TCP, and TLS. On port 443, TLS also works in networks that allow only web traffic, but the relay then needs an address of its own. The [test server](TEST_SERVER_GUIDE.md) uses port 5349, so such networks can still block it.

**Login for the relay.** `POST /api/calls/relay`, for logged-in users and with a rate limit. The server makes a name and a password that are valid for some hours, in the form that coturn understands (`use-auth-secret`, an HMAC with a secret that both servers know). **The name is the end time and a number that only the server can connect with an account, never the username.** The number stays the same for up to 6 hours, because the relay counts its limits by it. Anyone who can log in can use the relay for up to that time, so it has limits for speed and number.

**Rules for the relay:**

- Its own container, no access to the database or to internal addresses. It may send only to its own address (`denied-peer-ip` for everything, `allowed-peer-ip` for itself), **and there is a firewall besides**. In 2026 coturn had several faults that got around such rules ([advisories](https://github.com/coturn/coturn/security/advisories)).
- No admin page, no command line, no mobility feature. Fixed version, and updates within days. 19 advisories were published in 2026.
- Logs only errors, and keeps nothing on disk.

**The [test server](TEST_SERVER_GUIDE.md) differs on purpose:** chat and relay share one machine, there is no second firewall between them, and the log of the relay is on its disk. That is acceptable for some days with invented accounts, not for a real service.

**Cost, our estimate:** a voice call through the relay moves about 100 MB in an hour, a video call with 1 Mbit/s about 1.8 GB. Both people use the relay, so it carries everything twice in and twice out.

## 14. Call history

One line in the chat: "Voice call, 12 minutes" or "Missed video call".

- **Stored:** direction, voice or video, result, start and length. On the device only, encrypted with the passphrase like the messages.
- **Not stored:** addresses, quality, devices, relay, or how often someone tried.
- It is deleted with the chat and follows the timer for disappearing messages. It is not in backups.
- **The server stores no call.** Call messages leave the queue when they arrive, and after 30 days at the latest, like all others. The metrics count only how many logins for the relay were given out.
- **No recording.** AEGIS has no such function. It cannot stop the other person from recording, and must not claim it.

## 15. Group call architecture

**The newer and longer text is the [decision for group calls](GROUP_CALLING_DECISION.md)** of 26 December 2026, with its [threat model](GROUP_CALLING_THREAT_MODEL.md). Nothing of it is built.

**Stage 3: a mesh of at most 4 people.** Everyone has a connection to everyone. Each is a call between two people as described above, with its own certificate and its own identity check, and `call` messages carry the group and its newest change, like all group messages.

- **Who may take part:** members who have joined, with the keys from the signed list of the group. Everyone decides this for themselves. Someone who is removed is disconnected by each member as soon as that member knows.
- **A pair that cannot connect** or has blocked each other: both see that the other is missing for them. Nobody is shown as present because someone else says so.
- **Two people start at once:** the lower call ID counts.
- **Cost:** with 4 people and 500 kbit/s each, everyone sends 1.5 Mbit/s, and there are 6 connections through the relay.

**More than 4 people: an SFU, and only after a decision of its own.** What it would add:

| Part        | Design                                                                                                                                                           |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SFU         | [mediasoup](https://github.com/versatica/mediasoup) (ISC license) fits: it runs from Node.js and leaves signaling to us. LiveKit brings its own rooms and logins |
| Encryption  | SFrame with AES-128-GCM, over every frame, in a worker                                                                                                           |
| Keys        | Each participant's own random key, sent to every other one over the existing sessions. A new one whenever someone joins or leaves, and the old one is deleted    |
| Who decides | The signed list of the group. The SFU's own list of participants counts for nothing                                                                              |
| SFU sees    | Who takes part, addresses, who sends when and how much, frame sizes, and the key number and counter of each frame. Not the media                                 |

## Browsers

| Needed for           | Feature                   | Chrome | Firefox | Safari |
| -------------------- | ------------------------- | ------ | ------- | ------ |
| Stage 1              | `generateCertificate`     | 48     | 22      | 12.1   |
| Stage 1              | `connectionState`         | 72     | 113     | 11     |
| Stage 1              | `restartIce`              | 77     | 70      | 14.1   |
| Stage 2, convenience | Keep the screen on        | 84     | 126     | 16.4   |
| SFU only             | `RTCRtpScriptTransform`   | 141    | 117     | 15.4   |
| SFU only             | Ready-made SFrame classes | none   | none    | none   |

From [MDN's data](https://github.com/mdn/browser-compat-data) of December 2026. The app detects features and hides the buttons if something is missing.

### Phones

- **iPhone:** people report that the microphone stops when the screen locks or the page is in the background, also in apps on the home screen ([WebKit bug 226620](https://bugs.webkit.org/show_bug.cgi?id=226620)). **A call there works only while AEGIS is on the screen.** The app has to say so, keep the screen on, and show when the microphone was stopped.
- **On the home screen,** keeping the screen on works only from iOS 18.4.
- **Loudspeaker or earpiece** cannot be chosen by the page in Safari and Chrome.
- **Nobody can be called while the page is closed.** Push messages would help (iOS 16.4, home screen only), but tell Apple, Google or Mozilla when someone is called. That is PUSH-01, another decision. **Status, 27 December 2026:** built and switched off, see [PUSH_NOTIFICATION_SECURITY.md](PUSH_NOTIFICATION_SECURITY.md). Whoever opens AEGIS within 45 seconds can still answer.
- Android in the background was not researched to the end. It has to be tried on a real phone.

**So this will not replace a phone app.** It is good for a call on a computer, or on a phone with the page open.
