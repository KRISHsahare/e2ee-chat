# Calls: implementation plan

- **Status: stages 0 to 2 were approved on 25 December 2026. Stages 1 and 2 are built and switched off. Stage 0 is not complete:** the questions that need Safari, real phones and real networks are open ([implementation report](CALLING_IMPLEMENTATION_REPORT.md)). Stages 3 and 4 are not approved. Task: CALL-01.
- The [architecture](CALLING_ARCHITECTURE.md) says what is built, this page in which order.

## Stages

Each stage can be finished, tested and left as it is. Each needs its own go-ahead.

| Stage | What                                 | Effort | Needs                                               | New risk                          |
| ----- | ------------------------------------ | ------ | --------------------------------------------------- | --------------------------------- |
| 0     | Experiments, outside the app         | S      | Approval of path A                                  | None                              |
| 1     | Voice calls between two people       | L      | Stage 0, a relay                                    | Relay on the internet, microphone |
| 2     | Video                                | M      | Stage 1                                             | Camera                            |
| –     | **Review by someone outside**        | –      | Stages 1 and 2, a person                            | –                                 |
| 3     | Groups of up to 4, as a mesh         | L      | Stage 1. Stage 2 for video                          | More connections, who takes part  |
| 4     | Larger groups with an SFU and SFrame | XL     | **A new decision, and a reviewer before the start** | Our own code encrypts media       |

**Recommendation: approve stages 0 to 2 now, and decide about 3 and 4 later.** Calls stay switched off until the review, as with linking. The same person could review both.

**Before anything is released:** old pages are asked to reload (SAFE-02 is built, and has to be in use for a while).

## Stage 0: experiments

Small pages outside the repository, thrown away afterwards. **They need coturn, which has to be downloaded, so the owner is asked first.**

| #   | Question                                                              | Goes on only if                                                      |
| --- | --------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 0.1 | Do Chrome, Firefox and WebKit refuse a wrong fingerprint?             | All do. Chrome did                                                   |
| 0.2 | Do they connect with "relay only", over UDP, TCP and TLS?             | All do, at least over TLS                                            |
| 0.3 | Does "relay only" really send no other address, also after a restart? | None in the messages, none at the network                            |
| 0.4 | Do they follow the constant bit rate, and leave out the loudness?     | Otherwise the threat model is changed honestly                       |
| 0.5 | Does the attack V3 work without the identity check, and fail with it? | Both are shown                                                       |
| 0.6 | How large are the descriptions in each browser?                       | They fit into 8 KiB                                                  |
| 0.7 | What happens in a call when the relay's login ends?                   | It can be renewed without an interruption                            |
| 0.8 | Can the relay reach internal addresses, also written as IPv6?         | It cannot, with the relay's rule **and** without it, by the firewall |
| 0.9 | iPhone and Android: locked screen, other app, headset                 | The limits are known and written down. **Needs real phones**         |

## Stage 1: voice calls

In this order. Each step has its tests first, and nothing is visible until the last one.

1. **Content.** `call` in `content.ts`, with the check of descriptions. No interface.
2. **Relay access.** Endpoint, settings, rate limit, coturn as an optional container, firewall, documents. Off without a relay in the settings.
3. **`CallSession`.** States, connection, identity check, end, recovery. It gets the network and the clock from outside, so that tests can control them.
4. **Client.** Sending and receiving, times, two calls at once, block, changed keys, lock.
5. **History.** One new kind of entry, one new step in `schema.ts`. Nothing old is changed.
6. **Interface.** Button in the chat, dialog for an incoming call, a bar while calling that stays visible in every chat, settings for direct connections and for calls in general. **Both settings were not built.**
7. **Security center and Lab.** Real events for a failed identity check. In the Lab, a simulation of V1 and V3, marked as one. **The simulation was not built.**
8. **Switch.** `CALLS=on`, off by default. The page and the server agree on it, as with linking.

## Stage 2: video

Camera permission and policy, turning it on and off, own picture, layout for wide and narrow windows, full screen, limits for size and speed, and less picture before less sound on slow networks.

## Stage 3: groups of up to 4

The design is in the [decision for group calls](GROUP_CALLING_DECISION.md), approved on 26 December 2026. Building waits for the gates of part 8B.

Several `CallSession`s side by side, who takes part from the signed list, joining later, leaving, removal during a call, and missing pairs. Measure on a weak phone first. If 4 is too much, the limit is 3.

## Stage 4: SFU

Not planned in detail on purpose. It begins with a decision document of its own: SFrame with the test vectors of RFC 9605, keys, new keys when someone leaves, imitation between participants, MLS as an alternative, and the choice of the SFU.

## What changes

| Part              | Stage 1 and 2                                                                                                             |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `packages/crypto` | **Nothing**                                                                                                               |
| Message format    | Nothing in the bytes. One new kind of content                                                                             |
| Server database   | **Nothing**                                                                                                               |
| Browser database  | Nothing. The line about a call is a new kind of event                                                                     |
| API               | `GET /api/calls` and `POST /api/calls/relay`                                                                              |
| WebSocket         | Nothing                                                                                                                   |
| Security policy   | `Permissions-Policy`: camera, if calls are on. The Content Security Policy stays the same                                 |
| New dependencies  | None in the app. coturn (BSD-style license) as a container                                                                |
| Running it        | Ports 3478 and 443 or 5349, a range of UDP ports, a certificate, a secret, bandwidth. A second address if Caddy keeps 443 |

**Going back:** with `CALLS=off` there are no buttons, and invitations are ignored. Lines in the history stay readable. An older app can still open the browser's database.

## Tests

| Kind                             | What                                                                                                                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Unit                             | Checking descriptions, with hundreds of broken ones. Every state with every message, in the wrong order, twice and too late. The times                                                     |
| Server                           | Relay access: login, rate limit, end time, no username in it, off without a relay                                                                                                          |
| Attacks                          | V1: swapped fingerprint. V3: two people connected by a third. V4: repeated messages. A changed fingerprint in an `update`. **Each one first without the protection, to see that it works** |
| Browser                          | Two real pages with a pretend microphone and a real relay: call, decline, no answer, both at once, hang up, lost network, refused permission, block during the call                        |
| Microphone and camera            | After each of these endings, no track is live                                                                                                                                              |
| Privacy                          | The addresses in all messages, and at the network, are only the relay's. All sound packets have one size                                                                                   |
| Server sees nothing              | The queue, the log and the relay's log have no fingerprint, username or description in them                                                                                                |
| Accessibility                    | Ringing is announced and not only heard. Everything works with the keyboard, in both themes, without motion                                                                                |
| Regression                       | All existing tests, with calls off and on                                                                                                                                                  |
| By hand, **cannot be automated** | Real phones, iPhone, headsets, a slow and a changing network, a strict company network, a screen reader                                                                                    |

A stage is complete only when the tests by hand were really done, or are listed as not done.

## What is still open

- Who reviews it. There is a [package](CALLING_REVIEW_PACKAGE.md) for that person (as with D8 of the [other decision](MULTIDEVICE_CRYPTO_DECISION.md)).
- Where the relay runs, and who pays for it. Without a public server there is no real call between two homes. For a test, there is a [guide](TEST_SERVER_GUIDE.md).
- Where an accepted contact with an older app should see that calls are not possible.
- Behaviour on Android in the background.
