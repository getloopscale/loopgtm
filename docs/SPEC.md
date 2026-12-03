# LoopGTM specification

LoopGTM is a marketing team made of agents. Give it a website and it writes the strategy, then a
set of agents works each channel: search, AI assistants, articles, code fixes, social posts,
communities, ads, short videos and influencers. It is built with LoopZero and runs on LoopScale.

Decided by the owner on 2026-12-03:

- It runs LoopScale's own go-to-market first and is published as an open source example of what
  LoopZero builds. It is not sold.
- Every module below is in scope now, built in the order of the table.
- Social posts are published automatically on schedule. Two limits stay from earlier decisions:
  nothing is posted on Hacker News, whose rules forbid generated text, and no detail of a person
  who signed up or uses LoopScale is sent to a data provider.

The reference product is Okara (okara.ai, read on 2026-12-03). LoopGTM matches its functions with
its own name, text and interface.

## Modules

Each module is done when every criterion passes against a real site and real accounts. A mock
proves the code, not the module.

| #   | Module                   | Done when                                                                                                                                                                                                                                                   |
| --- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Workspace and site crawl | Adding `https://www.getloopscale.com` stores every page in its sitemap with status, title, description, headings and text, and a second crawl updates the changed pages only.                                                                               |
| 2   | Strategy                 | From the crawl, the strategy agent writes five documents (product, personas, competitors, voice, content calendar), each one editable in the interface, and each claim in them links the page or search result it came from.                                |
| 3   | SEO audit                | The audit lists, per page, a missing or duplicate title, description or H1, a broken link, a missing canonical, a page outside the sitemap and a non-200 status. With Search Console connected it shows queries, clicks and positions for the last 28 days. |
| 4   | GEO tracking             | For each prompt in the list, the GEO agent asks at least two AI assistants with web search and records whether the site's domain is cited or the brand is mentioned. The run repeats on a schedule and the interface shows the history per prompt.          |
| 5   | Writer                   | The writer turns an item of the calendar into an article in the voice document, with sources, and exports it as Markdown.                                                                                                                                   |
| 6   | Code fixes               | Given an audit finding or an article, the coding agent opens a pull request on the site's GitHub repository, and the pull request URL is stored with the finding.                                                                                           |
| 7   | X and LinkedIn           | The social agent drafts posts from the calendar, and the scheduler publishes each one at its time through the X API and the LinkedIn API, storing the post URL. A failed post is retried once and then shown as failed.                                     |
| 8   | Reddit                   | The community agent finds threads that match the strategy's topics through the Reddit API and drafts a reply for each. Publishing a reply follows each subreddit's rules on self promotion.                                                                 |
| 9   | Ads                      | The ads agent writes Google Ads and Meta Ads campaigns (audience, keywords, copy, budget) and creates them paused in the connected account. Nothing spends money until a person turns a campaign on.                                                        |
| 10  | Short video              | The video agent writes scripts for TikTok and Instagram Reels and renders each one through a video generation API.                                                                                                                                          |
| 11  | Influencers              | The outreach agent builds a list of creators and newsletters that fit the personas, with the source of each row. Contact details are looked up only for this list.                                                                                          |
| 12  | Analytics                | One page shows, per week, visits and sign ups by source (Cloudflare Web Analytics and the site's waiting list) next to what each agent published.                                                                                                           |
| 13  | MCP                      | Every agent is reachable through LoopZero's MCP endpoint from Claude Code, Claude or Cursor.                                                                                                                                                                |
| 14  | Deploy                   | The app runs on LoopScale behind a login that admits only the owner's GitHub account.                                                                                                                                                                       |

## Accounts and keys

Keys live in `.env`, which git ignores, and never in the database or in a log line.

| Module | Needs                                                                                                                 |
| ------ | --------------------------------------------------------------------------------------------------------------------- |
| 1 to 5 | A model key (`OPENROUTER_API_KEY`). A web search provider for competitors and GEO.                                    |
| 3, 12  | Google Search Console and Google Analytics, through OAuth.                                                            |
| 6      | A GitHub token with access to the site's repository.                                                                  |
| 7      | An X developer app with write access, and a LinkedIn app with the "Share on LinkedIn" product.                        |
| 8      | A Reddit app.                                                                                                         |
| 9      | A Google Ads developer token and a Meta app with ads access. Both need approval by the platform, which can take days. |
| 10     | A video generation API key.                                                                                           |
| 11     | The Firecrawl key, under the rules in getloopscale/aigtm.                                                             |
| 12     | A Cloudflare API token with read access to Web Analytics and the D1 database.                                         |
| 14     | A GitHub OAuth app for the login.                                                                                     |

## Design

- One LoopZero app. Each agent is a file in `src/server/agents/`, and each external service is a
  tool in `src/server/agents/tools/`.
- Data in SQLite during development and PostgreSQL on LoopScale, through Drizzle.
- Scheduled work (crawls, GEO runs, posts) runs as LoopZero jobs.
- A tool that publishes, spends or opens a pull request records what it did in an activity table,
  with the time, the agent, the input and the result.
