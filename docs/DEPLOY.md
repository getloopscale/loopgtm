# Deploy

LoopGTM runs on one Linux server with Docker: the app, Postgres, SearXNG and Caddy, from
`ops/deploy/compose.yaml`. Caddy is the only service that publishes ports (80 and 443) and gets the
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
LOOPGTM_PANEL_TOKEN=      # openssl rand -hex 32
LOOPGTM_PANEL_SECRET=     # openssl rand -hex 32
```

Add the integration keys from `docs/ACCOUNTS.md` to the same file. `DATABASE_URL` and
`LOOPZERO_SEARCH` are set by the compose file and must not be in `.env`. Then:

```bash
docker compose up -d --build
```

The app applies the database migrations each time it starts. Every OAuth app in `docs/ACCOUNTS.md`
needs the callback on the new domain, for example `https://gtm.example.com/api/connect/x/callback`.

## What survives a new image

Named volumes keep the data: `pgdata` (the database), `auth` (the ChatGPT login, so it is not asked
again after a restart), `sessions` (chat history) and `images`. `docker compose down` keeps them;
`down -v` deletes them.

## Backup

The volumes are the state. A daily dump of the database is enough to rebuild it:

```bash
docker compose exec -T postgres pg_dump -U loopgtm loopgtm | gzip > loopgtm-$(date +%F).sql.gz
```
