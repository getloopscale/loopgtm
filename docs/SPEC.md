# LoopGTM specification

LoopGTM is a marketing team made of agents. Give it a website and it writes the strategy, then a
set of agents works each channel: search, AI assistants, articles, code fixes, social posts,
communities, ads, short videos and influencers. It is built with LoopZero and runs on LoopScale.

Decided by the owner on 2026-12-03:

- It runs LoopScale's own go-to-market first and is published as an open source example of what
  LoopZero builds, under the MIT license. It is not sold.
- Full parity with the reference product: every module below is in scope now, built in the order
  of the table.
- Social posts are published automatically on schedule. Two limits stay from earlier decisions:
  nothing is drafted for or posted on Hacker News, whose rules forbid generated text, and no
  detail of a person who signed up or uses LoopScale is sent to a data provider.
- The news agent reads stories on the strategy's topics every morning from the owner's RSS and
  Atom feeds, Hacker News (read only, through the Algolia search API) and Reddit (official API).
  It keeps each story once by canonical address, joins the same story across sources by title
  and by SimHash of title and summary, ranks by the strategy's topic words, and keeps heat apart
  from confidence. A source that fails five reads in a row is named in the run result. Its stories
  reach the X and LinkedIn agents, whose posts still wait for approval; no source is read with a
  signed-in browser session.

The reference product is Okara (okara.ai, used on its free plan on 2026-12-03). LoopGTM matches its
functions with its own name, text and interface. Okara's Hacker News agent is the one function
left out, for the reason above.

## What LoopGTM replaces

The owner set these twelve promises on 2026-12-03. Each one is a contract: it holds when the listed
modules pass. A promise goes into public copy only after it holds against LoopScale's own site and
accounts, because every tool named here is a real product and the comparison has to be true.

| Instead of paying for | LoopGTM                          | Modules     |
| --------------------- | -------------------------------- | ----------- |
| Ahrefs                | ranks the site on Google         | 8, 9, 11    |
| Semrush               | finds keywords                   | 7           |
| Ploy                  | optimizes the site's pages       | 9, 12       |
| Jasper                | writes articles                  | 11          |
| Profound              | gets the site cited by ChatGPT   | 10          |
| An SEO agency         | grows organic traffic            | 7 to 12, 20 |
| Buffer                | schedules social posts           | 5, 13       |
| Typefully             | grows the account on X           | 14          |
| Stan                  | grows the account on LinkedIn    | 15          |
| Sideshift             | works with influencers           | 19          |
| A Reddit agency       | gets the product named on Reddit | 16          |
| An ads agency         | runs Google and Meta Ads         | 17          |

"Grows organic traffic" and "grows the account" are outcomes, not features. The modules make the
work happen and module 20 measures it; the outcome is claimed only with the measured numbers.

## Modules

Each module is done when every criterion passes against a real site and real accounts. A mock
proves the code, not the module.

