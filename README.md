<p align="center">
  <img src="./assets/bots/team.svg" alt="The seven LoopGTM bots: Compass, Atlas, Scout, Quill, Pixel, Relay and Gauge." width="100%">
</p>

<h1 align="center">The open source AI CMO.</h1>

<p align="center">
  Seven AI bots read your site, write the strategy and do your SEO, AI search, content and weekly reports.<br>
  Talk to them in Slack and Telegram. Nothing ships without your OK.
</p>

<p align="center">
  <a href="https://www.getloopscale.com/loopgtm/?utm_source=github&utm_medium=readme&utm_campaign=loopgtm"><strong>Website</strong></a> ·
  <a href="#what-it-does"><strong>What it does</strong></a> ·
  <a href="#meet-the-team"><strong>Meet the team</strong></a> ·
  <a href="#what-it-replaces-today"><strong>What it replaces</strong></a> ·
  <a href="#run-it"><strong>Run it</strong></a> ·
  <a href="#deploy"><strong>Deploy</strong></a>
</p>

<p align="center">
  <a href="./LICENSE"><img alt="License" src="https://img.shields.io/badge/license-MIT-C4E34F?style=flat-square&labelColor=111415"></a>
  <a href="https://github.com/getloopscale/loopgtm/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/getloopscale/loopgtm?style=flat-square&color=C4E34F&labelColor=111415&label=version"></a>
  <a href="https://github.com/getloopscale/loopzero"><img alt="Built with LoopZero" src="https://img.shields.io/badge/built%20with-LoopZero-C4E34F?style=flat-square&labelColor=111415"></a>
</p>

<table>
  <tr>
    <td align="center"><strong>7</strong><br>bots on your team</td>
    <td align="center"><strong>26</strong><br>modules, each with its own test of done</td>
    <td align="center"><strong>Slack + Telegram</strong><br>talk to the team where you work</td>
    <td align="center"><strong>MIT</strong><br>open source, yours to run</td>
  </tr>
</table>

<p align="center">
  <a href="https://www.getloopscale.com/loopgtm/?utm_source=github&utm_medium=readme&utm_campaign=loopgtm#gauge"><img src="./assets/gauge-answer.jpg" width="300" alt="Gauge answering how sign ups changed over 8 weeks, with a sentence, a chart by channel and a link on every number. Opens the 30 second video."></a><br>
  <sub>Ask Gauge what each channel brought. <a href="https://www.getloopscale.com/loopgtm/?utm_source=github&utm_medium=readme&utm_campaign=loopgtm#gauge">Watch it answer (30 s)</a></sub>
</p>

