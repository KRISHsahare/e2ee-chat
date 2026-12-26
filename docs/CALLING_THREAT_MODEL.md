# Calls: threat model

- **Status: calls between two people are built and switched off** ([implementation report](CALLING_IMPLEMENTATION_REPORT.md)). Written for the [design](CALLING_ARCHITECTURE.md) on 25 December 2026. Nobody outside the project has reviewed it.
- It adds to the [threat model](THREAT_MODEL.md) of today's app, which stays valid.

## What we protect

**Sound, picture, and that they come from the person in the chat.** AEGIS servers must never have them in a readable form.

**We do not protect** that two people have a call, when, and for how long. The server and the relay can see that.

## What gets worse

Calls add risks that the app does not have today. The owner should know them before approving.

1. **A server that delivers changed scripts could listen in.** It is already the weakest point of every web app. Today such a script could take messages, and the microphone if it was allowed for voice messages. With calls, more people allow it permanently, and the camera too. **Neither this design nor any other encryption prevents that.**
2. **A new server on the open internet.** The relay has to be reachable by everyone, and is written in C. coturn had 19 security advisories in 2026.
3. **More code in the browser that strangers' data can reach:** decoders and network code. Only accepted contacts can get there, and only after "Accept".
4. **The server learns more:** that and how long people talk, not only that they write.
5. **With direct connections, contacts would see each other's address.** That is why they were not built.

## Who sees what

| Who                                | Sees                                                                                                                                                                                                 | Does not see                                     |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| **AEGIS server**                   | Who sends messages to whom. A typical pattern of sizes and timing, so it can guess a call and its start. Who asked for access to the relay, and when                                                 | Call messages, fingerprints, media               |
| **STUN server**                    | The public address of whoever asks, and when. Not whom they call. **We use no foreign one:** the relay does this job                                                                                 | Media, partner, username                         |
| **TURN operator**                  | Addresses of both people, that these two are connected, when, how long, and how much. From the amount: voice or video. Outside the encrypted part of each packet: stream number, counter, time stamp | Usernames, media, loudness (removed), keys       |
| **TURN and AEGIS server together** | Everything above, so **which usernames had a call, when and for how long.** With our default, the same operator runs both                                                                            | Media                                            |
| **Someone in the network**         | That someone uses this relay, how much and when. Someone who watches both ends can match them                                                                                                        | Media. With TLS to the relay, not even its login |
| **The contact**                    | That you answered, and from then on what you say and show                                                                                                                                            | Your address otherwise                           |
| **SFU (not planned now)**          | Who takes part, who sends when, sizes of frames                                                                                                                                                      | Media, if SFrame is right                        |

## Threats

"Rest" is what stays possible.

### In the middle

| ID  | Threat                                                                       | Protection                                                                                                                                              | Rest                                                                                                           |
| --- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| V1  | The server swaps the fingerprints                                            | They are inside encrypted, authenticated messages. The browser refuses any other certificate                                                            | **Contacts who never compared their numbers,** if the server lied from the start. The call says "not compared" |
| V2  | The relay listens or changes packets                                         | It has no key. Changed packets are thrown away                                                                                                          | It can cut the call off                                                                                        |
| V3  | A contact connects two others, who both believe they talk to them (RFC 8844) | The identity check on the data channel, before anything is sent. Tried in Chrome: encryption alone lets this attack through, and the check stops it     | **Our own step. Needs a review**                                                                               |
| V4  | The server repeats an old invitation or answer                               | Message keys work once. Answers count only for a call that is open now, and only with the keys that it began with                                       | It can deliver a cancellation late or first, so that it rings for nothing for up to 45 seconds                 |
| V5  | The server delays an invitation, so it rings too late                        | After 45 seconds it is a missed call                                                                                                                    | A server that lies about the time can make it ring for nothing                                                 |
| V6  | Someone records the encrypted call and steals all AEGIS keys later           | Keys for each call come from a new DTLS connection, and are never stored                                                                                | A future quantum computer. The messages have the same limit                                                    |
| V7  | Someone has stolen the session keys **before** the call                      | None during that call. The Double Ratchet replaces keys with every answer                                                                               | They can stand in the middle, if they also control the server or the network                                   |
| V8  | People compare the safety number on an AEGIS call                            | The app does not offer it there. It does not explain why yet: whoever stands in the middle of the call could read out other numbers with a copied voice | People can still do it. It is better than nothing, and weaker than meeting                                     |

### Privacy

| ID  | Threat                                                 | Protection                                                                                                                                                              | Rest                                                             |
| --- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| V9  | Calling someone to learn their address                 | WebRTC starts only after "Accept". Relay only. Addresses that are not from a relay are not sent, and those of the contact are only used if they belong to our own relay | The relay knows it                                               |
| V10 | Guessing words or the speaker from the size of packets | Constant bit rate, no pauses, no loudness, whatever the other app asks for. Measured: one size and 50 packets a second for silence, quiet, loud and muted               | **Video:** the size follows movement. We do nothing against that |
| V11 | Finding out if someone is there                        | Only accepted contacts get `ringing`. "Declined" and "busy" look the same                                                                                               | A contact sees that a device is on. Receipts already tell that   |
| V12 | Call history on a stolen or shared device              | Encrypted with the passphrase, no addresses, follows the timer of the chat                                                                                              | Without a passphrase it can be read                              |
| V13 | The relay's logs                                       | Names that say nothing, only errors, nothing on disk. The logins of one account share a name for up to 6 hours                                                          | The operator can change this. Users cannot check it              |
| V14 | The other person records                               | None. The app must never suggest that it can                                                                                                                            | Always possible                                                  |