| #   | Module                | Done when                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Projects and crawl    | A workspace holds several projects, one per site. Adding `https://www.getloopscale.com` stores every page in its sitemap with status, title, description, headings and text, and a second crawl updates the changed pages only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 2   | Strategy documents    | From the crawl, the strategy agent writes six documents (product, marketing strategy with personas and a 30 day plan, competitors, brand voice, content strategy, design guide), each editable in the interface, and each claim links the page or search result it came from. When a crawl finds changed pages, the interface offers to regenerate the documents those pages feed.                                                                                                                                                                                                                                                                                                                          |
| 3   | Approval queue        | Every draft from every agent lands in one daily queue as a card the owner can approve, edit or skip. An approved card publishes or schedules; approved without a time of its own, it takes the first time at least four hours from any other post on its channel. A skipped card is kept with the reason. Nothing reaches an external service without an approved card or an automation rule that covers it.                                                                                                                                                                                                                                                                                                |
| 4   | Chat with the CMO     | A chat inside the app answers from the project's documents, crawl and analytics, and can start any agent's task. The same chat works from Telegram and from WhatsApp, where it answers only the owner's account.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 5   | Calendar              | A calendar shows every scheduled and published item by day and channel, and moving an item reschedules it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 6   | Automations           | Per agent, the owner sets a schedule. What the agent writes waits in the approval queue like any other card. Each automation's runs are listed with their result.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 7   | Keyword research      | For a topic or a competitor URL, the keyword agent lists keywords with monthly volume from the Google Ads Keyword Planner and the site's current queries from Search Console, and marks the gaps: keywords with volume and no page on the site.                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 8   | Rank tracking         | For each tracked keyword, a daily run records the site's Google position: from Search Console when the site has impressions, from a search results API otherwise. The interface shows the history per keyword.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 9   | SEO audit and speed   | The audit lists, per page, a missing or duplicate title, description or H1, a broken link, a missing canonical, missing image alt text, a page outside the sitemap and a non-200 status, plus the PageSpeed Insights scores. Each finding carries a suggested fix that can be applied through module 12 or the CMS.                                                                                                                                                                                                                                                                                                                                                                                         |
| 10  | GEO tracking          | For each prompt in the list, the GEO agent asks at least two AI assistants with web search and records whether the site's domain is cited, whether the brand is mentioned, and which competitors are cited instead. The run repeats on a schedule, the interface shows the history per prompt, and each gap gets a suggested fix.                                                                                                                                                                                                                                                                                                                                                                           |
| 11  | Writer and publishing | The writer turns an item of the content strategy into an article in the brand voice, with sources, a generated cover image and, in a technical article, figures copied from its sources, and publishes it to the connected CMS (WordPress, Webflow, Framer, Wix, HubSpot, Sanity) or as Markdown through a pull request.                                                                                                                                                                                                                                                                                                                                                                                    |
| 12  | Code fixes            | Given an audit finding, a GEO gap or an article, the coding agent opens a pull request on the site's GitHub repository, and the pull request URL is stored with the finding.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 13  | Social publishing     | The scheduler publishes approved posts at their time to X, LinkedIn, a Facebook Page, Instagram and TikTok through each platform's API, storing the post URL. A post is retried once only when the error proves nothing was created (rate limit, failed upload); a timeout or server error goes to "needs check", where a person confirms whether it went out, so no post is published twice. On X, which has no idempotency key, the publisher first reads the account's recent posts and goes to "needs check" only when that read fails.                                                                                                                                                                 |
| 14  | X agent               | The X agent drafts daily posts and threads from the content strategy and the week's news on its topics, in the brand voice, and reads the account's own posts and their metrics to choose what to write next.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 15  | LinkedIn agent        | The LinkedIn agent drafts founder-voice posts from the content strategy, adds a carousel of 3 to 8 slides when a post walks through steps, a list or a comparison, and would read the metrics of the posts it published; LinkedIn gives those numbers only to apps granted the restricted `r_member_social` scope, so this part waits for that grant. Slide text is drawn by code from the words the agent wrote, so a slide never carries a misspelling, and an approved card publishes its images with their alt text.                                                                                                                                                                                    |
| 16  | Reddit                | The community agent finds threads that match the strategy's topics through the Reddit API and drafts a reply for each. Publishing a reply follows each subreddit's rules on self promotion and discloses the author's tie to the product.                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 17  | Ads                   | The ads agent writes Google Ads search campaigns and Meta image ads (audience, keywords, copy, creative, budget) and creates them paused in the connected account. Nothing spends money until a person turns a campaign on. Performance is read back into the chat.                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 18  | Short video           | The video agent writes a brief, a script and scenes for TikTok and Instagram Reels from real material (the project's own site, app, copy and brand), renders each one from code in several aspect ratios (`docs/adr/0001-short-video-rendering.md`), uses a paid generation API only for a shot no real material can show, under a monthly cap, and offers the file for download or publishing through module 13.                                                                                                                                                                                                                                                                                           |
| 19  | Influencers           | The outreach agent builds a list of creators on X and LinkedIn that fit the personas, with the source of each row, and tracks each campaign from brief to published post to paid. Contact details are looked up only for this list. A person sends every message and every payment.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 20  | Analytics             | One page per project shows site health (module 9), AI visibility (module 10), traffic from Search Console and Cloudflare Web Analytics, social account metrics, and sign ups by source from the waiting list, per week, next to what each agent published.                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 21  | Image library         | Images generated or uploaded in the chat or by the writer are kept in a library per project and can be reused in posts and articles.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 22  | Team and language     | The owner can invite people to a project as viewers or editors, and the interface, the agents' messages and new content follow the project's language (English or Brazilian Portuguese).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 23  | Usage ledger          | Every model call and paid API call is recorded with the agent, the project and its cost, and the interface shows the month's total per agent.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 24  | MCP                   | Every agent is reachable through LoopZero's MCP endpoint from Claude Code, Claude or Cursor.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 25  | Deploy                | The app runs on a LoopScale server behind a GitHub login that admits only the accounts the owner added.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 26  | Bots                  | Each project has a team of bots, each with a name, a role, a voice, instructions and the tools it may use. Seven come with the project, one per stage: Scout (trends, from the news and from X), Atlas (research), Compass (strategy), Quill (content), Pixel (visual), Relay (publishing) and Gauge (measurement). The owner talks to any of them in the app and on Telegram, gives each one routines on a schedule, and creates new ones from a description. A bot can hand a task to another, at most three hand-offs deep. No bot has a tool that publishes: what a bot writes for the public goes to the approval queue, and each new card reaches the owner's Telegram with Approve and Skip buttons. |