LoopGTM runs [LoopScale](https://www.getloopscale.com/?utm_source=github&utm_medium=readme&utm_campaign=loopgtm)'s own go-to-market. It is open source so you can see what an agent team does
when it works for real, and run one for your own product.

## What it does

**Knows your market.** Add your site and LoopGTM crawls every page in the sitemap. From that crawl it
writes six strategy documents (product, marketing strategy with personas and a 30 day plan,
competitors, brand voice, content strategy and design guide), and every claim links the page or the
search result it came from.

**Gets you found.** Keyword research with monthly volume from the Google Ads Keyword Planner, your real
queries from Search Console, and the gaps between them. An SEO audit with a suggested fix for each
page. GEO tracking that asks ChatGPT and Gemini, with web search, whether they cite your site and
which competitors they cite instead. When a fix belongs in code, the coding agent opens the pull
request on your site's repository.

**Creates the work.** Articles in your brand voice, with sources and a generated cover. Daily drafts
for X and founder posts for LinkedIn. Short videos rendered from real screenshots of your product in
9:16, 1:1 and 16:9. Every image lands in a library you can reuse.

**Keeps you in control.** Every draft from every agent arrives in one approval queue, where you approve,
edit or skip it. A calendar shows what goes out and when, and dragging an item reschedules it.

**Measures what it brought.** One page with traffic from Search Console and Cloudflare Web Analytics,
sign ups by source and what each agent published that week. Ask a question and the answer comes
with a chart and a table, and every number opens the query that produced it.

## Meet the team

The team starts with seven bots, each with one job. Mention one in Slack or Telegram and it answers in the thread.

|                                                         | Bot         | Works on    | What it does                                                    |
| ------------------------------------------------------- | ----------- | ----------- | --------------------------------------------------------------- |
| <img src="./assets/bots/compass.svg" width="40" alt=""> | **Compass** | strategy    | Keeps the positioning, personas and content plan                |
| <img src="./assets/bots/atlas.svg" width="40" alt="">   | **Atlas**   | research    | Knows the site, its search rankings and its place in AI answers |
| <img src="./assets/bots/scout.svg" width="40" alt="">   | **Scout**   | trends      | Finds what your market is talking about this week               |
| <img src="./assets/bots/quill.svg" width="40" alt="">   | **Quill**   | content     | Writes the posts, replies and articles                          |
| <img src="./assets/bots/pixel.svg" width="40" alt="">   | **Pixel**   | visual      | Makes the images and short videos                               |
| <img src="./assets/bots/relay.svg" width="40" alt="">   | **Relay**   | publishing  | Watches the approval queue and the calendar                     |
| <img src="./assets/bots/gauge.svg" width="40" alt="">   | **Gauge**   | measurement | Measures what each channel brought                              |

The New bot window in the panel suggests eight more, each with its job already written, and adds one
in a click. They only draft too: what they write for the public waits in the approval queue.

| Bot        | Works on    | What it does                                                                         |
| ---------- | ----------- | ------------------------------------------------------------------------------------ |
| **Talon**  | content     | Plans, writes and grows your X account, and owns every launch on it                  |
| **Ledger** | content     | Plans, writes and grows the founder's LinkedIn: posts and profile, never prospecting |
| **Herald** | content     | Turns each release into posts for X and LinkedIn                                     |
| **Echo**   | content     | Drafts replies to Reddit threads on your topics                                      |
| **Lens**   | research    | Watches your competitors and tells you what changed                                  |
| **Beacon** | research    | Finds pages to fix from rankings and AI answers                                      |
| **Scope**  | strategy    | Finds creators on X and LinkedIn who reach your personas                             |
| **Tally**  | measurement | Sums up the numbers of the week                                                      |

They stay on between your messages:

- **Reports arrive on their own.** A routine sends the weekly numbers to your Slack channel and
  Telegram topic, with chart, table and a link to the panel, and stays quiet when nothing is new.
- **They remember.** An instruction you gave still holds thirty messages later, because each agent
  keeps notes in its own [LoopMem](https://www.getloopscale.com/products/?utm_source=github&utm_medium=readme&utm_campaign=loopgtm) memory.
- **They ask first.** A task that touches the real world, such as a new crawl, waits for your tap on
  Approve in Slack or Telegram.
- **They keep their word.** Ask for a reminder and the agent speaks in the channel on the day you set.
- **They answer once.** Three messages in a row get one reply, and a deploy or a crash in the middle
  of an answer never sends it twice.

## What it replaces today

The goal is twelve tools and agencies. A promise is listed here only after it holds against
LoopScale's own site and accounts. Today, three hold:

| Instead of paying for | LoopGTM                                                            |
| --------------------- | ------------------------------------------------------------------ |
| Semrush               | finds keywords with real volume and the gaps on your site          |
| Ploy                  | audits your pages and opens the pull request with the fix          |
| Profound              | tracks whether ChatGPT and Gemini cite you, and what to fix if not |

The other nine are Ahrefs, Jasper, an SEO agency, Buffer, Typefully, Stan, Sideshift, a Reddit
agency and an ads agency. Each waits on modules that still have to pass against real accounts.

## Modules

Code comments and the changelog name the modules by number: 1 projects and crawl, 2 strategy
documents, 3 approval queue, 4 chat with the CMO, 5 calendar, 6 automations, 7 keyword research, 8
rank tracking, 9 SEO audit and speed, 10 GEO tracking, 11 writer and publishing, 12 code fixes, 13
social publishing, 14 X agent, 15 LinkedIn agent, 16 Reddit, 17 ads, 18 short video, 19
influencers, 20 analytics, 21 image library, 22 team and language, 23 usage ledger, 24 MCP, 25
deploy and 26 bots.

A module is done when it works against a real site and real accounts. A mock proves the code, not
the module.

## Decisions

- LoopGTM runs LoopScale's own go-to-market first. It is open source under MIT and not sold.
- Nothing is drafted for or posted on Hacker News, whose rules forbid generated text. It is only
  read, through the Algolia search API.
- No detail of a person who signed up for or uses LoopScale is sent to a data provider.
- No bot has a tool that publishes. What a bot writes for the public waits in the approval queue,
  which is a table of drafts because a scheduled run cannot wait for a person.
- No Google Analytics: it would set Google cookies on every visitor and need a consent banner.
  Traffic comes from Cloudflare Web Analytics and Search Console.
- Rank tracking reads Search Console only, so a keyword the site has no impressions for has no
  position. Backlinks are out of scope until a data source is chosen.
- Postgres only. Durable jobs, rescheduling, the cron lock and the approval store exist only there.

## Run it

You need Node 22.12 or newer and Docker.

```bash
npm install
cp .env.example .env    # the panel secret (openssl rand -hex 32) and a GitHub or Google sign in
docker compose up -d    # Postgres on localhost:54330
npm run db:migrate
npm run dev
```

Or paste this into Claude Code or Codex and let the agent run the steps:

```text
Clone https://github.com/getloopscale/loopgtm and run it on this machine by following its README, with LOOPGTM_DEMO_DATA=1 so I can try Gauge before I connect my analytics. Then walk me through the GitHub sign in and the ChatGPT connection.
```

Sign in with GitHub or Google ([`docs/ACCOUNTS.md`](./docs/ACCOUNTS.md) sets up the OAuth apps and
every other integration), connect the ChatGPT subscription the agents run on, and add your site.
[`.env.example`](./.env.example) describes every variable. [`AGENTS.md`](./AGENTS.md) has the commands and
conventions for changing the code.

To try the analyst and the charts before connecting Cloudflare or Google, set `LOOPGTM_DEMO_DATA=1`:
every project then shows the sample analytics of a made up shop, and each citation says so.

The agents use LoopZero's Codex device login, so there is no model API key. The credential is kept
with mode 0600 in `~/.loopgtm`, apart from `~/.loopzero`: a refresh token changes on every refresh,
so two apps that share one login sign each other out.

The integration tests run when `DATABASE_URL` is set. They write and delete rows, so give them a
database of their own:

```bash
docker compose exec postgres createdb -U loopgtm loopgtm_test
DATABASE_URL=postgres://loopgtm:loopgtm@127.0.0.1:54330/loopgtm_test npm test
```

## Deploy

One Linux server with Docker runs the app, Postgres, SearXNG, the video renderer, loopmem (the
bots' memory, with a Postgres of its own), the bots' browser and Caddy, from
`ops/deploy/compose.yaml`. Caddy is the only service that publishes ports, and it gets the HTTPS
certificate on its own.

1. Take a VPS with 2 vCPU and 4 GB of RAM or more. Install Docker from its apt repository, allow
   only SSH, HTTP and HTTPS (`ufw allow 22,80,443/tcp`) and turn off password login for SSH.
2. Point the domain at the server with an A record. On Cloudflare, create it unproxied, wait for
   the first certificate, then turn the proxy on with SSL mode Full (strict).
3. Clone the repository and, in `ops/deploy`, create `.env` with mode 0600:

   ```bash
   LOOPGTM_DOMAIN=gtm.example.com
   POSTGRES_PASSWORD=               # openssl rand -hex 24
   SEARXNG_SECRET=                  # openssl rand -hex 32
   LOOPGTM_PANEL_SECRET=            # openssl rand -hex 32
   LOOPMEM_API_KEY=                 # openssl rand -hex 32
   LOOPMEM_DB_SUPERUSER_PASSWORD=   # openssl rand -hex 24, and the same for the three below
   LOOPMEM_OWNER_PASSWORD=
   LOOPMEM_APP_PASSWORD=
   LOOPMEM_WORKER_PASSWORD=
   ```

   Add a GitHub or Google sign in and the keys from `docs/ACCOUNTS.md`; without a sign in nobody
   enters the panel. Leave `DATABASE_URL`, `LOOPZERO_SEARCH` and `LOOPMEM_URL` out, since the
   compose file sets them.

4. Build loopmem's image from a release tag, since the server pulls from no private registry. From
   a machine with a clone of getloopscale/loop-mem and SSH access to the server:
   `LOOPMEM_SRC=~/src/loopmem ops/deploy/loopmem-image.sh 0.61.0 <ssh-host>`. `LOOPMEM_VERSION` in
   `.env` picks another built version.
5. Put the GitHub App's private key where the app, which runs as uid 1000, can read it, and set
   `GITHUB_APP_ID`, `GITHUB_APP_SLUG` and
   `GITHUB_APP_PRIVATE_KEY_FILE=/run/secrets/loopgtm/github-app.pem` in `.env`:

   ```bash
   mkdir -p ops/deploy/secrets && chmod 700 ops/deploy/secrets
   cp loopgtm.private-key.pem ops/deploy/secrets/github-app.pem
   sudo chown 1000:1000 ops/deploy/secrets ops/deploy/secrets/github-app.pem
   chmod 400 ops/deploy/secrets/github-app.pem
   ```

6. Run `docker compose up -d --build`. The app applies the migrations each time it starts. Every
   OAuth app needs its callback on the new domain, for example
   `https://gtm.example.com/api/connect/x/callback`.

The named volumes hold the state: the database, the ChatGPT login, chat history, images, videos,
loopmem's database and embedding model, and the bots' Chrome profiles. `docker compose down` keeps
them and `down -v` deletes them. Before every deploy, run
`./backup.sh /root/backups before-<revision>`, which dumps both databases and archives the Chrome
profiles. For the same backup every day, kept for 7 days, install the schedule once with
`install -m 644 backup.cron /etc/cron.d/loopgtm-backup`. These files stay on the server's own disk.
To keep a copy outside it, create a private bucket on Cloudflare R2 or another S3 service with a rule
that deletes old objects, install [age](https://github.com/FiloSottile/age) on your machine and on
the server, and run `./offsite-setup.sh <ssh host> <s3 endpoint> <bucket>` in a terminal on your
machine. The daily schedule then sends each backup encrypted. The private key never reaches the
server, so keep it in a password manager: without it the copies cannot be opened. To open one,
download it and run `age -d -i loopgtm-backup-key.txt -o <file> <file>.age`. To restore
loopmem, load its dump as the superuser into an empty `loopmem` database owned by `loopmem`. On a
new `loopmem-models` volume, loopmem downloads the model first and answers 500 until
`GET /v1/health` answers 200.

The bots' browser never types into a password field: the owner signs in through the screen at
`/computer/`. Before a click that publishes, sends, buys or deletes, the bot asks in the chat; that
limit is an instruction to the model, not a check the app makes on the click. A bot's Chrome
profile holds its sessions in a form anyone who reads the volume can use, and so does its archive in
the backup, which only root can read.

## Use it from Claude Code

The CMO chat answers over MCP at `/api/agents/chat/mcp`. Its tools read the documents, the crawl,
the audit and GEO, list the approval queue and start any agent's task; none publishes. Set
`LOOPGTM_MCP_TOKEN` (`openssl rand -hex 32`) in the server's `.env` and in the shell that starts
Claude Code, then add the server:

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

The token opens the MCP endpoints only; the panel still asks for its own sign in.

## Built with LoopZero

LoopGTM is an app made with [LoopZero](https://www.getloopscale.com/loopzero/?utm_source=github&utm_medium=readme&utm_campaign=loopgtm), the full-stack
agentic framework: the job queue, the Slack and Telegram gateways, the outbox, the approvals and the
agent runtime all come from its packages. If you want to build your own agent product, start there.

## License

[MIT](./LICENSE)
