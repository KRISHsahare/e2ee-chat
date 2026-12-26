# Calls: regression test plan

- **26 December 2026.** Which test guards which [finding](CALLING_FINDINGS_REGISTER.md), and what happens without the protection.
- A test only counts here after it was seen to fail. Each protection was removed once, and its test ran again.

## How to run them

Not at the same time, because the browser tests use fixed ports and need the computer for themselves:

```sh
npx vitest run apps/web/test/calls.test.ts apps/web/test/call-content.test.ts apps/web/test/call-client.test.ts apps/server/test/calls.test.ts
```

```sh
npm run build
npm run test:e2e -w @e2ee-chat/web -- calls.e2e.ts --workers=1
```

## The tests

"New" is from this round. All others were there before, or came with commit `9554ef3`.

### 1. Remote ICE candidates

| Test                                                             | Covers                                                                                                                                                                   | Without the protection                                                  |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| New, unit: "are left out if a contact made them up"              | 27 addresses: loopback, private, link-local, reserved, multicast, foreign public ones, the same in IPv6, IPv4 inside IPv6, malformed ones, the right one in another form | **Fails**                                                               |
| New, unit: "are left out with a port that no relay gives"        | 0, 22, 53, 1023, 65536, 99999, negative, too long                                                                                                                        | **Fails**                                                               |
| New, unit: "are taken if they lead to the relay that we use too" | The right address in IPv4 and IPv6, one of several relays                                                                                                                | **Fails**                                                               |
| New, browser: "addresses of a contact are only used if..."       | Six foreign addresses beside the right one, in both directions. The call still connects                                                                                  | **Fails:** the relay is asked for `8.8.8.8`, `169.254.169.254` and more |
| Browser: "an address that a contact made up is only reached..."  | The browser never sends there itself                                                                                                                                     | –                                                                       |

### 2. Identity of the sender

| Test                                                                              | Covers                                                                              | Without the protection |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ---------------------- |
| Unit: "is only heard with the keys that protected it"                             | The stored keys change right after the message was read, before the call is handled | **Fails**              |
| New, unit: "end the call when an answer is signed with others than it began with" | New keys between invitation and answer                                              | **Fails**              |
| New, unit: "end the call when a new way is signed with others"                    | New keys during a call                                                              | **Fails**              |

### 3. Certificate and DTLS

