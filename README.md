# E2EE Chat

An educational end-to-end encrypted chat. **It has not been audited. Do not use it for real secrets.**

![A conversation between two people, with a delivery state beside each message](docs/images/chat-light.png)

Messages are encrypted in your browser, and the server only passes them on. You can sign up, find
people by username, and chat, also while the other person is offline.

**Your account and messages exist only in your browser. Clearing its data deletes both, and there is no
backup.**

| Sign-up                                                                           | Dark theme                                                  | Phone                                                    |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------- |
| ![Sign-up page with a warning about losing browser data](docs/images/sign-up.png) | ![The same conversation in dark](docs/images/chat-dark.png) | ![A conversation on a phone](docs/images/phone-dark.png) |

## Structure

- `packages/crypto`: pure crypto library, with no UI or network code
- `apps/server`: Node.js server using Express, ws and SQLite
- `apps/web`: React and Vite app
  - `src/client`: the chat client, without UI
  - `src/ui`: the screens
  - `dev`: a page for trying two users, not part of the build
  - `e2e`: browser tests and the screenshot script
- `docs/THREAT_MODEL.md`: what the design protects and what it does not
- `docs/PROTOCOL.md`: how a conversation starts, and how this differs from Signal
- `docs/MESSAGE_FORMAT.md`: the encrypted message format
- `docs/API.md`: the server's HTTP and WebSocket API

## Getting started

Requires Node.js 24 or newer.

```sh
npm install
npm run dev
```

Open <http://localhost:5173>. The server runs at <http://127.0.0.1:3001/health>.

### Chat with yourself in two windows

1. Run `npm run dev`.
2. Open <http://localhost:5173/dev/two-users.html> in Chrome, Edge or Firefox.
3. Press both buttons. Each opens a window with its own address, `first.localhost` or
   `second.localhost`. The browser keeps their keys, messages and logins apart.
4. Sign up with a different username in each window.
5. In one window, search for the other username and send a message.

To see messages wait and then arrive, close one window, write to that user, and open it again.

Do not open the same address twice. An account works in one tab at a time, and the second tab asks
before taking over.

### See what happens when the server swaps someone's keys

1. Start a chat between two test users as above, for example `ann` and `ben`.
2. In ann's window, press "Check safety number". Ben's window shows the same one. Mark it as verified.
3. With `npm run dev` still running, let the server cheat:

   ```sh
   npm run demo:swap-keys -- ben ann
   ```

Ann's window now warns that ben's keys have changed, and cannot send until she accepts them. The script
replaces ben's keys for good, so his account cannot log in again. Use accounts you can throw away.

### Run it like a real site

```sh
npm run build
npm start
```

Then open <http://localhost:3001>. The server hosts the built page, with the full security policy. Accounts
made at another address are not visible here.

## Scripts

| Command                  | What it does                                                   |
| ------------------------ | -------------------------------------------------------------- |
| `npm run dev`            | Starts the server and web page together                        |
| `npm start`              | Starts the server, which also hosts the built page             |
| `npm test`               | Runs all tests except the browser tests                        |
| `npm run test:e2e`       | Builds, then runs the browser tests in installed Chrome        |
| `npm run screenshots`    | Builds, then takes the screenshots for this page               |
| `npm run demo`           | Shows Alice sending Bob an encrypted message                   |
| `npm run demo:server`    | Runs two clients through a real server and prints the database |
| `npm run demo:swap-keys` | Lets the server swap a user's keys, to show the warning        |
| `npm run lint`           | Runs ESLint and checks Prettier formatting                     |
| `npm run format`         | Formats every file with Prettier                               |
| `npm run build`          | Type-checks and then builds every workspace                    |

The server reads the optional environment variables `SERVER_PORT`, `HOST`,
`DATABASE_PATH` and `ALLOWED_ORIGINS` (comma-separated, by default `http://localhost:5173` and
`http://localhost:<SERVER_PORT>`). `npm run dev` takes its allowed origins from `apps/server/dev.env`.
