# AEGIS

**A web chat where the server passes on messages it cannot read, with a lab where you can attack the encryption yourself.**

[![CI](../../actions/workflows/ci.yml/badge.svg)](../../actions/workflows/ci.yml)

> [!WARNING]
> **This is an educational project and has not been audited. Do not use it for real secrets.** It follows
> Signal's published specifications in part, but it is not the Signal protocol. If you need secure messaging,
> use an established, reviewed app such as Signal.

**[Try the Security Lab in your browser](https://krishsahare.github.io/e2ee-chat/)**, with no install and no account.

![A simulated attack in five steps: the server swaps the keys and reads a message, until Alice and Bob compare their safety numbers](docs/images/security-lab.gif)

_A simulated attack in the [Security Lab](#security-lab). The pauses are shorter than in the app._

![A conversation between two people, with a delivery state beside each message](docs/images/chat-light.png)

| Sign-up                                                                           | Dark theme                                                  | Settings                                                                             | Security                                                                                                          | Phone                                                    |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| ![Sign-up page with a warning about losing browser data](docs/images/sign-up.png) | ![The same conversation in dark](docs/images/chat-dark.png) | ![Settings with three pages, the username and the profile](docs/images/settings.png) | ![Security page with the passphrase, contacts whose keys were not compared, and logins](docs/images/security.png) | ![A conversation on a phone](docs/images/phone-dark.png) |

## Features

- **End-to-end encryption** in the browser, using only the built-in Web Crypto API for cryptography
- **A new key for every message**, with a Double Ratchet
- **Safety numbers** with a QR code, which the app can compare for you, and a warning that blocks sending when someone's keys change
- **An optional passphrase** that encrypts what the browser stores, with a lock after some time without use
- **A security center** with open warnings, a timeline of security events with filters, all logins to your account, and a report to download. It gives no score
- **Keys that expire:** signed prekeys are replaced every week, and old keys are deleted
- **Missing and late messages** are pointed out to both sides
- **Encrypted backups** of your chats, without any private key
- **Offline delivery:** messages wait on the server, encrypted, until the other person is back
- **Notifications while it is closed, switched off:** empty, always with the same words, and only for those who ask ([what others learn](docs/PUSH_NOTIFICATION_SECURITY.md))
- **Works without a connection:** it can be installed, opens your chats offline, and sends what you wrote once you are back. Not tried on real phones yet
- **Contacts:** requests to accept or decline, blocking that the server enforces, and profiles that it never sees
- **Groups** of up to 20, encrypted for each member separately, with signed changes and no shared key
- **Replies, reactions, editing, deleting, forwarding and pinning**
- **Encrypted files:** photos, videos, sound and documents up to 25 MB. Photos lose their hidden place before sending
- **Voice messages** with pause, a picture of the sound, and three speeds
- **Messages that disappear** after a time you choose for each chat
- **Order in your chats:** search on your device, also for people, kinds and times (`photos from anna last week`), archive, mute, and notifications while the page is open
- **Delivery and read states**, typing signals you can turn off, being online if you want to share it, reconnection, and sending again without duplicates
- **No passwords:** you log in by signing a challenge with a key that stays in your browser
- **Control over your copy:** send a failed message again, or delete a chat from your browser
- **Light and dark themes**, for phones, tablets and desktops, usable with the keyboard alone

**Your account and messages exist only in your browser. Clearing its data deletes both. A backup file can bring back the
messages, but not the account.**

## Security Lab

Attack the encryption yourself [in your browser](https://krishsahare.github.io/e2ee-chat/), or at `/lab.html` of your own server. The page uses the project's real crypto code with two sample
users, and touches no accounts or conversations.

![A simulated server reads a message by swapping keys, and the two safety numbers differ](docs/images/security-lab.png)

- **What the server sees:** your text beside the stored record, with all visible metadata
- **Tampering:** flip one bit, and decryption fails
- **Replay:** deliver an old message again, and it is rejected
- **Man in the middle:** swapped keys defeat plain Diffie-Hellman, but the safety numbers expose them
- **Key ratchet:** watch the keys change with every message
- **Eight attacks, step by step,** with the views of sender, attacker and receiver, with and without the protection, and a
  short summary of what the attacker saw. Some still succeed, and the lab says which
- **Key log, a simulation:** ten scenarios show how a log of keys that only grows can expose a lying server, and when it cannot.
  AEGIS itself has no such log ([more](docs/KEY_TRANSPARENCY_LAB.md))
- **How it works:** key agreement, sessions, encryption, the ratchet, forward secrecy, key rotation, verification and groups. Linking devices is shown as a
  plan only, because AEGIS has it switched off

## Quick start

With [Docker](https://docs.docker.com/get-started/get-docker/):

```sh
docker compose up --build
```

Or with Node.js 24 or newer:

```sh
npm ci
npm run build
npm start
```

Then open <http://localhost:3001>, or <http://localhost:3001/lab.html> for the Security Lab.

If your antivirus or company network replaces HTTPS certificates, set `NODE_EXTRA_CA_CERTS` to the file with its
certificate, so that the Docker build can download packages. Set `BUILDX_BAKE_ENTITLEMENTS_FS=0` as well, to let Docker
read that file.

Both keep the server's database between restarts. `docker compose down --volumes` deletes the one in Docker.

### Chat with yourself in two windows

An account belongs to one browser, so two users need two separate addresses. The development server
provides them:

1. Run `npm ci` and then `npm run dev`.
2. Open <http://localhost:5173/dev/two-users.html> and press both buttons. Each opens a window with its own
   address, so the browser keeps their keys, messages and logins apart.
3. Sign up with a different username in each window.
4. In one window, search for the other username and send a message.

To see messages wait and then arrive, close one window, write to that user, and open it again.

### See what happens when the server swaps someone's keys

1. Send a message between two test users as above, for example `ann` and `ben`.
2. In ann's window, press "Check safety number". Ben's window shows the same one. Mark it as verified.
3. With `npm run dev` still running, let the server cheat:

   ```sh
   npm run demo:swap-keys -- ben ann
   ```

Ann's window now warns that ben's keys have changed, and cannot send until she accepts them. The script
replaces ben's keys for good, so that account cannot log in again. Use accounts you can throw away.

## Architecture

```mermaid
flowchart LR
  subgraph A["Alice's browser"]
    AC["Page and chat client"] --> AD[("Private keys, history")]
  end
  subgraph S["Server"]
    H["Express API<br/>WebSocket relay"] --> DB[("Public keys,<br/>waiting ciphertext")]
  end
  subgraph B["Bob's browser"]
    BC["Page and chat client"] --> BD[("Private keys, history")]
  end
  AC <-- "public keys, ciphertext" --> H
  H <-- "public keys, ciphertext" --> BC
```

Plaintext and private keys stay inside the browsers. ESLint enforces the boundaries between the crypto library, the server, the
page and the Security Lab. [ARCHITECTURE.md](docs/ARCHITECTURE.md) shows the parts and the reasons for the main decisions.

## How a message travels

```mermaid
sequenceDiagram
  participant A as Alice's browser
  participant S as Server
  participant B as Bob's browser
  Note over B: Creates all keys
  B->>S: Register with public keys and one-time prekeys
  Note over B,S: Bob may go offline
  Note over A: Alice writes her first message
  A->>S: Ask for Bob's public keys
  S-->>A: Key bundle, using up a one-time prekey
  Note over A: Checks the signatures<br/>Derives a shared secret (X3DH)<br/>Encrypts with a new message key
  A->>S: Handshake and ciphertext
  S-->>A: Queued ("Sent")
  Note over S: Stores it until Bob confirms
  S->>B: Handshake and ciphertext
  Note over B: Derives the same secret<br/>Decrypts, saves, deletes the key
  B->>S: Acknowledge
  Note over S: Deletes the message
  B->>S: Encrypted receipt, with a new ratchet key
  S->>A: Encrypted receipt ("Delivered")
  Note over A,B: Later messages need no handshake
```

## How the cryptography works

1. **Keys.** Each browser creates its own P-256 key pairs. The private keys are non-extractable, so the page can
   use them but not read them. The server gets only public keys and signatures.
2. **Agreeing on a secret.** The sender combines three or four Diffie-Hellman results, as in X3DH. This works
   while the recipient is offline, because they uploaded signed public keys earlier.
3. **A key per message.** A Double Ratchet derives a new key for every message and deletes it after use. Someone
   who steals the current keys cannot decrypt earlier messages. After a message in each direction, they lose
   access to later ones too.
4. **Encryption.** AES-256-GCM hides the text, and makes any change to it, the header or either user's keys cause
   decryption to fail.
5. **Checking for a swapped key.** All of this is useless if the server hands out its own keys. Both users see the
   same 60-digit safety number only if they have each other's real keys, so they compare it in person or on a
   call.

The details are in [PROTOCOL.md](docs/PROTOCOL.md), including every
[difference from Signal](docs/PROTOCOL.md#differences-from-signals-x3dh), and in
[MESSAGE_FORMAT.md](docs/MESSAGE_FORMAT.md).

## Security limits

- **It has not been audited.** The review of this code was done by its own authors.
- **The server sees metadata:** who writes to whom, when, how often, roughly how long each message is, and who blocked whom. It can guess who
  is in a group.
- **You have to trust the page.** The server delivers the JavaScript, so a hacked server could send code that leaks
  messages.
- **Swapped keys go unnoticed until you compare safety numbers.** The app can only detect later changes by itself.
- **History is only encrypted on the device if you set a passphrase.** While the app is unlocked, whoever controls the browser can
  read it. Private keys are not covered by the passphrase.
- **A server that holds back every message looks like a friend who is offline.** The app only notices gaps.
- **Messages that disappear can be copied first.** No app can prevent that, or screenshots.
- **Files show their rough size** and who fetches them to the server.
- **It is not post-quantum secure.**
- **Calls** between two contacts are built but switched off, until someone independent has reviewed them ([report](docs/CALLING_IMPLEMENTATION_REPORT.md))
- **One device per user**, with no way to move an account. Several browsers for one account, and recovery, are built but switched off, until
  someone independent has reviewed them ([report](docs/MULTIDEVICE_SYNC_REPORT.md)).

[THREAT_MODEL.md](docs/THREAT_MODEL.md) has the full list, including known weaknesses that are still open. To
report a new one, see [SECURITY.md](SECURITY.md).

## Tests

```sh
npm run lint
npm run typecheck
npm test
npm run test:e2e
```

`npm test` runs the unit and integration tests, with the real client against the real server.
`npm run test:e2e` builds everything and runs browser tests with Playwright. It needs Google Chrome.

GitHub Actions runs all of these on every pull request, with a dependency audit and a search for secrets
and databases in the whole git history.

## Commands

| Command                                  | What it does                                                    |
| ---------------------------------------- | --------------------------------------------------------------- |
| `npm run dev`                            | Starts the server and web page. Restart it after server changes |
| `npm run build`                          | Type-checks and then builds every workspace                     |
| `npm start`                              | Starts the server, which also hosts the built page              |
| `npm run format`                         | Formats every file with Prettier                                |
| `npm run check:secrets`                  | Searches files and git history for secrets and databases        |
| `npm run release:prepare`                | Builds, then writes hashes and package lists to `release/`      |
| `npm run screenshots`                    | Builds, then takes the screenshots for this page                |
| `npm run load-test -w @e2ee-chat/server` | Measures how many messages the server can pass on               |
| `npm run measure -w @e2ee-chat/server`   | Measures delays, 1,000 connections, files, a restart and memory |
| `npm run backup -w @e2ee-chat/server`    | Creates, checks or restores a backup                            |
| `npm run demo`                           | Shows Alice sending Bob an encrypted message, in the terminal   |
| `npm run demo:server`                    | Runs two clients through a real server and prints its database  |
| `npm run demo:swap-keys`                 | Lets the server swap a user's keys, to show the warning         |

## On a real server

Browsers allow encryption only on `localhost` or with HTTPS. The compose files add a proxy that gets a certificate by itself:

```sh
cp .env.example .env   # then set DOMAIN in it
docker compose up --build -d
```

[DEPLOYMENT.md](docs/DEPLOYMENT.md) explains settings, backups, updates and monitoring. **None of this has been tried on a real
domain yet.** The app is still an unaudited project for learning.

## How much it can carry

On an Intel i5-13420H with Windows, with the clients on the same computer, 200 connections passed on 330 to 650 messages a second, depending on
what else the computer did. On a quiet server, half of the messages arrived within 2.3 ms, also with 1,000 connections open. The disk is the limit, because
each message is written safely before it is confirmed. A real network will give other numbers. The
[final audit](docs/AEGIS_FINAL_AUDIT.md#4-performance-results) has all results.

## Documents

| Document                                                                        | About                                                      |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md)                                         | The parts, what each may do, and why it is built this way  |
| [PROTOCOL.md](docs/PROTOCOL.md)                                                 | Keys, handshake, ratchet, groups and files                 |
| [MESSAGE_FORMAT.md](docs/MESSAGE_FORMAT.md)                                     | Every byte of a message                                    |
| [API.md](docs/API.md)                                                           | The server's endpoints and limits                          |
| [THREAT_MODEL.md](docs/THREAT_MODEL.md)                                         | What is protected, what is not, and known weaknesses       |
| [EXTERNAL_SECURITY_REVIEW_PACKAGE.md](docs/EXTERNAL_SECURITY_REVIEW_PACKAGE.md) | For a review from outside, which **has not happened yet**  |
| [OPEN_SECURITY_FINDINGS.md](docs/OPEN_SECURITY_FINDINGS.md)                     | Faults and weaknesses that are known and open              |
| [SECURITY.md](SECURITY.md)                                                      | How to report a problem                                    |
| [DEPLOYMENT.md](docs/DEPLOYMENT.md)                                             | Running, backing up, updating and watching a server        |
| [CALLING_REVIEW_PACKAGE.md](docs/CALLING_REVIEW_PACKAGE.md)                     | For someone outside who checks the security of the calls   |
| [TEST_SERVER_GUIDE.md](docs/TEST_SERVER_GUIDE.md)                               | A rented server for some days, to try calls on real phones |
| [RELEASE_PROCESS.md](docs/RELEASE_PROCESS.md)                                   | How a release is made, signed and taken back               |
| [ARTIFACT_VERIFICATION.md](docs/ARTIFACT_VERIFICATION.md)                       | How to check a release before you run it                   |
| [REPRODUCIBLE_BUILDS.md](docs/REPRODUCIBLE_BUILDS.md)                           | Whether others get the same files from the code            |
| [SBOM.md](docs/SBOM.md)                                                         | All packages and licences                                  |
| [V2_RELEASE_CHECKLIST.md](docs/V2_RELEASE_CHECKLIST.md)                         | What is still missing for version 2.0                      |
| [REAL_WORLD_VALIDATION_REPORT.md](docs/REAL_WORLD_VALIDATION_REPORT.md)         | What was tried on a real deployment, and what was not      |
| [TESTING.md](docs/TESTING.md)                                                   | What is tested, and how                                    |
| [AEGIS_USER_JOURNEY_REPORT.md](docs/AEGIS_USER_JOURNEY_REPORT.md)               | Twenty journeys through the app, and what each shows       |
| [CONTRIBUTING.md](CONTRIBUTING.md)                                              | How to help                                                |
| [CHANGELOG.md](CHANGELOG.md)                                                    | What changed                                               |
| [AEGIS_FINAL_COMPLETION_AUDIT.md](docs/AEGIS_FINAL_COMPLETION_AUDIT.md)         | What is complete and what is not, by our own check         |
| [AEGIS_FINAL_TEST_REPORT.md](docs/AEGIS_FINAL_TEST_REPORT.md)                   | Which tests ran, where, and with which result              |
| [AEGIS_REMAINING_ISSUES.md](docs/AEGIS_REMAINING_ISSUES.md)                     | What is open, and who can close it                         |
| [AEGIS_RELEASE_READINESS.md](docs/AEGIS_RELEASE_READINESS.md)                   | Why 2.0 cannot be published yet                            |
| [AEGIS_FINAL_AUDIT.md](docs/AEGIS_FINAL_AUDIT.md)                               | The audit of phase 7, with speed results                   |

## Credits

The protocol follows these specifications by Signal, with the differences listed in
[PROTOCOL.md](docs/PROTOCOL.md):

- [The X3DH Key Agreement Protocol](https://signal.org/docs/specifications/x3dh/) by Moxie Marlinspike and Trevor
  Perrin
- [The Double Ratchet Algorithm](https://signal.org/docs/specifications/doubleratchet/) by Trevor Perrin, Moxie Marlinspike and Rolfe Schmidt

The safety number is modelled on [Signal's safety numbers](https://signal.org/blog/safety-number-updates/). This
project is not affiliated with Signal or endorsed by it.

## License

[MIT](LICENSE)
