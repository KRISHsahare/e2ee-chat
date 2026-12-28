# Deployment

How to run AEGIS for development and on a server, and how to back it up, update and watch it.

> **AEGIS has not been audited. Do not offer it to people who need real protection.** The steps for a server were
> checked as far as possible without one: see [what was tried](#what-was-tried).

## Two environments

|              | Development                                | Production                                             |
| ------------ | ------------------------------------------ | ------------------------------------------------------ |
| Start        | `npm ci`, then `npm run dev`               | `docker compose up --build -d`                         |
| Address      | <http://localhost:5173>                    | `https://<DOMAIN>`                                     |
| Web page     | Vite, which reloads after changes          | Built once, sent by the server                         |
| HTTPS        | Not needed on `localhost`                  | Caddy, which gets and renews the certificate by itself |
| Settings     | `apps/server/dev.env`                      | `.env`, copied from [`.env.example`](../.env.example)  |
| Data         | `apps/server/data`                         | The Docker volume `chat-data`                          |
| Login cookie | `session`                                  | `__Host-session`, only sent with HTTPS                 |
| Test users   | <http://localhost:5173/dev/two-users.html> | Does not exist                                         |

`docker compose up --build` without a `.env` file, or `npm run build` and `npm start`, run the production build on
<http://localhost:3001>. That is good for a demonstration on one computer.

## How the parts fit together

```mermaid
flowchart LR
  U["Browsers<br/>encrypt and decrypt"] -- "HTTPS and WSS, 443" --> P["proxy<br/>Caddy"]
  subgraph Server["One server with Docker Compose"]
    P -- "HTTP, inside only" --> C["chat<br/>Node.js: page, API, WebSocket"]
    C --> V[("chat-data<br/>SQLite and<br/>encrypted files")]
    P --> PV[("proxy-data<br/>certificates")]
    M["prometheus<br/>optional"] -- "own network" --> C
    M --> MV[("prometheus-data")]
    J["cron: deploy/backup.sh"] --> V
    J --> B[("backups/")]
  end
  B -. "copy it yourself" .-> O["Another place"]
```

One image holds the page and the server. They have the same address, which keeps the login cookie and the security policy strict and simple.
The [architecture](ARCHITECTURE.md#decisions) explains this, and why there is no PostgreSQL, Redis or S3.

## Set up a server

You need a Linux server with Docker, a domain that points to it, and ports 80 and 443 open.

1. Get the code: `git clone <address of the repository> aegis`, then `cd aegis`.
2. `cp .env.example .env`, and set `DOMAIN` in it.
3. `docker compose up --build -d --wait`
4. Open `https://<DOMAIN>` and create an account. `docker compose ps` should say "healthy".
5. Set up [backups](#backups).

There is no password or API key to set. The server creates login tokens and challenges by itself, and stores only hashes of the tokens. The only
secret key outside the browsers is that of the certificate, which Caddy keeps in `proxy-data`.

If a company network or antivirus program replaces HTTPS certificates, set `NODE_EXTRA_CA_CERTS` to the file with its certificate, and
`BUILDX_BAKE_ENTITLEMENTS_FS=0`, so that the build can download packages.

### Another proxy

Any proxy will do, such as Nginx with Certbot. It has to:

- Pass on WebSocket connections at `/ws`
- Allow request bodies of 25 MB for `/api/files/`
- Set `X-Forwarded-For` to the address it sees, not to what the client claims
- Write no access log, or a short one. It would hold the addresses of all users

Set `ALLOWED_ORIGINS` to the public address, such as `https://chat.example`, and `TRUSTED_PROXIES` to the address of the proxy.

## Settings

All are optional environment variables. A wrong value stops the start with a message that names it.

| Name              | Default                                                   | Meaning                                                                              |
| ----------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `SERVER_PORT`     | `3001`                                                    |                                                                                      |
| `HOST`            | `127.0.0.1`, in Docker `0.0.0.0`                          | The address it listens on                                                            |
| `ALLOWED_ORIGINS` | `http://localhost:5173`, `http://localhost:<SERVER_PORT>` | Separated by commas, all HTTP or all HTTPS                                           |
| `TRUSTED_PROXIES` | None                                                      | Addresses of your own proxies, so that limits work behind them                       |
| `MESSAGE_DAYS`    | `30`                                                      | When waiting messages and files are deleted, from 1 to 30                            |
| `DATABASE_PATH`   | `apps/server/data/chat.db`, in Docker `/data/chat.db`     |                                                                                      |
| `MAX_DATABASE_MB` | `1024`                                                    | Above it, new messages and accounts are refused                                      |
| `FILES_PATH`      | `files`, beside the database                              | The folder for encrypted files                                                       |
| `MAX_FILES_MB`    | `4096`                                                    | Above it, uploads are refused                                                        |
| `OFFLINE_PAGES`   | `on`                                                      | `off` removes the [kept page](#removing-the-kept-page)                               |
| `LARGE_GROUPS`    | `off`                                                     | `on` lets users make groups of up to 50 people ([report](GROUP_MIGRATION_REPORT.md)) |
| `PUSH`            | `off`                                                     | `on` lets users ask for [pushes](#push-notifications)                                |
| `PUSH_CONTACT`    | None                                                      | An address for the push services, `https://` or `mailto:`                            |
| `CALLS`           | `off`                                                     | `on` allows calls. Needs the next two, see [Calls](#calls)                           |
| `RELAY_URLS`      | None                                                      | Addresses of the relay, separated by commas                                          |
| `RELAY_SECRET`    | None                                                      | At least 32 characters, the same as in the relay                                     |
| `METRICS_PORT`    | Off                                                       | Numbers for Prometheus                                                               |
| `METRICS_HOST`    | `127.0.0.1`                                               | The address for these numbers. Never make it public                                  |

With Docker, set `DOMAIN`, `MESSAGE_DAYS`, `MAX_DATABASE_MB`, `MAX_FILES_MB`, `OFFLINE_PAGES`, `LARGE_GROUPS`, the two for pushes and the three for calls in `.env`. The compose files set the others. `RELAY_IP` is only for `compose.relay.yaml`.

### Push notifications

Read [what others learn](PUSH_NOTIFICATION_SECURITY.md) first. It also concerns users who never turn them on.

- **Set `PUSH=on` and `PUSH_CONTACT`,** then restart. The push services of Google, Mozilla, Apple and Microsoft see the contact, so take one for the server and not a private address.
- **The server has to reach these services** on port 443: `fcm.googleapis.com`, `updates.push.services.mozilla.com`, `web.push.apple.com` and `*.notify.windows.com`. It contacts nothing else.
- **There is nothing to generate.** The server makes its key at the first start, and keeps it in the database.
- **`PUSH=off` deletes every address.** `OFFLINE_PAGES=off` does the same, because one program in the browser does both.
- The events `push_sent`, `push_failed` and `push_expired` are in the log and the metrics, without saying whose.
- **Make a backup before the first start of this version.** It changes the database from 7 to 8, and older servers cannot open it afterwards.

### Calls

**To try calls on real phones,** follow [TEST_SERVER_GUIDE.md](TEST_SERVER_GUIDE.md). It has ready files for one server that exists for some days.

**Leave them off.** Nobody independent has reviewed them. Settings like these were tried with coturn 4.19.2 in Docker on one computer, over UDP, TCP and TLS. The limits, the rules for addresses and a video call were tried again on 26 December 2026. **A public server and a firewall were not tried.**

1. Set up [coturn](https://github.com/coturn/coturn) on a machine or network that cannot reach the database or other internal services, and keep it updated. A firewall is the safe limit, because the relay's own list of forbidden addresses had faults in 2026.
2. Its settings:

   ```ini
   listening-port=3478
   tls-listening-port=5349
   listening-ip=<public IPv4 address of the relay>
   relay-ip=<the same>
   min-port=49160
   max-port=49260
   realm=relay.example
   cert=/etc/coturn/cert.pem
   pkey=/etc/coturn/key.pem
   fingerprint
   use-auth-secret
   static-auth-secret=<at least 32 random characters>
   no-multicast-peers
   no-rfc5780
   no-software-attribute
   user-quota=30
   total-quota=100
   max-bps=250000
   denied-peer-ip=0.0.0.0-255.255.255.255
   denied-peer-ip=::1-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff
   allowed-peer-ip=<public IPv4 address of the relay>
   ```

   **The relay may send to its own address and nowhere else,** because both sides of a call always use this relay. So nobody can use it to reach something else, not even with an address that they invent. With several relays, each needs the addresses of the others as well. These rules are not about the people who call: they reach the relay from any address.

   **The line for IPv6 is needed.** The one for IPv4 does not cover it, and a relay that also has an IPv6 address would send to any public one.

   `user-quota` counts for one account, for up to 6 hours. A call takes up to three places at the relay, one for each address in `RELAY_URLS`, and after a change of network the old ones stay for some minutes.

   `max-bps` is in bytes a second, for each place and direction. 250000 are 2 Mbit/s, and a video call needs up to about 1.3. `total-quota` should not be larger than the number of ports, here 101. For more calls, raise both.

3. Set up the firewall of the relay. It has to hold also when coturn has a fault:

   | Direction | Allow                                                                                          | Everything else                                            |
   | --------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
   | In        | Port 3478 for UDP and TCP, and 5349 for TCP, from anywhere. Your own access for administration | Refuse, also for IPv6                                      |
   | Out       | Answers to connections from outside. DNS, time and updates, only to the servers that you use   | Refuse, above all private networks and `169.254.169.254`   |
   | Inside    | UDP from the relay to its own address, from port 49160 to 49260                                | Refuse, so that it reaches no other service on the machine |

   The relay's range of UDP ports does not have to be open from outside, because both sides meet inside the relay.

4. Here, set `CALLS=on`, `RELAY_URLS=turn:relay.example:3478,turns:relay.example:5349?transport=tcp` and `RELAY_SECRET`.
5. Before that, ask old pages to reload ([below](#asking-old-pages-to-reload)). Older apps show "not supported" for every call message.

**Watch the relay.** With `prometheus` and `prometheus-address=127.0.0.1` (or an address that only your monitoring reaches), coturn shows its numbers on port 9641. Never open it to the internet, and leave `prometheus-username-labels` off. These say the most:

| Number                                          | Look when                                                                              |
| ----------------------------------------------- | -------------------------------------------------------------------------------------- |
| `turn_total_allocations`                        | It stays above 80 of 100 places: too many calls, or someone uses them up               |
| `turn_total_traffic_sentb` and `..._peer_sentb` | They grow while hardly anyone calls                                                    |
| `turn_auth_credential_failures`                 | It jumps: someone tries logins, or the two secrets differ                              |
| `relay_login` in the log of the chat server     | Many more than calls. It names nobody, so it shows that something is wrong but not who |

If the relay is misused, change `RELAY_SECRET` on both sides and restart both. That ends all calls, and all logins stop working.

The server does not start with calls and several devices both on, because a call reaches one device only. With `CALLS=off`, the buttons are gone after a reload, and nothing else has to be undone.

## Database and migrations

The server creates the database and brings it up to date when it starts. `PRAGMA user_version` counts the steps, and all missing ones run in one
transaction: either all succeed, or nothing changes. Versions after 1.0.0 refuse a database from a newer version. **1.0.0 does not check, and starts with it anyway.** So going back to an older version always needs a backup.

A new step goes at the end of `MIGRATIONS` in [database.ts](../apps/server/src/database.ts). Never change an old one.

Files are stored in a folder. The browser encrypts them before the upload, so this is storage of ciphertext, and the server has no key.

## Backups

A backup holds accounts, public keys, blocks, waiting messages and encrypted files. The server can keep running meanwhile.

**It holds no message text, but all the metadata:** usernames, and who has a message waiting from whom. It is not encrypted. Keep it where only you can read it,
or encrypt it with a tool you trust before you copy it elsewhere.

### Every night

[`deploy/backup.sh`](../deploy/backup.sh) writes a new folder to `backups/`, checks it, and then deletes those older than 14 days, and what an interrupted backup has left after a day. The container runs as user 1000, so prepare the
folder once:

```sh
mkdir backups && sudo chown 1000 backups && sudo chmod 700 backups
```

Then add this line with `sudo crontab -e`:

```
0 3 * * * sh /srv/aegis/deploy/backup.sh >> /var/log/aegis-backup.log 2>&1
```

A backup on the same disk does not help when the disk breaks. Copy it to another place.

### By hand

```sh
docker compose run --rm --no-deps -v "$PWD/backups:/backup" chat \
  node apps/server/dist/backup-command.js create /backup/before-update
```

Use `check` instead of `create` to test an old one. Without Docker, after `npm run build`:
`npm run backup -w @e2ee-chat/server -- create <full path of a new folder>`.

### Going back to a backup

```sh
docker compose stop chat
docker compose run --rm --no-deps -v "$PWD/backups:/backup" chat \
  node apps/server/dist/backup-command.js restore /backup/<name>
docker compose up -d --wait
```

The command checks the backup first, also against the list of SHA-256 hashes in `checksums.txt`. `sha256sum -c checksums.txt` does the same without AEGIS. Backups made before there was such a list are still accepted, but a changed byte in them is not noticed. The list finds damage, not an attacker, who could write a new one. It keeps the current data beside the new, with `.before-restore-<time>` in the name. Delete that when all is well, because it takes
space and holds metadata.

It copies everything before it moves anything, so there must be free space for a second copy of all data. If it says `Nothing was changed`, the old data is still in place, and
you can start the server again. If it says `Do not start the server`, follow the message first: without its database, the server would delete the files it does not know.

What users notice:

- Everyone is logged out. The app logs in again by itself.
- Chats go on, also those that continued after the backup. The history is in the browsers, not on the server.
- **An account created after the backup is gone.** Its browser cannot log in, and anyone can take the name. Its contacts are warned if other keys appear under it.
- **An account deleted after the backup is back,** and so are blocks that were lifted. A newer block is missing on the server. The app of the person who blocked still hides
  the messages, but to have the server refuse them again, they have to unblock and block once more.
- A message that was waiting then can arrive again. The app ignores it. One sent afterwards that nobody had collected is lost. The
  sender still sees "Sent", never "Delivered".

## Updates

1. Make a backup by hand, as above.
2. `git pull`
3. `docker compose up --build -d --wait`

This builds the image on your server. Once there is a signed release, you can run its image instead: [check it](ARTIFACT_VERIFICATION.md), then start it by its digest with
`compose.release.yaml`. Not every version can be taken back: read [going back](RELEASE_PROCESS.md#going-back) before the update.

Users lose the connection for some seconds, and their apps connect again and send what waits. If the update fails, check out the version from before and go back to the
backup. That repairs the server only: a browser that has opened 2.0 shows an empty page with 1.0.0, until 2.0 is back.

### Asking old pages to reload

A page that stays open for days keeps running the old app. Each page sends its version (`APP_VERSION` in `apps/web/src/client/connection.ts`), and the server closes it if that is lower than `oldestApp` in `apps/server/src/config.ts`. The page then shows "There is a new
version of the app" with a button. Nothing that waits is lost, on either side.

- **`oldestApp` is 0 today,** so every page is served. Raise `APP_VERSION` when a page of the version before could not handle what others send, and `oldestApp` when such pages must no longer be served. A test fails if the server asks for a version that does not exist.
- **Release this first and wait.** Pages from before this rule send no version and do not know the answer. If `oldestApp` is 1, they show "Offline" until someone reloads them. They lose nothing either.
- Messages wait for 30 days. Whoever does not reload for that long loses them.

### Removing the kept page

Browsers with an account keep the files of the page, so that AEGIS opens without a connection. The program for that, `/sw.js`, stays on the devices, also when a later version no longer has it.

- **If it has a fault, set `OFFLINE_PAGES=off` and restart the server.** Each browser then gets a small program that deletes the kept files and itself, the next time AEGIS is opened there with a connection. Accounts and chats stay.
- Leave it off until the fault is repaired. Then set it to `on` again.
- **Never go back to a version without this setting** while browsers still have the program. They would keep the last page, and nobody could take it back.
- **Never send `Clear-Site-Data`** with `"storage"`. It would delete the keys and chats of everyone.
- A proxy must not keep `/sw.js`. The server sends `no-cache` for it.

```mermaid
flowchart LR
  A["Pull request"] --> B["Checks: lint, types,<br/>unit and browser tests"]
  A --> C["Docker: build, start,<br/>backup and restore,<br/>metrics, image scan"]
  A --> D["Firefox and WebKit"]
  A --> E["Audit, secrets,<br/>code scanning"]
  B & C & D & E --> F["Merge to main"]
  F --> G["You update the server"]
```

GitHub Actions does all but the last step. Nothing is deployed by itself, because no server exists yet and a pipeline would need access to it.

## Monitoring

**Health.** `GET /health` answers `200` while the database can be read and at least 1 MB of disk space is left. The alert `DiskAlmostFull` comes much earlier. Docker asks every 30 seconds, and `docker compose ps` shows the result.

**Logs.** `docker compose logs chat` shows one JSON object per line. Docker keeps 50 MB at most. Each has the time and the kind of event, never a username, address, key,
token or text. For an error it has the kind and the place in the code, but not the message, because that could contain data.

**Numbers.** Add `:compose.monitoring.yaml` to `COMPOSE_FILE` in `.env` and start again. Prometheus then keeps 30 days, at port 9090 of the server itself. To see it
from your computer, use `ssh -L 9090:localhost:9090 <server>` and open <http://localhost:9090>.

| Metric                                                     | Meaning                                                    |
| ---------------------------------------------------------- | ---------------------------------------------------------- |
| `chat_users`, `chat_users_online`, `chat_connections`      | Accounts, and who is connected                             |
| `chat_waiting_messages`, `chat_oldest_message_seconds`     | The queue                                                  |
| `chat_database_bytes`, `chat_database_limit_bytes`         | Size of the database, and the limit                        |
| `chat_files`, `chat_files_bytes`, `chat_files_limit_bytes` | The same for files                                         |
| `chat_disk_free_bytes`                                     | Free space on the disk with the files                      |
| `chat_message_seconds`                                     | How long it takes to store one message, as a histogram     |
| `chat_http_request_seconds`                                | How long API requests take, without files                  |
| `chat_event_loop_delay_max_seconds`                        | The longest time in which the server could do nothing else |
| `chat_memory_bytes`, `chat_start_time_seconds`             | Memory, and when it started                                |
| `chat_events_total`, `chat_http_responses_total`           | Counters for each event and status code                    |

[`deploy/alerts.yml`](../deploy/alerts.yml) has rules for a server that is down, errors, slow writes, full storage and many failed logins. **Prometheus only shows them.** To get
a message, connect an Alertmanager.

Errors in browsers are not reported to the server. That would tell it more about users, and an error could contain text.

## When something is wrong

| What you see                          | Reason and fix                                                                               |
| ------------------------------------- | -------------------------------------------------------------------------------------------- |
| `server_failed` right after the start | The message says which setting is wrong, or that the database is from a newer version        |
| The page loads, but signing up fails  | `ALLOWED_ORIGINS` is not the address in the browser                                          |
| "Too many requests" for everyone      | `TRUSTED_PROXIES` is not the address of the proxy, so all users share one limit              |
| Users see that the server is full     | `chat_database_bytes` or `chat_files_bytes` reached the limit. Raise it if the disk has room |
| No certificate                        | `docker compose logs proxy`. Usually the domain does not point here, or port 80 is closed    |
| `metrics_failed` in the log           | The numbers could not be read, usually because of a locked database. The server goes on      |
| `503 busy`                            | Another program holds the database, for example a tool that opened the file                  |

## What was tried

On 23 and 24 December 2026, on one Windows computer with Docker Desktop:

- **Tried with Docker:** building the image, and the production setup from `.env.example` with HTTPS and monitoring. Chrome used it through Caddy over HTTPS and WSS. `backup.sh` ran while two people
  were chatting, and their chat went on after going back to that backup. The server came back by itself after its process was killed. Prometheus loaded all rules, and the alert for a
  server that is down fired. Someone who invents addresses did not escape the login limit. The Docker steps of CI passed when run by hand, except the scan of the image.
- **Tried without Docker:** a clean install and build with the same steps as in the `Dockerfile`, and a start with only the production packages.
- **Not tried:** a real domain with a certificate from Let's Encrypt (Caddy made its own for the test), a real Linux server, cron, and the scan of the image.

**Status on 25 December 2026:** the scan of the image now runs in CI and passes. The other three are still open.

**On 27 December 2026** the whole setup was tried again on one computer, also with the update from 1.0.0, a full disk and the way back: see the [validation report](REAL_WORLD_VALIDATION_REPORT.md). The same three are still open.
