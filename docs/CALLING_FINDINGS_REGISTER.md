# Calls: findings register

- **26 December 2026.** Nine findings from an AI-assisted reading of the source, each checked against the code and, where possible, by an experiment.
- **This is not an independent review.** The findings came from an AI-assisted reading, and an AI with access to the project checked and fixed them. Gate C9 stays closed, and **calls stay switched off**.
- Belongs to it: [remediation plan](CALLING_REMEDIATION_PLAN.md), [regression tests](CALLING_REGRESSION_TEST_PLAN.md), [threat model](CALLING_THREAT_MODEL.md), [review package](CALLING_REVIEW_PACKAGE.md).

"Fixed before" means commit `9554ef3`, after an earlier reading on the same day. Everything else was found or fixed in this round.

| #   | Finding                    | Result                                                                  | How serious | State                                                   |
| --- | -------------------------- | ----------------------------------------------------------------------- | ----------- | ------------------------------------------------------- |
| 1   | Remote ICE candidates      | **Confirmed.** Any address was passed to the relay                      | Low         | Fixed in the app, and the relay refuses it too          |
| 2   | Identity of the sender     | **Confirmed for messages after the invitation**                         | Low         | Fixed                                                   |
| 3   | Certificate and DTLS       | No fault found. One connection, one certificate, also after a repair    | –           | Measured. **The reviewer has to judge it**              |
| 4   | Order of updates           | Confirmed                                                               | Low         | Fixed before. More tests                                |
| 5   | Invitations again and late | Behaves safely. A list of old numbers would add nothing                 | Note        | No change. More tests                                   |
| 6   | Microphone and camera      | **Confirmed.** A device could stay on after the end                     | **High**    | Fixed. Words on the screen added                        |
| 7   | Misuse of the relay        | Confirmed                                                               | Low         | Fixed before, now shown with coturn. **Decisions open** |
| 8   | Network rules of the relay | **Confirmed:** no rule for IPv6, and a promised speed limit was missing | Low         | Fixed in the settings. **A real server was not tried**  |
| 9   | Constant size of sound     | Holds in every case we could measure                                    | –           | Measured in Chrome. **Real microphones were not tried** |

