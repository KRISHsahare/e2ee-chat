# Review package: calls between two people

For someone outside the project who checks the security of the calls. You need to know nothing about AEGIS before.

- **State:** built, tested by its authors, and switched off everywhere. It stays off until this review (decision C9). Group calls are not started before it either.
- **No one independent has looked at any of this yet.** The tests and the documents come from the same people who wrote the code, with a lot of help from an AI. Please doubt all of it, also this page. Two AI-assisted readings of the source led to fixes on 26 December 2026. They are not a review. The [register](CALLING_FINDINGS_REGISTER.md) has every finding with its evidence, but **answer the five questions yourself before you read it**.
- **Who fits:** someone who knows WebRTC or DTLS, or has looked for faults in protocols before.

## In one minute

AEGIS is an educational chat with end-to-end encryption, in the browser. A call works like this:

1. Each side makes a new certificate for the call. Its fingerprint travels inside an encrypted chat message.
2. The browsers connect with ordinary WebRTC (DTLS-SRTP), always through a TURN relay. The browser refuses any other certificate.
3. Over that connection, on a data channel, each side says which call it means, who it is, and who it thinks the other one is. Only if both fit is sound or picture sent or played.

Steps 1 and 2 are established. **Step 3 is our own,** against [RFC 8844](https://www.rfc-editor.org/rfc/rfc8844). It is the most important thing to check.

## What we claim, and what we do not

| We claim                                                                                        | Only if                                                              |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| The AEGIS server and the relay cannot hear or see a call                                        | The two people compared their safety numbers, and got honest scripts |
| You are connected to the person in the chat, not to someone that this person connected you with | The same                                                             |
| Nothing is sent before "Accept" and before the check                                            |                                                                      |
| Contacts do not learn each other's network address                                              |                                                                      |
| Someone who steals all keys later cannot open a recorded call                                   |                                                                      |

**We do not claim** that nobody knows about the call, that video hides movement, that the other person does not record, or that a server which delivers changed scripts is harmless. The [threat model](CALLING_THREAT_MODEL.md) has the rest.

### The ground it stands on

The calls trust the chat: whoever can forge a chat message can forge a call. **That protocol has not been reviewed from outside either.** So this review alone answers "are the calls as safe as the chat?", not "are they safe?". If you have time for more, [PROTOCOL.md](PROTOCOL.md) is the place.

## What to read

| Order | What                                                                                                      | Lines | Why                                                             |
| ----- | --------------------------------------------------------------------------------------------------------- | ----- | --------------------------------------------------------------- |
| 1     | [Decision](CALLING_PROTOCOL_DECISION.md), sections "Recommendation" and "One gap"                         |       | The idea, and why no second encryption                          |
| 2     | [`calls/link.ts`](../apps/web/src/calls/link.ts)                                                          | 308   | **The connection and the check. The heart of it**               |
| 3     | [`client/call-content.ts`](../apps/web/src/client/call-content.ts)                                        | 272   | Checks what a contact sends before the browser's parser gets it |
| 4     | [`calls/calls.ts`](../apps/web/src/calls/calls.ts)                                                        | 796   | The steps of a call, times, repair, and the one end             |
| 5     | [`client/chat-client.ts`](../apps/web/src/client/chat-client.ts): `callIdentity`, `sendCall`, `#hearCall` |       | Where the keys come from that the check compares                |
| 6     | [`http-api.ts`](../apps/server/src/http-api.ts): `/api/calls/relay`                                       |       | The login for the relay                                         |
| 7     | [Relay settings](DEPLOYMENT.md#calls) and [`compose.relay.yaml`](../compose.relay.yaml)                   |       | What the relay may reach                                        |

## The five questions

### 1. Does the identity check do what we say?

`Link.open`, `#hear`. Both send `{"check": "[call, me, you]"}`, with username, identity key and signing key of each. The other side builds the same text from what it knows, and compares.

- We rely on the DTLS connection to bind the check to this connection. It names no fingerprint and uses no exporter. Is that enough?
- It has no version, and does not say who called whom. Can one side's text ever be used for the other, or for another purpose?
- A reader of the source suggested to add a version, the roles of both and a random number to the check. We changed nothing before you have looked at it. Would it close anything?
- **We know of one leak:** whoever is connected by mistake or by an attack learns the username and the public keys of the other side, before the refusal. How bad is that?
- Is there a way to be `verified` on one side only, and to gain something from it?

### 2. Can the certificate change within a call?

`#setTheirs`. The first fingerprint stays for the whole call, and every later description needs the same.

- Is there a description where our pattern reads one fingerprint, and the browser uses another?
- Is the check of step 3 still valid after a repair (`restartIce`, new relay)?

### 3. Can a description harm the browser, or carry something past us?

`cleanDescription`. It writes the description anew from a list of allowed lines, also our own.

- What gets through that should not? Think of other codecs, and line breaks that JavaScript and the browser treat differently.
- Addresses are taken out before the browser reads the description. Then `#addWays` adds those at which our own browser has a place too (`sharedWays`). Is there a way around it?
- Constant bit rate is written into what we **receive**. Can a contact make our app send sizes that follow the speech?

### 4. Do the times and orders hold?

`#invited`, `#take`, `#update`, `#endedByThem`, `#end`.

- A late or repeated invitation, two calls at once, an answer after the end, updates in the wrong order
- `#hearCall` looks up the keys of the contact after the message was decrypted, and drops the call if they are not those that protected it. Is that enough?
- The server's clock decides if an invitation is too old. What can a lying server do beyond ringing for nothing?
- Later messages have to be signed with the keys that the call began with, or it ends. Is there another place where old and new keys can mix?
- Is there any path where a microphone or camera is on without a press on a button, or stays on after the end? We found and fixed one that only a test of every single moment showed

### 5. Is the relay a way into something else?

- Anyone with an account gets a login that is valid for 6 hours, and sign-up is open. Are the limits enough?
- A place at the relay goes on after its login has ended, as long as it is extended. Does that matter?
- The relay may send only to its own address, for IPv4 and IPv6, as both sides use the same relay. Is there a way around it?

## Attacks you can run

You need Node.js 24 and Chrome. The relay for the tests is part of them, so nothing has to be reachable from the internet. In the folder of the project:

```sh
npm ci
npm run build
```

The checks without a browser, then those with real connections:

```sh
npx vitest run apps/web/test/calls.test.ts apps/web/test/call-content.test.ts apps/web/test/call-client.test.ts apps/server/test/calls.test.ts
```

```sh
npm run test:e2e -w @e2ee-chat/web -- calls.e2e.ts --workers=1
```

**A test that passes proves little until you have seen it fail.** Remove a protection, run the test that belongs to it, and put the line back:

| Remove                                                                                   | Then run the last command with | It should                                                        |
| ---------------------------------------------------------------------------------------- | ------------------------------ | ---------------------------------------------------------------- |
| In `link.ts`, replace `message['check'] === this.#theirs` by `true`                      | `-g "only the right person"`   | Fail: two people who were connected by a third accept each other |
| In `link.ts`, delete <code>&#124;&#124; fingerprint !== this.#fingerprint</code>         | `-g "only the right person"`   | Fail: Chrome takes the description with another certificate      |
| In `call-content.ts`, replace `usedtx=0;cbr=1` by `usedtx=1;cbr=0`, then `npm run build` | `-g "all sound packets"`       | Fail: the sizes follow the sound                                 |
| In `call-content.ts`, delete `known.has(address) &&`                                     | `-g "addresses of a contact"`  | Fail: the browser asks the relay to send to `8.8.8.8` and others |

We did all four on 26 December 2026 in Chrome 159, and each test failed as described. More of them are in the [test plan](CALLING_REGRESSION_TEST_PLAN.md). **The second one matters:** the browser does not object to such a description, so only our line does. Whether a connection would then really move to the other certificate, we did not try.

To try a call by hand on one computer, the [guide for a test server](TEST_SERVER_GUIDE.md) has the files.

## What we already know

Please do not spend time on these, unless you see that they are worse than we think.

- A server that delivers changed scripts can do everything. So can someone on the device.
- The server and the relay together know who called whom, when, and for how long.
- Video packets follow the movement in the picture.
- Keys change with every call, not during one.
- `webrtc 'block'` in the security policy does nothing in Chrome.
- Safari, real phones and real networks were not tried. The [report](CALLING_IMPLEMENTATION_REPORT.md) lists every gap and every fault found so far.

## The findings

Please report privately, as in [SECURITY.md](../SECURITY.md), and not in a public issue. One of these for each finding:

```text
Title:
How serious:      critical / high / medium / low / note
Where:            file and function, or section of a document
Who can do it:    the server, a contact, someone in the network, the relay, someone else
What they gain:
Steps, or a failing test:
Idea for a fix:   optional
```

And once for the whole review:

```text
Name, or "anonymous", and may it be published:
Connection to the authors:
Date, and the commit:
Read completely / partly / not at all:   for each line of "What to read"
Questions 1 to 5:   holds / does not hold / could not tell, with a sentence each
Attacks that were run:
What was not looked at:
Would you object to switching the calls on for people who know that this is educational?
```

"I could not tell" is a useful answer. So is "this is too large for one person".

| How serious | Means                                                                               |
| ----------- | ----------------------------------------------------------------------------------- |
| Critical    | Someone hears or sees a call, or passes as another person, with little effort       |
| High        | The same with a condition, or a microphone or camera is on without the user knowing |
| Medium      | Someone learns an address, a contact or a habit that we said is hidden              |
| Low, note   | Smaller, or a sentence in the documents that promises too much                      |

## When the gate is passed

All of these, not only some:

1. The reviewer is not an author, and wrote down what was and was not looked at.
2. Questions 1 and 2 are answered with "holds".
3. No critical or high finding is open. Each fix has a test, and **the reviewer has looked at the fix**.
4. Medium findings are fixed, or stand in the threat model.
5. The findings are published with the result, also the unpleasant ones.

Even then, the right words are "reviewed by one person on this date, at this version". Not "secure", "audited" or "certified". A later change to `src/calls`, `call-content.ts` or the check needs a new look.

## For the owner: how to send it

Send a link to one commit, not to a branch, because a branch can change. In PowerShell, in the folder of the project, after everything is committed and pushed:

```powershell
"https://github.com/KRISHsahare/e2ee-chat/tree/$(git rev-parse HEAD)"
```

Write the link down. It says which version was reviewed. Do not change the calls while the review runs, or keep the changes in another branch.

A message that you can use:

> Hello, I am building an educational chat with end-to-end encryption as a project. It now has voice and video calls between two people, which are switched off until someone independent has checked their security. Would you look at it, or do you know somebody who might? The most important part is one file with about 290 lines, and there is a page with five questions. "I could not tell" is a helpful answer too. I cannot promise payment, but I would name you if you like, and publish the result as it is.

Good people to ask: a lecturer for security or networks, the security group of a university, or the community around WebRTC. A friend who writes programs can find faults too, but that is not this review.