### Microphone and camera

| ID  | Threat                                                                        | Protection                                                                                                                | Rest                                                       |
| --- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| V15 | A contact turns on our microphone or camera                                   | No message can do it. Only a press in our own page                                                                        | A fault in our code. Has its own tests                     |
| V16 | The microphone stays on after the call                                        | One function ends every call and stops the devices first. The call has a device from the moment that the browser gives it | The browser's sign shows it                                |
| V17 | Someone listens before we accept, or after we hang up                         | No track exists before "Accept". `end` is sent after everything has stopped                                               | None known                                                 |
| V18 | A call goes on at an unattended computer, because it stops the automatic lock | The time starts when the call ends. Locking by hand ends the call                                                         | **While the call lasts, the chats are open.** Decision C10 |
| V19 | An injected script opens a WebRTC connection and sends data out               | Scripts from elsewhere cannot run in the page                                                                             | See [below](#something-we-found-in-todays-app)             |

### Misuse

| ID  | Threat                                          | Protection                                                                                                                           | Rest                                                                                                                                                     |
| --- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V20 | Someone keeps calling                           | Only accepted contacts, 6 invitations a minute, blocking works at once                                                               | A contact can annoy until they are blocked                                                                                                               |
| V21 | A harmful description attacks the browser       | Checked before the browser sees it: size, kinds of lines, codecs. The browser only gets it after "Accept"                            | Faults in the browser. Keep it updated                                                                                                                   |
| V22 | The relay is used for something else            | A login that ends by itself, limits for speed and for the number of places of an account. It sends only to its own address           | Anyone with an account can use some of it. Sign-up is open, so a few accounts can fill it. A place that is in use goes on after its login ended          |
| V23 | The relay is used to reach our internal network | All addresses except its own are refused by the relay, and private ones **also** by a firewall. Its own network without the database | A new fault in coturn, held back by the firewall. **Not on the [test server](TEST_SERVER_GUIDE.md):** there, only the relay's own rule protects the rest |
| V24 | The secret of the relay is stolen               | It only allows using the relay, not listening                                                                                        | Costs, until it is changed                                                                                                                               |
| V25 | Someone overloads the relay                     | Limits, and calls are separate from the chat                                                                                         | Calls stop working. Messages go on                                                                                                                       |

### Groups (stage 3)

Group calls have [their own threat model](GROUP_CALLING_THREAT_MODEL.md) since 26 December 2026. This is the first short version.

| ID  | Threat                                           | Protection                                                                    | Rest                                                                                  |
| --- | ------------------------------------------------ | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| V26 | Someone who was removed stays in the call        | Everyone ends their own connection to them when they learn of it              | The server can delay that news, as in [group chats](THREAT_MODEL.md#known-weaknesses) |
| V27 | Someone secretly takes part                      | Everyone has a connection of their own to each participant, and sees them all | **A participant can pass the sound on to anyone.** Nothing prevents that              |
| V28 | Different people see different participants      | Each app shows who is connected to **it**, and marks who is missing           | People may not notice that someone else hears less                                    |
| V29 | The SFU reads or changes media (not planned now) | SFrame                                                                        | Participants can imitate each other. Needs a review before it is built                |

## Something we found in today's app

**The page's security policy does not stop WebRTC.** `connect-src 'self'` keeps scripts from sending data to other servers with `fetch` or WebSockets, but not with a WebRTC connection. The standard's draft has a rule for it, `webrtc 'block'`. We tried it: Chrome 159 ignores it.

- **How serious:** low. Someone needs their own script in the page first, and the policy prevents that. Such a script could also send data out by opening another page.
- **Not new with calls,** and calls do not make it worse. No code was changed for it.
- **Possible step without calls:** add `webrtc 'block'` for browsers that follow it later. It costs one line, and helps nobody today.

## What we must not say

- "Calls cannot be intercepted." They can, if numbers were not compared, if a device is infected, or if the server delivers changed scripts.
- "Nobody knows that you called." The server and the relay do.
- "Encrypted by WebRTC, so end-to-end encrypted." That alone proves nothing.
- "Reviewed", "audited" or "as secure as Signal".
- That recording is prevented.

## What a reviewer should look at

The [review package](CALLING_REVIEW_PACKAGE.md) has these as questions, with the places in the code and attacks to run.

1. The identity check on the data channel: does it stop V3, also when both sides change the call or reconnect?
2. That a fingerprint cannot change within a call.
3. The check of the descriptions, against tricks that the browser reads differently from us.
4. The times: late invitations, two calls at once, answers after the end.
5. The configuration of the relay.
