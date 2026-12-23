# Contributing

Thank you for looking at AEGIS. It is a project for learning, so clear code matters more than many features.

**Found a security problem? Please do not open a public issue.** See [SECURITY.md](SECURITY.md).

## Start

You need Node.js 24 or newer, and Google Chrome for the browser tests.

```sh
npm ci
npm run dev
```

<http://localhost:5173/dev/two-users.html> opens two separate users. [ARCHITECTURE.md](docs/ARCHITECTURE.md) shows where things are.

## Before a pull request

```sh
npm run format
npm run lint
npm run typecheck
npm test
npm run test:e2e
```

- One topic for each pull request. Say what changes for users, and how you tested it.
- Start commit messages with `feat:`, `fix:`, `docs:` or `chore:`, with the part in brackets if it helps, such as `fix(web):`.
- A change to the API, the protocol or a promise in the [threat model](docs/THREAT_MODEL.md) changes its document too.
- Add a line to the [changelog](CHANGELOG.md).

## Rules that are not up for discussion

- Plaintext and private keys never leave the browser, and never appear in logs.
- No home-made cryptography. Use Web Crypto and published constructions, and say where they come from.
- Never rename or reuse a label that starts with `e2ee-chat`, or change an old database step. Existing chats depend on them.
- `packages/crypto` stays without network, storage and page. The lab stays away from real accounts.
- The app promises only what it does. Weaknesses go into the threat model.
- A new dependency needs a reason in the pull request.

## Style

TypeScript in strict mode, small functions, and comments that say why. Texts for users are short, plain and honest: what happened, and what they can do.
[TESTING.md](docs/TESTING.md) has the rules for tests.
