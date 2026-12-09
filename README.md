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
  <a href="#docs"><strong>Docs</strong></a>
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

Seven bots, each with one job. Mention one in Slack or Telegram and it answers in the thread.

|                                                         | Bot         | Works on    | What it does                                                    |
| ------------------------------------------------------- | ----------- | ----------- | --------------------------------------------------------------- |
| <img src="./assets/bots/compass.svg" width="40" alt=""> | **Compass** | strategy    | Keeps the positioning, personas and content plan                |
| <img src="./assets/bots/atlas.svg" width="40" alt="">   | **Atlas**   | research    | Knows the site, its search rankings and its place in AI answers |
| <img src="./assets/bots/scout.svg" width="40" alt="">   | **Scout**   | trends      | Finds what your market is talking about this week               |
| <img src="./assets/bots/quill.svg" width="40" alt="">   | **Quill**   | content     | Writes the posts, replies and articles                          |
| <img src="./assets/bots/pixel.svg" width="40" alt="">   | **Pixel**   | visual      | Makes the images and short videos                               |
| <img src="./assets/bots/relay.svg" width="40" alt="">   | **Relay**   | publishing  | Watches the approval queue and the calendar                     |
| <img src="./assets/bots/gauge.svg" width="40" alt="">   | **Gauge**   | measurement | Measures what each channel brought                              |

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
LoopScale's own site and accounts, and [`docs/VERIFICATION.md`](./docs/VERIFICATION.md) keeps the
evidence for each one. Today, three hold:

| Instead of paying for | LoopGTM                                                            |
| --------------------- | ------------------------------------------------------------------ |
| Semrush               | finds keywords with real volume and the gaps on your site          |
| Ploy                  | audits your pages and opens the pull request with the fix          |
| Profound              | tracks whether ChatGPT and Gemini cite you, and what to fix if not |

The other nine, from Ahrefs to an ads agency, are in [`docs/SPEC.md`](./docs/SPEC.md) with the modules
that still have to pass.

## Run it

You need Node 22.12 or newer and Docker.

```bash
npm install
cp .env.example .env    # the panel secret (openssl rand -hex 32) and a GitHub or Google sign in
docker compose up -d    # Postgres on localhost:54330
npm run db:migrate
npm run dev
```

Sign in with GitHub or Google ([`docs/ACCOUNTS.md`](./docs/ACCOUNTS.md) sets up the OAuth apps),
connect the ChatGPT subscription the agents run on, and add your site. Every variable is described
in [`docs/ENVIRONMENT.md`](./docs/ENVIRONMENT.md).

To run it on your own server, [`docs/DEPLOY.md`](./docs/DEPLOY.md) takes a 2 vCPU, 4 GB VPS from a
fresh Ubuntu to HTTPS with one Docker Compose file.

## Docs

| Read                                             | For                                                   |
| ------------------------------------------------ | ----------------------------------------------------- |
| [`docs/SPEC.md`](./docs/SPEC.md)                 | every module and the test that says it is done        |
| [`docs/VERIFICATION.md`](./docs/VERIFICATION.md) | the evidence, with dates, that each module passed     |
| [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) | how the code is organized, frontend and backend       |
| [`docs/DEPLOY.md`](./docs/DEPLOY.md)             | running it on one server                              |
| [`docs/ENVIRONMENT.md`](./docs/ENVIRONMENT.md)   | every environment variable                            |
| [`AGENTS.md`](./AGENTS.md)                       | commands and conventions for anyone changing the code |

## Built with LoopZero

LoopGTM is an app made with [LoopZero](https://www.getloopscale.com/loopzero/?utm_source=github&utm_medium=readme&utm_campaign=loopgtm), the full-stack
agentic framework: the job queue, the Slack and Telegram gateways, the outbox, the approvals and the
agent runtime all come from its packages. If you want to build your own agent product, start there.

## License

[MIT](./LICENSE)
