# E2EE Chat

An educational end-to-end encrypted chat. **It has not been audited. Do not use it for real secrets.**

Status: two clients can exchange encrypted messages through the server. There is no chat page yet.

## Structure

- `packages/crypto`: pure crypto library, with no UI or network code
- `apps/server`: Node.js server using Express, ws and SQLite
- `apps/web`: React and Vite app. The chat client without UI is in `src/client`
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

The web page runs at <http://localhost:5173> and the server at <http://127.0.0.1:3001/health>.

## Scripts

| Command               | What it does                                                   |
| --------------------- | -------------------------------------------------------------- |
| `npm run dev`         | Starts the server and web page together                        |
| `npm test`            | Runs all tests                                                 |
| `npm run demo`        | Shows Alice sending Bob an encrypted message                   |
| `npm run demo:server` | Runs two clients through a real server and prints the database |
| `npm run lint`        | Runs ESLint and checks Prettier formatting                     |
| `npm run format`      | Formats every file with Prettier                               |
| `npm run build`       | Type-checks and then builds every workspace                    |

The server reads the optional environment variables `SERVER_PORT`, `HOST`,
`DATABASE_PATH` and `ALLOWED_ORIGINS` (comma-separated, by default `http://localhost:5173`).