| Test                                                                        | Covers                                                                                       | Without the protection                                                         |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| New, browser: "sound, picture and the check share one encrypted connection" | One transport for everything, the promised certificate, the same after the relay forgot both | A measurement of the browser. There is no line of ours to remove               |
| Browser: "only the right person at the other end is accepted"               | RFC 8844, another call, another certificate at the start and later                           | Fails, see the [review package](CALLING_REVIEW_PACKAGE.md#attacks-you-can-run) |
| Unit: "is refused if the encryption is not exactly what we expect"          | Two fingerprints, SHA-1, parts outside of the group, SDES                                    | –                                                                              |

### 4. Order of updates

| Case                                     | Test                                                                      | Without the protection |
| ---------------------------------------- | ------------------------------------------------------------------------- | ---------------------- |
| Quickly after each other                 | Unit: "takes only the newest of two ways that arrive together"            | **Fails**              |
| The same in a real browser               | Browser: "two new ways at once each get an answer"                        | **Fails**              |
| Wrong order, or twice                    | Unit: "asks the caller, and takes only newer ways"                        | –                      |
| `setRemoteDescription` is interrupted    | New, unit: "is tried again after the browser refused an answer"           | –                      |
| ICE restart while an answer is under way | New, unit: "takes no answer to an older offer while a newer one is made"  | **Fails**              |
| The call ends meanwhile                  | New, unit: "says nothing more when the call ends while a new way is made" | –                      |

### 5. Invitations again and late

| Case                                   | Test                                                                     | Without the protection  |
| -------------------------------------- | ------------------------------------------------------------------------ | ----------------------- |
| Same invitation or `end` several times | New, unit: "never ring twice, and a repeated end changes nothing"        | **Fails**               |
| A number that was used before          | New, unit: "count for the limit also with a number that was used before" | **Fails**               |
| The number of a call with someone else | New, unit: "do not disturb a call that has the same number..."           | –                       |
| An answer after the end                | New, unit: "do not bring a call back..."                                 | –                       |
| Too late, too many, two at once        | Unit, three tests from before                                            | **Fails** for the limit |

### 6. Microphone and camera

| Test                                                                                                | Covers                                                                                                                                            | Without the protection     |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| New, unit: "never stay on, in whatever moment the call ends while they are opened"                  | Voice call, video call, accepting, turning on the camera, changing the microphone, and for each the 12 moments after the browser gives the device | **Fails** in 7 of 60 cases |
| Unit: "can be cancelled while the browser still asks", "when the call ended while they were opened" | A late answer of the browser                                                                                                                      | **Fails**                  |
| Unit: "nothing is opened or connected before it is accepted"                                        | Incoming calls                                                                                                                                    | –                          |
| New, browser: words for the microphone while it rings, and for the camera in the small bar          | What the page says                                                                                                                                | **Fails**                  |

### 7 and 8. The relay

| Test                                                                                       | Covers                                                                 | Without the protection                    |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- | ----------------------------------------- |
| Server: "has the same name for all logins of an account, so that the relay can limit them" | One name for each account and period, another one for the next         | **Fails**                                 |
| By hand with coturn 4.19.2: limits, end of a login, 15 IPv4 and 14 IPv6 addresses, speed   | See the [register](CALLING_FINDINGS_REGISTER.md#7-misuse-of-the-relay) | The old settings let each of them through |
| By hand: browser tests through coturn with the new settings, among them a video call       | That the rules do not stop a real call                                 | –                                         |

**The tests with coturn do not run by themselves.** Repeat them after every change to the relay's settings or its version.

### 9. Constant size of sound

| Test                                                                      | Covers                                                                                                     | Without the protection          |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------- |
| New, browser: "silence, quiet and loud speech look the same", three times | What was agreed, then size and number of packets for silence, quiet, loud and muted, at 8, 44.1 and 48 kHz | **Fails:** 38 sizes, and pauses |
| Browser: "all sound packets have one size, whatever is said"              | Both directions, also in Firefox                                                                           | **Fails**                       |

## Results

On 26 December 2026 for commit `691f718`, on one computer with Windows. Later commits of this round change only documents.

| What                                    | Result                                                                                                                                                                                                                         |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| All unit and server tests               | 1,108 passed, 31 skipped as before                                                                                                                                                                                             |
| All browser tests in Chrome 159         | 173 passed, 20 of them for calls                                                                                                                                                                                               |
| Calls in Firefox 162                    | 16 passed, 4 skipped: refusing the microphone cannot be tried there, and without a sound card it cannot make the three pretend microphones                                                                                     |
| Calls through coturn 4.19.2             | In Chrome over UDP, with the new rules and before the last change to the page: a video call, the right person, one connection, two offers at once. Two more tests ran up to the new words on the page, which did not exist yet |
| Protections removed, one after another  | 14 times, and the matching tests failed each time                                                                                                                                                                              |
| Complete build, types, ESLint, Prettier | Clean                                                                                                                                                                                                                          |
| Search for secrets                      | Clean                                                                                                                                                                                                                          |

**Not run:** Safari, Edge with this version, real phones, real microphones and cameras, two networks, a public relay, and coturn over TCP and TLS with the new rules.

## Still to try, by people with devices

| What                                                               | How                                                                                   | It should                                |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------- | ---------------------------------------- |
| Built-in microphone, wired and Bluetooth headset                   | Capture the UDP packets at the test relay during silence, quiet and loud speech       | Have one size, about 50 packets a second |
| Safari on iPhone and Mac                                           | All of `calls.e2e.ts` by hand                                                         | Work, or offer no calls                  |
| Hang up at once after "Call", 20 times, with a real device         | Look at the light and the sign of the browser                                         | Always go off                            |
| A public relay                                                     | The [steps for the operator](CALLING_REMEDIATION_PLAN.md#before-a-real-relay-is-used) | Refuse every address except its own      |
| A call of more than 6 hours, and one that changes its network then | Two computers                                                                         | Go on                                    |