## Decisions

- **No Google Analytics (2026-12-03).** getloopscale.com carries no Google Analytics tag, and the
  owner chose not to add one: it would set Google cookies on every visitor and need a consent
  banner. Module 20 reads traffic from Cloudflare Web Analytics and Search Console.
- **Marketing mix model (2026-12-05).** Module 20 fits a marketing mix model on weekly sign ups
  and the items each channel published, with adstock, saturation and bootstrap ranges
  (`src/server/mmm/`). It shows nothing until the history holds 26 weeks, 30 sign ups and a channel
  that published in at least 4 weeks with quiet weeks between, and it marks the result preliminary
  under 52 weeks. The history is recorded each Monday in `marketing_weeks`, because Cloudflare
  answers at most 13 weeks of visits per request and keeps them for about six months. With no paid media yet, the inputs are items
  published, not money spent.
- **Where it runs (2026-12-03).** LoopGTM runs on a dedicated server of LoopScale's
  (https://gtm.getloopscale.com, `docs/DEPLOY.md`), not on the LoopScale platform.

## Open questions

These change cost or scope and need the owner's answer before the module that depends on them.

- **Search results API for module 8.** Positions for keywords where the site has no impressions
  need a paid provider (for example DataForSEO or SerpApi). Without one, module 8 tracks only
  keywords Search Console already reports. Answered on 2026-12-03: Search Console only for now, and
  public copy that compares LoopGTM with Ahrefs states this limit.
- **Backlinks.** Ahrefs also sells backlink data. Search Console has no API for links and no free
  source covers the whole web, so backlinks are outside the Ahrefs promise until a source is
  chosen.

## Accounts and keys

Keys live in `.env`, which git ignores, and never in the database or in a log line.

| Modules      | Needs                                                                                                                                                                                                                                                                                                 |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2, 4, 10, 11 | The owner's ChatGPT subscription through LoopZero's Codex device login (`loopzero-agents/auth`, provider `openai-chatgpt`), with its own login separate from aifactory's because the refresh token rotates. A web search provider for competitors and GEO. An image model for covers and the library. |
| 4            | A Telegram bot token. A WhatsApp Business account on the Meta Cloud API, which Meta has to approve.                                                                                                                                                                                                   |
| 7, 17        | Google Ads API access at Basic level on the Google Cloud project of the OAuth client, which Google has to approve, and a Google Ads account id. Since September 2026 there is no developer token.                                                                                                     |
| 8, 9, 20     | Google Search Console and Google Analytics through OAuth. A PageSpeed Insights API key.                                                                                                                                                                                                               |
| 11           | Credentials for each connected CMS.                                                                                                                                                                                                                                                                   |
| 12           | A GitHub token with access to the site's repository.                                                                                                                                                                                                                                                  |
| 13, 14, 15   | An X developer app with write access, a LinkedIn app with the "Share on LinkedIn" product, and a Meta app for Facebook and Instagram, plus a TikTok app with the Content Posting API. Each one needs the platform's approval.                                                                         |
| 16           | A Reddit app.                                                                                                                                                                                                                                                                                         |
| 17           | A Meta app with ads access.                                                                                                                                                                                                                                                                           |
| 18           | Nothing for most videos; a video generation API key only for the occasional generated shot.                                                                                                                                                                                                           |
| 19           | The Firecrawl key, under the rules in getloopscale/aigtm.                                                                                                                                                                                                                                             |
| 20           | A Cloudflare API token with read access to Web Analytics and the D1 database.                                                                                                                                                                                                                         |
| 25           | A GitHub OAuth app for the login.                                                                                                                                                                                                                                                                     |

## Design

Decided by the owner on 2026-12-03: LoopGTM uses the most of LoopZero, and its interface looks and
behaves like the aifactory panel.

### LoopZero first

A module is written as custom code only where LoopZero has nothing for it. Before building a piece,
check [the LoopZero map](loopzero-map.md), which names the framework feature for each module and
lists what the framework does not provide. In short:

- Each agent is a file in `src/server/agents/`, composed from the folders the scanner knows
  (`tools/`, `skills/`, `prompts/`, `hooks/`, `subagents/`, `workflows/`, `evals/`, `memory/`),
  and served over MCP with `export const mcp = true`. Every agent and route declares a `policy`;
  none is `'public'`.
- PostgreSQL in development and on LoopScale, through Drizzle on LoopZero's storage pool, with a
  local Postgres from Docker Compose as in aifactory. SQLite is not used: durable jobs, rescheduling,
  the cron lock and the approval store exist only on Postgres.
- One-off and per-item work (a crawl, a render, publishing one post) is a `defineJob` with an
  `idempotencyKey`. Recurring work (re-crawls, rank and GEO runs, daily drafts) is a `defineCron`.
  Schedules the owner sets at run time use `createScheduler` with the Postgres job store.
- The approval queue (module 3) is a table of drafts, because a scheduled agent run cannot wait for
  a person. Approving a card enqueues its job. Inside the chat, a tool that publishes, spends or
  opens a pull request is gated with `.approval()` and LoopZero's durable approval registry, and
  both paths render with `ApprovalCard`.
- Activity is recorded by a `post_tool_call` hook and LoopZero's audit logger, not by each tool.
  Model cost goes through `loopzero/server/cost`.
- Interface strings go through `defineI18n` in English and Brazilian Portuguese.

Every external service (Google, X, LinkedIn, Meta, TikTok, Reddit, the CMSs, the AI assistants)
needs a client written here: LoopZero ships none. Each client is a tool in `src/server/agents/tools/`.

### The aifactory interface

LoopGTM copies aifactory's interface (getloopscale/aifactory, Apache-2.0) and keeps the Apache
notice in every file it copies:

- The `loopscale` theme from aifactory's `src/app/theme.ts` (ink, paper and one lime), with Hanken
  Grotesk and JetBrains Mono served by the app, in dark and light modes.
- The shell: a left rail with sections and counters, a top bar with Chat and Work, breadcrumbs,
  search on `Ctrl K`, the live pulse ("working, in queue"), the guide, language and theme, and a
  status bar that counts what waits for the owner.
- The inbox as a list with a detail pane in tabs, where a draft is approved, edited or skipped.
- A floor that shows one row per piece of content across its stages (draft, review, approved,
  scheduled, published, measured), next to "today", the team of models and the latest decisions.
- "Help me say it" on every text box, a Setup page that names what is missing and links to the fix,
  and the tab title, favicon and system notification that announce a new item.

### Models

Decided by the owner on 2026-12-03: agents run on the owner's ChatGPT subscription through the Codex
device login that LoopZero already ships, as aifactory does (`src/server/factory/chatgpt-login.ts`
and the `ChatgptConnect` screen, copied with the Apache notice). Three limits follow:

- GEO (module 10) still needs API keys for the other assistants with web search; whether the
  subscription reaches ChatGPT's web search is tested in module 10.
- LoopGTM keeps its own login. Sharing one with aifactory would make each refresh invalidate the
  other.
- The credential is a file in the server's home directory, so the deploy (module 25) needs a
  persistent volume for it.