"How serious" uses the scale of the [review package](CALLING_REVIEW_PACKAGE.md#the-findings). It is our own estimate.

## 1. Remote ICE candidates

**The finding is right.** `cleanDescription` accepts any address that calls itself `typ relay`. In Chrome, a changed contact made the app ask the relay to send to `8.8.8.8`, `192.168.1.1`, `169.254.169.254` and `127.0.0.2`.

**What it does not allow.** The browser itself never connects to these addresses, because `iceTransportPolicy: 'relay'` leaves it only the way through our relay. So the contact learns no address of the user. Whether something is reached is decided by the relay, and its rules refuse it. The policy says nothing about the addresses of the other side, so the two must not be confused.

**Correction.** The earlier reading concluded that "the app cannot check it, as it only knows a name". That was wrong. Both sides always use the same relay, and the browser learns its address when it gets its own place there. The app now takes only ways to an address at which it has a place itself. Loopback, private, link-local, reserved, IPv4 inside IPv6, other public addresses, malformed ones and ports below 1024 or above 65535 all fall away, without a list that could be incomplete.

**Limit:** with several relays, both sides need a place at one in common. Today there is one.

## 2. Identity of the sender

Two places use the keys of the contact:

1. **Between decryption and the call.** The client read the keys a second time. Fixed before: the keys that protected the message are handed on, and the call is dropped if the stored ones differ. Reading a message and accepting new keys also wait for each other.
2. **Between the invitation and later messages.** This was still open. `Calls` compared the name of the sender and the number of the call, but not the keys. If the user accepted new keys during a call, an answer signed with the **new** keys could be used in a call bound to the **old** ones, until the app noticed the change a moment later. The check on the data channel would not have helped, because it contains only public values.

Now every message of a call has to be signed with the keys that the call began with, or the call ends as "unavailable". To use the gap, the server or a contact would have needed new keys that the user had just accepted, and a moment of a few milliseconds.

## 3. Certificate and DTLS

| Question                       | What we found                                                                                                                                        |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| BUNDLE                         | `max-bundle` on our side. A description without all three parts in one group is refused                                                              |
| Same DTLS connection           | **Measured.** The data channel, and sending and receiving of sound and picture, all use the same transport object                                    |
| Fingerprint                    | One value for all parts, SHA-256 only, and it stays for the whole call. In Chrome, the certificate that was really used has the promised fingerprint |
| New negotiation or ICE restart | **Measured.** The same transport and the same certificate afterwards. Another certificate ends the call                                              |
| Data channel after a repair    | It is the same channel. The check is not repeated, because whoever is at the other end still needs the private key of the same certificate           |

**Why this construction.** Each side sends its fingerprint in an encrypted message that only the contact's keys can write. DTLS proves that the other end has the private key of that certificate. That leaves the attack of [RFC 8844](https://www.rfc-editor.org/rfc/rfc8844), where a contact passes on someone else's fingerprint. The check on the data channel stops it, since an honest app names the person **it** believes to talk to. The check has no secret and proves nothing alone. It counts because it arrives over the connection that the fingerprint protects.

Browsers offer no access to the exporter of DTLS and none of the TLS extensions of RFC 8844, so binding it any closer would mean to invent something. We did not. Still open for the reviewer, as before: whether a version, the roles and a random number in the check would close anything. That would change the protocol.

## 4. Order of updates

- **On the called side,** two offers could be handled at the same time, and Chrome answered the second one with another offer. Fixed before: they wait for each other, and an older one is dropped when a newer one arrived.
- **On the calling side** nothing can cross. Only the caller makes offers, at least 7 seconds apart, and an answer counts only for the newest number, once.
- A refused or interrupted `setRemoteDescription` leaves the call as it is, and the next attempt repairs it. After the end, nothing more is sent.

A queue for the whole call is not needed: the one place that could cross has one.

## 5. Invitations again and late

| Case                                    | What happens                                                             |
| --------------------------------------- | ------------------------------------------------------------------------ |
| The server repeats a message            | It is never read twice. Its key is gone                                  |
| The same invitation while it rings      | Ignored                                                                  |
| The same number after the end           | Rings again, and counts for the limit of 6 a minute, like any new number |
| The number of a call with someone else  | Ignored. That call goes on                                               |
| Two people call each other              | One call. The lower number counts                                        |
| An answer after cancelling, or too late | Not used. The other side is told that the call is over                   |
| `end` several times                     | Counts once, one line in the chat, no reply                              |
| Older than 45 seconds                   | A missed call                                                            |

**No list of old numbers.** The contact chooses the number. Whoever wants to ring again just takes a new one, so a list would stop only honest apps. The limit is per contact and works for both.

**Rest:** a server can hold back a cancellation, or deliver it before the invitation. Then it rings up to 45 seconds for nothing. It could do the same by not delivering the cancellation.

## 6. Microphone and camera

**A device could stay on after the call.** The app checked "is the call over?" when the browser handed over the device, but the call got it a moment later. If the call ended in between, nobody stopped the device, and nothing on our page showed it. A test that ends the call in every such moment found it in all five places that open one. In real use, the hang-up or a message has to fall into a tiny gap, so it is rare. It is rated high all the same, because the scale says so for a microphone that is on without the user knowing. Now the call gets the device in the same step as the check.

| Asked                                      | Result                                                                                                                                                                              |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Incoming: nothing opened before "Accept"   | Yes. No device, no connection and no login for the relay                                                                                                                            |
| Outgoing: only after a press on "Call"     | Yes                                                                                                                                                                                 |
| Refused permission cleans up               | Yes, also when only the camera is refused                                                                                                                                           |
| Tracks stop on every way out               | **Now yes**                                                                                                                                                                         |
| A late answer of the browser stops at once | **Now yes**                                                                                                                                                                         |
| Nothing sent before the check              | Yes. `Link.send` does nothing before it, and no track is attached                                                                                                                   |
| The screen shows that a device is on       | It was only an icon. While it rings, the page now says "Your microphone is on. Nobody hears you yet." In the small bar, where the own picture is missing, it says so for the camera |

**Opening the microphone only after the other side accepts** was considered and not done. For: it would be on some seconds less. Against: people would be called in vain when the microphone is blocked, the question of the browser would come while the other person already waits, and a browser may refuse a request that comes long after the press. Nothing is sent in that time, and the page now says so. **The owner can decide otherwise.**

## 7. Misuse of the relay

**Right:** coturn counts by the part of the name after the time. That part was random, so the limit for each account never applied. Fixed before with a number that the server derives from its secret, the account and the current 6 hours. The relay cannot tell who it is, but can connect the logins of one account for up to 6 hours.

**Now shown with coturn 4.19.2** (limits lowered for the experiment):

| Experiment                                  | Result                                                   |
| ------------------------------------------- | -------------------------------------------------------- |
| One account, a new login each time, limit 4 | 4 places, then `486`                                     |
| As before the fix: a random name each time  | 8 of 8 places, no limit                                  |
| Many accounts, limit for all 12             | Refused with `486`. Ended places still count for a while |
| A login ends while its place is in use      | **The place goes on** and can be extended                |
| A new place with the ended login            | `401`. With a new login it works                         |

**Long calls** therefore survive the end of the login. After a lost connection, the app gets a new login before it looks for a new way. A call of more than 6 hours was not tried.

**What stays:** sign-up is open, 20 an hour for each address. Four accounts can fill all 100 places, and an account whose login ended keeps a place for as long as it extends it.

## 8. Network rules of the relay

**The rules for the test server fit a real one, but for a reason.** Both people reach the relay from any address, and those rules are not about that. They are about where the relay may **send** to, and that is always another place on the same relay. So clients anywhere can still call. A list of forbidden addresses would have to know every special range, and would still let the relay send to any public address.

Two gaps were found:

1. **IPv6 was not covered.** coturn compares an IPv6 address with an IPv4 rule and finds no match. With an IPv6 address on the relay, `2606:4700::1111` was allowed. With only an IPv4 address, as in our settings, it gives out no IPv6 (`440`), so it was not open. One more line closes it for both. The line starts at `::1`, and `::` itself was refused (`403`) with it, without it, and with a line from `::`. We did not start at `::`, because coturn reads that as "any address", also for IPv4. Then only the rule for the relay's own address would keep calls working.
2. **The threat model promised a limit for speed. No setting had one.** Without it, 5 Mbit/s went through one place. With `max-bps=250000`, 2.5 Mbit/s arrived.

There were also 101 ports for 200 allowed places. The firewall and the monitoring are in [DEPLOYMENT.md](DEPLOYMENT.md#calls).

## 9. Constant size of sound

Both sides end up with `usedtx=0` and `cbr=1`, whatever the contact asked for. Measured at the relay, as the relay sees it, for the sound of one person:

| Sound   | Our setting                   | With `usedtx=1;cbr=0`, as a control |
| ------- | ----------------------------- | ----------------------------------- |
| Silence | 90 bytes, 50 packets a second | 2 sizes, **4** packets a second     |
| Quiet   | 90 bytes, 50 a second         | 38 sizes, 50 a second               |
| Loud    | 90 bytes, 50 a second         | 31 sizes, 50 a second               |
| Muted   | 90 bytes, 50 a second         | 2 sizes, **5** a second             |

The same with a pretend microphone of 8 kHz, 44.1 kHz and 48 kHz stereo. In Firefox only one size for its beep was measured, because it cannot make the other sounds without a sound card.

**What this protects, and what not:**

- **Protected:** the size and the number of sound packets do not follow what is said, how loud, or whether someone is muted.
- **Not protected:** that there is a call, when it starts and ends, and small shifts in timing from the network or the computer.
- **Not protected: video.** Its size follows the movement in the picture, and the relay can tell video from voice.
- The browser may change the size when the network gets worse. That follows the network, not the speech, but we did not measure it.

**Not tried:** real microphones, headsets, Bluetooth, and Safari.
