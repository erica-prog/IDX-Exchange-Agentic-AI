# Team deployment: the web chat on one AWS Lightsail server

For the 7-person team (decisions D120-D133, 2026-11-25). One server runs three containers:

```
 people ──HTTPS──► caddy ──► app (web chat: Node + Python) ──► mysql
                   sign-in      reachable only from caddy        reachable only from app, no internet
```

- **Sign-in**: one name and password per person (Caddy). The app trusts the name only from Caddy.
- **Limits**: 30 messages a minute and `IDX_WEB_DAILY_MESSAGES` (100) a day per person; OpenAI is used only
  for messages the rules cannot read (`IDX_LLM=fallback`, `gpt-4o-mini`), under a budget on the OpenAI project.
- **Data**: a copy of the working local database and search indexes (the April 2026 listings); the
  `email_outbox` rows are left out. Nothing is embedded again, so loading costs nothing at OpenAI.
- **Not here**: WhatsApp (OpenClaw) keeps running where it runs now.

Files: `compose.yaml`, `Caddyfile`, `*.env.example` (templates) in this folder; `scripts/deploy/` for the
scripts. Secrets (`mysql.env`, `app.env`), sign-ins (`users.caddy`), and the data copy (`seed/`) are
git-ignored and never go into the image.

## Before you start (your steps; some cost money)

1. **OpenAI**: create a separate project for this server, create an API key in it, set a monthly budget and an
   email alert on the project.
2. **Docker Hub**: create a **private** repository, e.g. `<you>/idx-exchange-web`, and an access token with
   read-only scope for the server.
3. **Lightsail**: create a Linux instance, Ubuntu 24.04 LTS, 2 GB memory. Attach a static IP. In its networking
   tab allow HTTPS (443) and HTTP (80, for the certificate); limit SSH (22) to your own IP address.
4. **Address**: a domain or subdomain with an A record pointing at the static IP, or no domain at all: use
   `<a-b-c-d>.sslip.io`, where a-b-c-d is the static IP with dashes (e.g. `3-15-20-7.sslip.io`).

## 1. Build and push the image (on your Mac, repository root)

```bash
docker login
```

```bash
docker buildx build --platform linux/amd64 -t <you>/idx-exchange-web:2026-11-25 --push .
```

Use a new tag (the date, or `git rev-parse --short HEAD`) for every release, so you can go back.

## 2. Copy your data (on your Mac, repository root)

```bash
scripts/deploy/export-data.sh
```

It writes `deploy/seed/` (about 35 MB): the database without the `email_outbox` rows, the search indexes, and
checksums.

## 3. Prepare the server (over SSH)

Install Docker Engine and the Compose plugin from Docker's own apt repository
(https://docs.docker.com/engine/install/ubuntu/), then let the `ubuntu` user run it and sign in again:

```bash
sudo usermod -aG docker ubuntu
```

Copy the deployment files and the data from your Mac (repository root; the folder layout is kept):

```bash
rsync -av --relative deploy/compose.yaml deploy/Caddyfile deploy/mysql.env.example deploy/app.env.example deploy/seed scripts/deploy ubuntu@<static-ip>:idx/
```

## 4. Settings and sign-ins (on the server, in `~/idx`)

```bash
cp deploy/mysql.env.example deploy/mysql.env && cp deploy/app.env.example deploy/app.env && chmod 600 deploy/*.env
```

Edit both files: a long random `MYSQL_PASSWORD` (`openssl rand -base64 30`), the `OPENAI_API_KEY` from the
OpenAI project, and email only if the team will email from the chat (then set `EMAIL_ALLOWED_RECIPIENTS`:
left empty, any address is allowed).

Optional, for the map in the web chat (D151-D153 of the chat UX refresh): add `GOOGLE_MAPS_BROWSER_KEY` and
`GOOGLE_MAPS_MAP_ID` to `deploy/app.env`. Create them in a Google Cloud project with billing and a budget alert: a
**browser** key restricted to the Maps JavaScript API and to your site's address (`https://<your-domain>/*`), and a
Map ID for vector maps (price pins need it). Without them the chat offers "Open in Google Maps" links instead. The
map loads only after someone clicks "Show map".

Then the image and the address. `deploy/.env` holds these two names only (nothing secret); Compose reads it:

```bash
printf 'IDX_IMAGE=<you>/idx-exchange-web:2026-11-25\nIDX_SITE_ADDRESS=<your-domain-or-a-b-c-d.sslip.io>\n' > deploy/.env
```

One sign-in per person (it asks for the password twice and never shows it):

```bash
scripts/deploy/add-user.sh ana
```

## 5. Load the data and start

```bash
docker login -u <you>
```

```bash
docker compose -f deploy/compose.yaml pull app
```

```bash
scripts/deploy/load-data.sh
```

It checks the copy, loads it, and prints the counts (100 active listings, 74,000 sales). Then:

```bash
docker compose -f deploy/compose.yaml up -d --wait
```

Open `https://<address>`: the browser asks for the name and password. Try `homes in Roseville`, `show me`,
`#1`, and `How is the market in Pasadena?`. Then take a Lightsail snapshot of the instance.

## Everyday tasks (on the server, in `~/idx`)

| Task | Command |
| --- | --- |
| Add a person, or change a password | `scripts/deploy/add-user.sh <name>` then `docker compose -f deploy/compose.yaml restart caddy` |
| Remove a person | delete their line from `deploy/users.caddy` (edit it in place), then restart caddy as above |
| Change the daily limit or the model mode | edit `deploy/app.env`, then `docker compose -f deploy/compose.yaml up -d app` |
| Release a new version | build and push a new tag (step 1), set it in `deploy/.env`, then `docker compose -f deploy/compose.yaml pull app` and `docker compose -f deploy/compose.yaml up -d app` |
| Go back a version | put the previous tag in `deploy/.env` and run the same two commands |
| See what the app is doing | `docker compose -f deploy/compose.yaml logs --tail 100 app` |
| See OpenAI spending | the OpenAI project's usage page |

Chats and the turn log are kept in Docker volumes, so restarts and new versions keep them. The daily message
counts start again when the app restarts.

## Start over (deletes the database, chats and logs)

Only when you mean it: `docker compose -f deploy/compose.yaml down -v`, then step 5 again.

## Rehearse on your Mac first (optional)

Same files, with `localhost` as the address (Caddy's own certificate: the browser warns once). Create
`deploy/mysql.env`, `deploy/app.env` and `deploy/users.caddy` as in step 4, then:

```bash
docker compose -f deploy/compose.yaml build app
```

```bash
scripts/deploy/load-data.sh
```

```bash
docker compose -f deploy/compose.yaml up -d --wait
```

Finish with `docker compose -f deploy/compose.yaml down -v` and delete those three files.
