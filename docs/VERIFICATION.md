# Verification

What was checked against the real site (https://www.getloopscale.com) and real accounts, per
module of `docs/SPEC.md`. A module counts as done only when every part of its "Done when" has a row
here marked **passed**. Tests prove the code; this file records what happened against the real
services.

Each row names when it was checked, on which install (`prod` is https://gtm.getloopscale.com, `local`
is a development machine), how, and what was observed.

| Module | Part of "Done when"                                                    | Date       | Where | How                                                                         | Observed                                                                                   | State                                        |
| ------ | ---------------------------------------------------------------------- | ---------- | ----- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------- |
| 1      | Adding the site stores every page in its sitemap                       | 2026-12-03 | prod  | `POST /api/projects` with `https://www.getloopscale.com`                    | 26 pages stored                                                                            | passed                                       |
| 1      | A second crawl updates the changed pages only                          |            |       |                                                                             |                                                                                            | not checked                                  |
| 4      | The chat answers from the project's documents, crawl and analytics     | 2026-12-03 | local | Telegram message from the owner to the bot                                  | Answer named the project and the latest audit finding (home description of 236 characters) | passed                                       |
| 4      | The chat works from Telegram and answers only the owner                | 2026-12-03 | local | Owner's message answered; another sender covered by `telegram.test.ts` only | Owner answered                                                                             | partly: no live message from another account |
| 4      | The chat works from WhatsApp                                           |            |       |                                                                             | Needs a WhatsApp Business account approved by Meta                                         | not started                                  |
| 9      | The audit lists the findings per page                                  | 2026-12-03 | prod  | `start_task` with `seo-audit` over MCP                                      | 26 pages, 19 findings (long titles and descriptions)                                       | passed                                       |
| 9      | PageSpeed Insights scores                                              | 2026-12-03 | local | Audit with `PAGESPEED_API_KEY`                                              | The API answered 403 "Permission denied on the service"                                    | failing                                      |
| 20     | Traffic from Cloudflare Web Analytics and sign ups by source, per week | 2026-12-03 | prod  | `GET /api/projects/:id/analytics`                                           | Week of 2026-11-30: 570 visits (sampled by Cloudflare), 1 sign up, source `direct`         | passed                                       |
| 20     | Google Analytics, Search Console and social metrics                    |            |       |                                                                             | Needs the owner's Google sign in                                                           | not started                                  |
| 24     | Every agent answers over MCP in Claude Code                            | 2026-12-03 | prod  | `claude -p` with only the `loopgtm` MCP server                              | Listed the project and read the audit state; `start_task` started the audit                | passed                                       |
| 25     | The app runs behind a GitHub login                                     |            | prod  |                                                                             | The app runs at https://gtm.getloopscale.com with the panel token; GitHub login not built  | not started                                  |

Modules with no row have not been checked against the real site yet.
