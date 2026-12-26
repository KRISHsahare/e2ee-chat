# Calls between two people: implementation report

- **Status on 26 December 2026: built, tested on one computer, and switched off.** Task: CALL-01, part 8B.
- **The gates are not passed.** Calls were never tried on real phones, with a real microphone or camera, between two networks, or in Safari. Nobody outside the project has reviewed them. **So group calls must not start.**
- Belongs to it: [decision](CALLING_PROTOCOL_DECISION.md), [architecture](CALLING_ARCHITECTURE.md), [threat model](CALLING_THREAT_MODEL.md), [plan](CALLING_IMPLEMENTATION_PLAN.md), [how to switch it on](DEPLOYMENT.md#calls).

## What works

| Module       | Built                                                                                                                                                                                           |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Signaling | Invite, ringing, accept, decline, cancel, busy, 45 seconds without an answer, hang up, reconnect. All inside encrypted messages. Two people who call each other at the same moment get one call |
| 2. Voice     | Permission, choice of microphone and speaker where the browser allows it, mute, duration, a warning when the connection is weak, repair of a lost connection                                    |
| 3. Video     | Permission, camera on and off during any call, the other camera, own and other picture, full screen, picture in picture                                                                         |
| 4. Security  | See below                                                                                                                                                                                       |
| 5. Screens   | Incoming, outgoing, voice, video, small bar, controls, weak or lost connection, errors with permission or devices, one line in the chat for each call. Both themes, keyboard and phone width    |

**The call history is the lines in each chat.** There is no page that lists all calls. That would be one more place that shows who talks to whom.

## Security

| Asked for                    | How                                                                                                                                                                                                        |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authenticated key agreement  | A new certificate for each call. Its fingerprint travels in a message of the chat, which only the known keys can write. The browser refuses any other                                                      |
| Media encryption             | DTLS-SRTP from one browser to the other, made by the browser. The relay has no key                                                                                                                         |
| No unauthorized participants | Both sides name the call, themselves and the other over the new connection. **Sound and picture are only sent, heard and shown when it fits.** Otherwise the call ends with a warning and a security event |
| No silent fallback           | There is no other way to connect. If the check, the relay or the certificate fails, there is no call                                                                                                       |
| Safe keys                    | The browser gives scripts no access to them. They are only in memory. `src/calls` cannot import the key store or the cryptography, which ESLint enforces                                                   |
| Safe ending                  | One function ends every call. It stops the devices first                                                                                                                                                   |
| Rekeying                     | **New keys for each call, not during one.** Another certificate during a call ends it. WebRTC offers no way to change keys without a new connection                                                        |

**There is no second encryption of each frame.** That was approved as path A: between two people nobody stands in the middle who has the first key. A group call through a media server would need one.

### Tried as attacks

| Attack                                                         | Result                                                                                            |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| A contact connects two others who both believe to talk to them | The encryption accepts it. **Our check stops it.** Without the check, the test fails as it should |
| Another certificate in the answer                              | The browser refuses the connection                                                                |
| Another certificate during the call                            | Refused, and the call ends                                                                        |
| An answer that belongs to another call                         | Refused                                                                                           |
| Guessing speech from the size of packets                       | All sound has one size. Without our setting there were 60 sizes in 3 seconds                      |
| Reading the relay's traffic                                    | No usernames and none of the words of the check. The names of the logins say nothing              |
| Damaged descriptions, hundreds of them                         | Refused, or cleaned to something valid                                                            |

### Privacy

- **The app never records,** and cannot stop the other person from doing it.
- The server stores nothing about a call. It counts the logins for the relay, without names. While the messages wait, it sees who writes to whom, so it can guess a call.
- **The relay sees** both addresses, when, how long and how much. From the amount it can tell voice from video. There is no STUN server.
- The contact never sees your address, because every call goes through the relay.
- The line about a call stays on the device, follows the timer of the chat, and is not in backups.

### Findings that were sent to us

On 26 December 2026 we got a written reading of the source, with eight findings. **It is not the review that the gate needs.** It says so itself: questions 1 and 2 are not answered with "holds" but left for "a qualified WebRTC/protocol reviewer", nothing was run, and it does not name an author or a commit. Every finding was checked against the code:

| Finding                                                    | Result                                                                                                                                                                                                                                                                                                           |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Updates that arrive together can overlap                   | **Right, and fixed.** The older one could win, and Chrome answered the second offer with another offer. The repair of a connection could fail, but nobody could listen                                                                                                                                           |
| The relay's limit is not for an account                    | **Right, and fixed.** Every login had a new random name, and coturn counts by that. Now the logins of an account share one for up to 6 hours. The relay can connect them for that long. Later also tried with coturn                                                                                             |
| The keys of the contact are read again after decryption    | **No way to use it at this place:** reading a message and accepting new keys wait for each other. That was easy to break by accident, so the call is now also dropped if the keys are not those that protected the message                                                                                       |
| An address that calls itself a relay may be something else | **True, but the browser never connects to it directly.** Only our relay sends there, so nobody learns an address, which a new test shows. The rule belongs at the relay, and it may now send only to itself in all our settings. We also wrote that the app cannot check it. **That was wrong,** and it does now |
| The check needs a version, roles and a random number       | **Open.** A change to the check is a change to the protocol, so it waits for the reviewer of question 1                                                                                                                                                                                                          |
| Call numbers that are used again                           | No change. An old message cannot be played again, and a contact who uses a number twice only makes it ring again, 6 times a minute at most. The check also names both people                                                                                                                                     |
| The microphone is on before the other side accepts         | On purpose, and only after a press on the call button. So nobody is called in vain when the microphone does not work. Nothing is sent before the check                                                                                                                                                           |
| The constant size of sound was only read, not measured     | It is measured at the relay, in Chrome and Firefox: "all sound packets have one size"                                                                                                                                                                                                                            |

**A second round with nine findings on the same day** went deeper, tried coturn and found more faults, among them a microphone that could stay on after the end. Its results are in the [findings register](CALLING_FINDINGS_REGISTER.md) and replace this table where they differ.

## Tests

| Kind                                        | Result                                                                                                                                                      |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit and server                             | 1,108 passed, 31 skipped as before: some only make sense without a passphrase, and one needs Linux                                                          |
| Browser, all                                | 173 passed in Chrome 159, 20 of them for calls                                                                                                              |
| Browser, calls in Edge 159                  | 13 passed, before the seven newest tests                                                                                                                    |
| Browser, calls in Firefox 162               | 16 passed, 4 left out: refusing the microphone and making the pretend sounds cannot be tried there. One of the 16 stops before the second change of network |
| Browser, calls through coturn               | Sound and video passed in Chrome over UDP, TCP and TLS, and in Firefox over UDP and TCP                                                                     |
| Types, ESLint, Prettier, search for secrets | Clean                                                                                                                                                       |

| Asked for                        | Tried      | How                                                                                                                                                            |
| -------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two users                        | Yes        | Two windows with real sound and pictures. The test measures the loudness at the other end                                                                      |
| Invalid invitation               | Yes        | Damaged, too old, from strangers, blocked or removed contacts, too many                                                                                        |
| Rejected invitation              | Yes        | Browser                                                                                                                                                        |
| Busy recipient                   | Yes        | Three users. The caller sees the same as for "declined"                                                                                                        |
| Permission denied                | Yes        | Browser                                                                                                                                                        |
| Camera or microphone unavailable | Yes        | The browser was made to say that there is none                                                                                                                 |
| Network disconnected             | Yes        | The relay stops passing anything on. The call comes back                                                                                                       |
| Network switched                 | **Partly** | The relay forgets both sides, so new ways are needed. Not a real change from Wi-Fi to mobile data                                                              |
| Browser refresh                  | Yes        | During a call, and while it rings                                                                                                                              |
| Call termination                 | Yes        | After every ending, no microphone or camera is live                                                                                                            |
| Authentication failure           | Yes        | See the attacks                                                                                                                                                |
| Supported browsers               | **Partly** | Chrome 159, Edge 159 and Firefox 162 on Windows. **Not Safari:** the WebKit for tests on Windows cannot make calls. It shows no buttons for them, as it should |
| Real hardware                    | **No**     | A pretend microphone and camera                                                                                                                                |

### Faults found by the tests

1. **A lost connection was never repaired.** The browser still reported "complete" from the first search, so the app stopped before there was a new address. Fixed.
2. **A call that came while the page was starting was lost,** also as a missed call. It is kept now until the page listens.
3. A damaged line in a description passed the check and was removed only afterwards. Fixed.
4. The header hid a part of the video, and the small bar covered "Back" on phones. Found by looking at pictures, and fixed.

### coturn

Tried on 26 December 2026 with version 4.19.2 in Docker, with [these settings](DEPLOYMENT.md#calls).

- It accepts the logins of our server, and refuses a wrong secret, an ended login and no login.
- It refuses 25 internal and special addresses of IPv4 and IPv6, also hidden ones such as `64:ff9b::10.0.0.5`. Three public ones are allowed, as a control.
- **The first settings had a fault:** `denied-peer-ip=::` refuses everything. All internal addresses were refused, but so was every call. Only the control showed it.
- **For a test server** there are ready files, `compose.relay.yaml` and a [guide](TEST_SERVER_GUIDE.md). That relay may send only to its own address: 15 other addresses were refused, and it gives out no IPv6. A video call went through the built image, Caddy and this relay, and one test with sound over TLS. The ports of the relay were not open from outside, and are not needed.
- For TLS, Chrome was told to accept our test certificate. Without that it refused the relay, which is right.

### Faults found in Firefox

They were in our code, and are fixed. Chrome was only faster than the faults.

1. **A call was not repaired after a change of network.** A late "complete" from the earlier search ended the new one before it had an address, and a new attempt after 3 seconds made the answer to the last one worthless. Now "complete" has to last, and there are 7 seconds between attempts.
2. **A lost connection looked like "Call ended".** Firefox closes the inner channel as well, which the app took for a goodbye.
3. If one side gave up a moment earlier, the other one only read "The call has ended". Both name the lost connection now.

### Found by a second check of the list

On 26 December 2026, every point of part 8B was compared with the code again.

1. **Three things were built, but no test had used them, and this report did not say so:** the other camera, picture in picture, and the choice of microphone and speaker. There is a test now. It looks at the colour that arrives at the other side, and it fails when the new camera is not sent.
2. **"Use the other camera" could do nothing on a laptop.** If the built-in camera calls itself "front" and a plugged-in one says nothing, the app asked for a camera at the back, which does not exist. It takes the next one now. Found by reading, and tried only with pretend cameras.

Chrome can pretend to have several cameras, but only the first ever sends a picture through a connection, also without AEGIS (24 of 24 changes to the second one). So the test makes its own two. In Edge and Firefox, only this test ran again after the fix of number 2. The others had passed just before.

### The pretend camera of the test browser

On a busy computer, about 1 in 100 video calls in Chrome had no picture, or never started. **The cause is the pretend camera of Chrome, not the call:**

- It can stop for good when a window is closed while it is on. A page that only opens the camera, without AEGIS, got none in 22 of 338 attempts. When the camera was turned off first, all 980 worked. The tests turn it off now.
- Chrome sometimes ends it by itself, seconds after it was opened. The app then did what it should: it said that there is no camera, told the other side, and went on with sound.

So the video tests can still fail now and then under load. That real cameras do not do this was not tried.

## Differences from the design

| Design                                   | Built                                           | Why                                                              |
| ---------------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------- |
| A setting for direct connections         | **None, always the relay**                      | It would show addresses, and nobody needs it while calls are off |
| Time of the server in each message       | Both apps learn its clock from its HTTP answers | Messages carry no such time                                      |
| Later addresses in messages of their own | Sent with the description                       | Fewer messages, so less for the server to see                    |
| Both sides can offer new ways            | Only the caller does, and the other asks        | Two offers can never cross                                       |
| A new version of the browser's database  | None                                            | A new kind of line in the chat is enough                         |
| A simulation of two attacks in the Lab   | **Not built**                                   | Not in part 8B                                                   |

## Known limits

- **Firefox:** if the network changes a second time while the first change is still repaired, the call ends as lost. Firefox closes such a connection for good. A new one would need a new certificate during the call, which the design forbids.
- **The page has to be open and unlocked to ring.** There are no push messages.
- **iPhone:** the microphone probably stops when the screen locks. The app shows it, but this was never tried.
- On phones, the head of a chat has only the voice button. The camera can be turned on during the call.
- The app does not start with calls and several devices both on, because a call reaches one device only.
- Ringing has no sound if nobody has clicked on the page yet. Browsers demand that.
- Video packets follow the movement in the picture. We do nothing against that.
- A server that delivers changed scripts could listen in. No encryption in a web page prevents that.

## Gates before anyone uses it, or group calls start

| Gate                                                                        | State                                                                                              |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Review by someone outside, first of the check of who is there (C9)          | **Open**. The [package](CALLING_REVIEW_PACKAGE.md) for it is ready                                 |
| Real iPhone and Android: locked screen, other app, headset, another network | **Open**                                                                                           |
| Firefox                                                                     | Passed on Windows with pretend devices                                                             |
| Safari                                                                      | **Open.** Needs a Mac or an iPhone                                                                 |
| coturn with TLS, and that it refuses internal addresses                     | Passed on one computer, see below. **Open:** its firewall on a real server, and a real certificate |
| A call between two homes                                                    | **Open.** Needs a public server, see the [guide](TEST_SERVER_GUIDE.md)                             |
| Screen reader                                                               | **Open.** The automatic checks for accessibility pass                                              |
| Old pages reload before it is switched on (SAFE-02)                         | Built, not used yet                                                                                |
