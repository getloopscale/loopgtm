# Deploy

LoopGTM runs on one Linux server with Docker: the app, Postgres, SearXNG, loopmem (the bots'
memory, with a Postgres of its own) and Caddy, from `ops/deploy/compose.yaml`. Caddy is the only service that publishes ports (80 and 443) and gets the
HTTPS certificate on its own.

## The server

Any VPS with 2 vCPU and 4 GB of RAM or more. On a fresh Ubuntu:

1. Install Docker from [Docker's apt repository](https://docs.docker.com/engine/install/ubuntu/).
2. Allow only SSH, HTTP and HTTPS in the firewall (`ufw allow 22,80,443/tcp`), and turn off password
   login for SSH.
3. Point the domain at the server with an A record. If the DNS is on Cloudflare, create it unproxied,
   wait for the first certificate, then turn the proxy on with the zone's SSL mode on Full (strict).

## The app

Clone the repository on the server, then in `ops/deploy` create `.env` with mode 0600:

```bash
LOOPGTM_DOMAIN=gtm.example.com
POSTGRES_PASSWORD=        # openssl rand -hex 24
SEARXNG_SECRET=           # openssl rand -hex 32
LOOPGTM_PANEL_SECRET=     # openssl rand -hex 32
LOOPMEM_API_KEY=          # openssl rand -hex 32
LOOPMEM_DB_SUPERUSER_PASSWORD=   # openssl rand -hex 24, and the same for the three below
LOOPMEM_OWNER_PASSWORD=
LOOPMEM_APP_PASSWORD=
LOOPMEM_WORKER_PASSWORD=
```

Add the GitHub or Google sign in and the integration keys from `docs/ACCOUNTS.md` to the same file;
without one of them nobody can enter the panel. `DATABASE_URL`, `LOOPZERO_SEARCH` and
`LOOPMEM_URL` are set by the compose file and must not be in `.env`.

loopmem's image is built on the server from a release tag, since the server pulls from no private
registry. From a machine with a clone of getloopscale/loop-mem and SSH access to the server:

```bash
LOOPMEM_SRC=~/src/loopmem ops/deploy/loopmem-image.sh 0.61.0 <ssh-host>
```

`LOOPMEM_VERSION` in `.env` picks another built version. Then, on the server:

```bash
docker compose up -d --build
```

The app applies the database migrations each time it starts. Every OAuth app in `docs/ACCOUNTS.md`
needs the callback on the new domain, for example `https://gtm.example.com/api/connect/x/callback`.

## What survives a new image

Named volumes keep the data: `pgdata` (the database), `auth` (the ChatGPT login, so it is not asked
again after a restart), `sessions` (chat history), `images`, `videos`, `loopmem-pgdata` (the bots'
memory), `browser-profiles` (the bots' Chrome profiles) and `loopmem-models` (the embedding model loopmem downloads on its first start). `docker compose down`
keeps them; `down -v` deletes them.

The `renderer` service makes the short videos of module 18 (`docs/adr/0001-short-video-rendering.md`).
It has no setting of its own: it answers only on the compose network and writes into the `videos`
volume it shares with the app. A render takes about 30 seconds per aspect ratio on a 2 CPU server.

## The GitHub App

Articles and code fixes reach each project's repository through the LoopGTM GitHub App
(`docs/ACCOUNTS.md`). Its private key stays on the server: the compose file mounts
`ops/deploy/secrets` read-only at `/run/secrets/loopgtm`, and `.dockerignore` keeps it out of the
image. The app runs as the `node` user (uid 1000), which must be able to read it:

```bash
mkdir -p ops/deploy/secrets && chmod 700 ops/deploy/secrets
cp loopgtm.private-key.pem ops/deploy/secrets/github-app.pem
sudo chown 1000:1000 ops/deploy/secrets ops/deploy/secrets/github-app.pem
chmod 400 ops/deploy/secrets/github-app.pem
```

Then in `ops/deploy/.env`:

```bash
GITHUB_APP_ID=
GITHUB_APP_SLUG=
GITHUB_APP_PRIVATE_KEY_FILE=/run/secrets/loopgtm/github-app.pem
```

`SITE_GITHUB_REPO` and `SITE_GITHUB_BASE` are no longer read, and `GITHUB_TOKEN` is used for
articles and code fixes only when no App is set.

### Connecting the LoopScale project once

Each project publishes to the repository connected to it, and a project without one publishes
nowhere. The release that brought per-project repositories leaves every existing project
unconnected, so right after deploying it, connect the LoopScale project to the site it published to
before, with the checks Setup runs (the App installed on the repository, the base branch present):

1. Install the App on `getloopscale/website` from `https://github.com/apps/<slug>/installations/new`.
2. Deploy, so the migration adds the repository columns.
3. On the server, in `ops/deploy`:

```bash
docker compose exec app npx tsx scripts/set-project-repo.ts --project LoopScale --repo getloopscale/website --base workspace
```

It prints the project and the repository it now publishes to, or the reason it refused. `--project`
takes the project's id or its exact name. Until it runs, a blog card of that project fails with
"has no GitHub repository connected", so run it right after the deploy. Setup shows the same
connection under Repository and can change it later.

## The bots' browser

The `browser` service (`ops/browser`) is the bots' own Chrome. It runs one at a time, with a profile
per bot in the `browser-profiles` volume, so a bot signed in to a site stays signed in. Every bot
has `browser` on its tools unless the owner turns it off on the bot's Computer tab. The bot turns it
on for a goal without asking, reads pages and fills fields, and asks the owner when it meets a sign
in, a captcha or a code. The owner watches it on the Computer tab, or side by side with the
conversation, and takes over keyboard and mouse there. Giving the browser back side by side tells a
bot that was waiting to carry on.

- Two limits hold. The bot never types into a password field: the tool refuses, and the owner signs
  in through the screen. Before a click or an Enter that publishes, sends, buys or deletes, the bot
  asks the owner in the chat. That second limit is an instruction to the model, written into the
  browser tools, not a check the app makes on the click.

- While the bot drives, Chrome has its DevTools port open to the app and the screen only shows.
  While the owner holds it, the DevTools port is closed and the screen takes input. Signing in is
  done in that mode, so no password passes through the app or the model.
- Caddy serves the screen at `/computer/` and asks `GET /api/computer/viewer-access` first: the
  owner's session and a Chrome that is on, or no frame.
- The service, the app and Caddy share the `browser` network, which nothing else joins. The
  renderer, which opens other people's sites, cannot reach the DevTools port.
- `ops/browser/seccomp-chrome.json` is Docker's default seccomp profile with `clone`, `unshare`
  and `setns` allowed, which Chrome's sandbox needs. The container gets no added capability.
  `ops/browser/smoke.sh` checks the modes, the screen and the capabilities against a running
  container.
- Chrome closes after 15 minutes without use. A bot's profile holds its sessions in a form anyone
  who reads the volume can use; the database backup leaves it out on purpose. A lost profile
  means signing the bot in again.

## Backup

The volumes are the state. A dump of the two databases is enough to rebuild it, and `backup.sh`
writes both side by side. Run it before every deploy and daily:

```bash
./backup.sh /root/backups before-<revision>
```

loopmem's database is created on the first start of `loopmem-db` by `ops/loopmem/init-roles.sh`:
the owner role runs the migrations and the service answers as `loopmem_app`, since loopmem refuses
to serve as a role that row level security does not bind. To restore a dump, load it as the
superuser into an empty `loopmem` database owned by `loopmem`.

## loopmem

The bots' memory answers on the compose network only, with `LOOPMEM_API_KEY`. Each bot keeps there
the instructions the owner asked it to keep, read before every turn, and what LoopMem's extraction
kept of the owner's messages, recalled when a question matches. The owner's messages are those of
the app, the private Telegram chat, a Telegram group from `TELEGRAM_OWNER_ID` and Slack from
`SLACK_OWNER_USER_ID`; each goes through a `remember-owner-message` job, so the answer never waits
for the extraction. Without `LOOPMEM_URL` the bots run with no memory. It embeds on the
server with MiniLM and calls Gemini through its OpenAI-compatible endpoint with the app's
`GEMINI_API_KEY` (`LOOPMEM_CHAT_MODEL` picks the model). On a new `loopmem-models` volume it downloads
the embedding model first and answers 500 until `GET /v1/health` answers 200. Its `reflect` does not
work with Gemini yet (getloopscale/loop-mem#368); the bots do not call it.

## Use it from Claude Code

The CMO chat answers over MCP at `/api/agents/chat/mcp`, with its tools: read the documents, the
crawl, the audit and GEO, list the approval queue, and start any agent's task. None of them
publishes: a draft written from there waits in the approval queue like any other.

Set `LOOPGTM_MCP_TOKEN` (at least 32 characters, `openssl rand -hex 32`) in the server's `.env` and
in the shell that starts Claude Code, then add the server with the token left as a variable:

```json
{
  "mcpServers": {
    "loopgtm": {
      "type": "http",
      "url": "https://gtm.example.com/api/agents/chat/mcp",
      "headers": {
        "Authorization": "Bearer ${LOOPGTM_MCP_TOKEN}",
        "X-LoopZero-Action": "1"
      }
    }
  }
}
```

The token opens the MCP endpoints only; the panel still asks for its own.
