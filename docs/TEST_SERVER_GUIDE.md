# A test server for calls

How to rent a small server, start AEGIS on it, and try calls between real phones. For a server that stays, read [DEPLOYMENT.md](DEPLOYMENT.md) instead.

> **This is for a test with invented accounts, for some days.** Nobody independent has reviewed the calls, so they stay off everywhere else. Do not invite people who need real protection, and delete the server afterwards.

**Status on 26 December 2026:** the same files ran in Docker on one computer, and a video call went through all of them. **The steps on a rented server have not been done by anyone yet.** Please note what differs.

## What you need

| What                       | Cost                                                           | Why                                                               |
| -------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------- |
| A small Linux server       | Roughly €6 a month plus tax, counted by the hour               | It runs the chat and the relay                                    |
| A name, such as a free one | Nothing at [Duck DNS](https://www.duckdns.org), or your domain | Browsers allow the microphone only with HTTPS, which needs a name |
| Two phones, better three   |                                                                | An iPhone, an Android phone, and one of them on mobile data       |

Renting, paying and accepting the terms is your part. The price is from other websites, not from the provider, so look at the order page.

### Which server

- 4 GB of memory, 2 processors, Ubuntu 24.04, near you
- **The public IPv4 address must belong to the server itself.** [Hetzner Cloud](https://www.hetzner.com/cloud) does that, and the steps below use its names. At AWS, Google Cloud, Azure and Oracle the server only has an inner address, and the relay does not start there with these files.

A server that is switched off still costs money. [It ends only when you delete it](https://docs.hetzner.com/cloud/billing/faq/).

## 1. Make a key for the server

On your computer, in PowerShell. Press Enter for the file name, and choose a passphrase. If it says that the file already exists, answer `n` and use that one.

```powershell
ssh-keygen -t ed25519
```

Show the public half, and copy the line. Never give away the file without `.pub`.

```powershell
Get-Content $HOME\.ssh\id_ed25519.pub
```

## 2. Rent the server

In the console of the provider:

1. Create a project, then a server. As the image, choose the app **Docker CE**, which is Ubuntu 24.04 with Docker.
2. Add the public key from step 1.
3. Keep the public IPv4 address switched on. IPv6 is not needed.
4. Create a **firewall** for it, with only these rules for incoming traffic:

| Port | Protocol    | From                     | For                                     |
| ---- | ----------- | ------------------------ | --------------------------------------- |
| 22   | TCP         | Your address, if you can | You                                     |
| 80   | TCP         | Everywhere               | The certificate                         |
| 443  | TCP and UDP | Everywhere               | The chat                                |
| 3478 | TCP and UDP | Everywhere               | The relay                               |
| 5349 | TCP         | Everywhere               | The relay with TLS, for strict networks |

Use the firewall of the provider, not `ufw` on the server: Docker goes around that one. The relay's other ports, 49160 to 49260, stay closed. Both sides of a call meet inside the relay, so nobody needs them from outside.

Write down the IPv4 address. Below it is `203.0.113.10`, which is only an example.

## 3. Give it a name

**Duck DNS:** sign in, choose a name, and enter the IPv4 address. Leave IPv6 empty. Names in front of yours, such as `relay.`, work by themselves.

**Your own domain:** make two A records with the IPv4 address, `chat.example.com` and `relay.chat.example.com`. Make no AAAA records.

Check both names. Each has to show your address:

```powershell
nslookup relay.my-name.duckdns.org 1.1.1.1
```

Do not go on before this works. Too many failed tries for a certificate lead to a block of some hours.

The name appears in public lists of certificates, so strangers can find the page, and anyone can create an account. Choose a name that does not point to you.

## 4. Copy the project

Copy it from your computer, so that the server gets exactly the version that you have here. In PowerShell, in the folder of the project. The first command packs everything that git knows or would accept. Your local database, `.env` and keys are not in it.

```powershell
cmd /c "git ls-files -co --exclude-standard | tar -czf %TEMP%\aegis.tgz -T -"
```

```powershell
scp $env:TEMP\aegis.tgz root@203.0.113.10:/root/
```

The first time, `scp` asks if you trust the server. Then log in:

```powershell
ssh root@203.0.113.10
```

**Everything in the steps 5 and 6 runs on the server**, not on your computer.

```sh
mkdir -p /srv/aegis && tar -xzf /root/aegis.tgz -C /srv/aegis && cd /srv/aegis
```

## 5. Settings and start

Put your own name and address into the first two lines, then run all of it. It creates the secret for the relay by itself, and nobody has to see it.

```sh
NAME=my-name.duckdns.org
ADDRESS=203.0.113.10

umask 077
cat > .env <<END
COMPOSE_FILE=compose.yaml:compose.https.yaml:compose.relay.yaml
DOMAIN=$NAME
RELAY_IP=$ADDRESS
RELAY_SECRET=$(openssl rand -hex 32)
END
umask 022
```

Start it. The first time takes some minutes.

```sh
docker compose up --build -d --wait
```

`compose.relay.yaml` switches calls on, starts the relay, and lets the proxy get a certificate for each of the two names.

Now open `https://my-name.duckdns.org` on your computer. If there is no page after a minute, see [below](#when-something-is-wrong).

## 6. The certificate for the relay

The relay needs a copy of its own certificate. It cannot read that of the chat.

```sh
mkdir -p relay-cert
docker compose exec -T proxy sh -c 'cat /data/caddy/certificates/*/relay.*/relay.*.crt' > relay-cert/cert.pem
docker compose exec -T proxy sh -c 'cat /data/caddy/certificates/*/relay.*/relay.*.key' > relay-cert/key.pem
chown 65534 relay-cert/key.pem && chmod 400 relay-cert/key.pem
docker compose restart relay
```

Check the relay. **"Healthy" from the start command says nothing about it,** only this does:

```sh
docker compose ps relay
docker compose logs relay | grep -iE "certificate|cannot"
```

It should say "Up", not "Restarting", and the newest lines "Certificate file found". Lines from before the restart, and one about a "pid file", do not matter. Then, on your computer, `TcpTestSucceeded` should be `True`:

```powershell
Test-NetConnection relay.my-name.duckdns.org -Port 5349
```

The copy ends with the certificate, after some weeks. If the server still runs then, do this step again.

## 7. Try the calls

Create an invented account on each phone, for example `test_iphone` and `test_android`. Add each other, compare the safety number, and send a message first. Use headphones when both phones are in one room, or they whistle.

| #   | Try                                                                                                  | It should                                                         | Result |
| --- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ------ |
| 1   | Voice call, both on the same Wi-Fi, for 5 minutes                                                    | Ask for the microphone after "Accept", then sound on both sides   |        |
| 2   | The same, with one phone on mobile data                                                              | Work the same                                                     |        |
| 3   | Turn on the camera during a call, on both phones. Phones have no button for a video call in the chat | Show both pictures the right way up, also after turning the phone |        |
| 4   | Switch the camera and the microphone off and on                                                      | Show it to the other side. The light of the camera goes out       |        |
| 5   | Switch Wi-Fi off during a call                                                                       | Say that it is connecting again, and go on after some seconds     |        |
| 6   | Refuse the microphone                                                                                | Explain it, and not hang                                          |        |
| 7   | Lock the phone, or change to another app, during a call                                              | Unknown, especially on the iPhone. Write down what happens        |        |
| 8   | Take a normal phone call during a call                                                               | Unknown. Write down what happens                                  |        |
| 9   | Connect Bluetooth headphones during a call                                                           | Unknown. Write down what happens                                  |        |
| 10  | Look at the phone after the call                                                                     | Show no sign of a used microphone or camera                       |        |
| 11  | Call with the phones in two homes                                                                    | Work the same                                                     |        |
| 12  | Call with VoiceOver on the iPhone, or TalkBack on Android                                            | Read out who is calling, and every button                         |        |

Write down the phone, its system version and the browser with every result. Safari has never been tried, so expect surprises there. The app rings only while the page is open.

## When something is wrong

| What you see                                   | Reason and fix                                                                                                         |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| No page, or a warning about the certificate    | `docker compose logs proxy`. Usually the name does not lead to the server yet, or port 80 is closed                    |
| `No such file` in step 6                       | The certificate is not there yet. Wait a minute, and look at `docker compose logs proxy`                               |
| No buttons for calls                           | They need an accepted contact, and a browser that can call. Reload the page once                                       |
| It rings, but never connects                   | `docker compose logs relay`. Compare `RELAY_IP` with the address, and check that port 3478 is open for UDP **and** TCP |
| The relay is "Restarting"                      | `docker compose logs relay` names the reason                                                                           |
| Its log says "Cannot assign requested address" | `RELAY_IP` is not an address of the server itself. `docker compose ps` still says "Up"                                 |
| `Set RELAY_IP to …` at the start               | You are not in `/srv/aegis`, or `.env` is incomplete                                                                   |

## A newer version

Do step 4 again, then `docker compose up --build -d --wait` in `/srv/aegis`. Accounts and `.env` stay.

## When you are done

1. Delete the server in the console, not only switch it off. Also delete its IPv4 address if it is listed separately.
2. Delete the name at Duck DNS, or the two records.
3. `Remove-Item $env:TEMP\aegis.tgz` on your computer.

The accounts and waiting messages are then gone. The chats on the phones stay until the data of the page is deleted there.

## What this setup does not protect

- **The chat and the relay share one server.** [The design](CALLING_THREAT_MODEL.md) wants them apart, because a fault in the relay could lead to the rest. For a test with invented accounts that is acceptable, for a real service it is not.
- **As a balance, this relay is stricter:** it may send to its own address and nowhere else. The longer list in [DEPLOYMENT.md](DEPLOYMENT.md#calls) is not needed here.
- The log of the relay stays on the disk of the server, 20 MB at most, and can hold network addresses. It goes when you delete the server.
- Whoever runs the server sees who writes to whom, who calls, when and for how long, and the addresses of both. They do not see or hear the content.
