# Changelog

All notable changes to LoopGTM are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/). References like `(#8)` are pull requests of
`getloopscale/loopgtm` on GitHub. Up to 0.3.0 the project lived on GitLab, and references like `(!8)`
in those versions are merge requests of `gitlab.com/loopscale/loopgtm`.

## [Unreleased]

## [0.88.0] - 2026-12-30

### Added

- While a bot answers, its face and the line beside it show what it is doing: searching, reading, writing, using the browser and more. It goes back to thinking when no tool is running.

## [0.87.0] - 2026-12-30

### Added

- A bot can have a minimal face, with only its shape and two eyes. The choice is in the bot's profile, and Slack shows the same face.

## [0.86.1] - 2026-12-29

### Changed

- Text fields, text areas and selects have a softer border. The focus ring and the red border of an invalid field are the same as before.

## [0.86.0] - 2026-12-28

### Added

- The CMO chat answers other agents over A2A 1.0 at `/api/agents/chat/a2a`, for the signed-in owner only.

### Changed

- LoopGTM runs on LoopZero 0.22 and needs Node 22.19 or newer. It was 22.12.
- An answer of the CMO chat that a crash or a deploy cuts off is continued when the app starts again.

### Fixed

- A tab left open during a deploy moves to the new version by itself. It used to show "Something went wrong" until the page was reloaded.
- GEO tracking renews the ChatGPT sign-in when OpenAI refuses it before it expires, and asks again.

## [0.85.1] - 2026-12-28

### Changed

- The overview's charts take their text, grid and background from the theme, the tag of a sample answer is the kit's own, and the box around a video or picture follows the theme in place of plain black.

## [0.85.0] - 2026-12-28

### Changed

- The screens use `loopzero-ui` 0.17 and `@getloopscale/ui` 0.41: panels, fields and buttons share one outline color, one corner per role and one inner spacing, and cards have no shadow.
- The state of a card, a routine, a document, a meeting or an audit starts with a capital, such as "Approved" or "Running", in place of all capitals.
- The tags of a meeting, of the overview's diagnosis and of its health strip are the kit's own, like every other tag.
- A failed step shows a circled X, a warning a triangle and reload a clockwise arrow, as in the other LoopScale products.

### Fixed

- On a narrow screen, the buttons and tags of a row move under its text when less than 128px is left for it.

## [0.84.0] - 2026-12-28

### Added

- A bot's look has more choices: hair, hats, glasses and other parts, next to the shape and the color. A bot that already exists keeps its face and color.

### Changed

- The bots, their profile, the New bot window, the team rules, the autopilot switch and the bot's computer are drawn by `loopzero-ui` 0.16.
- Tables, selects, checkboxes, radios and text boxes on every page come from the LoopScale kits, with one focus ring, one height and one set of colors in both themes.
- Going back to the default team rules now takes effect on Save, so it can still be undone.
- Your own message to a bot is neutral, as it already was in a meeting.

## [0.83.4] - 2026-12-27

### Changed

- The screens use `loopzero-ui` 0.14: cards, tags and messages are neutral, and the brand color marks what is selected or running. Space separates the details of an item, in place of a middle dot.
- Generating the brand and suggesting questions no longer show a sparkle icon, and an idea in a meeting has no green edge.

## [0.83.3] - 2026-12-25

### Changed

- The screens use `loopzero-ui` 0.13: labels are set in the mono font, and the sparkle icon no longer stands for a model or an agent in the shared components.

## [0.83.2] - 2026-12-24

### Fixed

- A routine reads the whole answer of the bot's other routines. A weekly plan longer than 1,500 characters was cut, so the bot could not see what to write on the later days of the week (#387)

## [0.83.1] - 2026-12-23

### Changed

- The panel uses the LoopScale theme that ships with `loopzero-ui` 0.12 in place of its own copy, and `accent` is the brand lime again instead of gray. Code in answers is easier to read, and a long link or table no longer pushes the page sideways

### Fixed

- Answers and meetings no longer flash the raw link of each citation before the text is formatted

## [0.83.0] - 2026-12-23

### Changed

- A routine that did not do its job is marked as failed, with the reason: when the bot's answer is empty, when the bot says it could not do it, or when the reviewer refused every card it wrote. Such runs used to show as done (#382)

### Fixed

- Setup and the Overview say that ChatGPT is not connected when OpenAI refuses the stored sign-in, and offer to sign in again. They used to say Connected as long as a credential was on disk, while every model call failed (#382)
- Site visits leave out the page loads Cloudflare marks as automated (#382)

## [0.82.4] - 2026-12-22

### Fixed

- A reply sent on X's new post page keeps its own address, and not the one of the post it answers (#379)

## [0.82.3] - 2026-12-22

### Fixed

- Replies on X's new post page go through the window its reply button opens, and not the box behind it. Tabs left by earlier runs are closed before a reply or a repost, because they made the page too slow to answer a click (#376)

## [0.82.2] - 2026-12-22

### Fixed

- Replies on X go out again from accounts that X moved to its new post page. The bot looked for marks that page no longer has and reported the post as deleted. Both versions of the page work, and the message now says that X may have changed the page (#373)

## [0.82.1] - 2026-12-22

### Fixed

- A release whose notes only say that dependencies were updated no longer takes one of the day's 3 release posts, nor hides the release with news that came before it (#370)

## [0.82.0] - 2026-12-22

### Added

- Release posts can be turned on or off for each GitHub repository the project follows, on the Analytics page. A repository with them off still has its stars and traffic read (#367)

## [0.81.1] - 2026-12-22

### Fixed

- GitHub traffic (visits, clones, referrers) is read with LoopGTM's GitHub App token for each repository, since the server's token never had the permission and every repository answered 403; the panel says "No access" instead of "No traffic" when GitHub refuses (#364)
- A sitemap submission or index check that fails is tried again the next hour instead of being held back for 14 days (#364)

## [0.81.0] - 2026-12-22

### Changed

- The Google connection asks for full Search Console access instead of read only, so it can submit the sitemap; Setup shows Search Console as missing until Google is connected again (#361)

### Added

- When a blog article goes online, LoopGTM submits the site's sitemap to Google through Search Console, and 36 hours later checks each version of the article in Google's index and tells the owner in Slack which ones are missing, with the link to request indexing (#361)
- Every bot reads two writing skills, a humanize pass and an anti AI slop pass, before it writes a post, reply, article, comment or email (#360)

## [0.80.1] - 2026-12-22

### Fixed

- An approved post that goes out from the bots' Chrome (an X post, reply or repost, a LinkedIn page post) waits for a busy Chrome and tries again every 2 minutes, without counting the attempt, where it used to fail for good after one retry a minute later; two browser actions of the app also take turns, so one bot's reply no longer stops Chrome under its own repost (#356)

## [0.80.0] - 2026-12-21

### Added

- Bots signed in to X in their browser can repost with `queue_x_repost`, pressed by their Chrome once approved, under the same daily cap, gap and pause as replies; a reply or a repost can follow an X post card that is not out yet and act on the post it publishes; `queue_x_reply` can be given to a bot on its own (#353)

## [0.79.0] - 2026-12-21

### Added

- Short link clicks per week, channel and post. The analytics page lists them under "Short link clicks", the analysts read them with the `clicks_by_channel` metric, and the published review and launch meetings bring them to the table. They come from the `short_link_clicks` table that the site keeps in the sign up database, so they are exact, leave out crawlers and link previews, and start on the day the site began counting (#350)

## [0.78.0] - 2026-12-21

### Changed

- One marketing team works for every project. It lives in the oldest project, or the one `TEAM_PROJECT_ID` names, and its bots see every project and read or work on each by its id, while their cards, routines and meetings stay in the team project. The Bots page always shows that team, Telegram answers with it, and the daily diagnosis meeting runs there. `TELEGRAM_PROJECT_ID` still works as the old name of `TEAM_PROJECT_ID` (#346)

### Fixed

- The panel opened on the newest project, so creating a project hid the team and its accounts. It now opens on the project you chose last in this browser, else on the team project (#346)
- With more than one project and no `TELEGRAM_PROJECT_ID`, messages to a bot on Telegram failed. They now go to the team project (#346)

## [0.77.0] - 2026-12-21

### Added

- The chat agent can search the web, read any page as markdown, including pages built with JavaScript, and crawl a site of up to 25 pages per call, through Firecrawl when `FIRECRAWL_API_KEY` is set. `LOOPZERO_SEARCH=firecrawl` moves every web search in LoopGTM to Firecrawl (#343)

### Changed

- `loopzero-agents` goes from 0.7 to 0.13, which brings the Firecrawl tools (#343)

## [0.76.0] - 2026-12-20

### Added

- Posts the owner makes by hand, outside LoopGTM, can go on the calendar through `POST /api/projects/:id/own-posts`: planned for a date, or posted with their address. LoopGTM never publishes them, and `POST /api/projects/:id/own-posts/:postId` marks a planned one as posted (#339)

### Removed

- The `docs/ACCOUNTS.md` setup guide and the links to it from the SEO, GEO and Analytics pages
- The one-off scripts in `scripts/`, among them the brand importer and the README bot renderer

## [0.75.0] - 2026-12-18

### Added

- `TIKTOK_SANDBOX=1` connects TikTok accounts through the app's sandbox keys (`TIKTOK_SANDBOX_CLIENT_KEY`, `TIKTOK_SANDBOX_CLIENT_SECRET`), so accounts can be connected while TikTok reviews the app (#333).

## [0.74.0] - 2026-12-17

### Added

- TikTok accounts connect from the Setup page, each one with its own tokens, so an English and a Portuguese account can both be connected. The overview asks you to connect TikTok once its app keys are set (#330).

## [0.73.0] - 2026-12-16

### Changed

- The logo watermark of a studio film is one logo per frame at 3 to 5% opacity, never tiled in a row (#327).

## [0.72.0] - 2026-12-16

### Added

- Studio films speak in the project's voice. The film plan carries a voice-over line for each beat, checked for honesty with the rest of the plan; LoopGTM records it with ElevenLabs before the studio starts, and the studio cuts the film to the voice with the score under it. A project with no voice keeps silent films (#324).
- Studio films carry a discreet watermark of the project's logo in the background, behind the content (#324).

## [0.71.0] - 2026-12-16

### Fixed

- A studio film that shows a number from an approved screen, such as the time of a meeting message, is no longer refused for a number the repository does not hold. A film screen keeps the text it shows, and the studio's numbers check accepts a number written there (#321).

## [0.70.0] - 2026-12-16

### Added

- `/film` draws panel screens with the data of Acme, a made-up company, for films to show: the team with its avatars, a meeting one message at a time, and a post waiting for approval, in English or Portuguese, dark or light. It needs no sign in and reads no data (#318).
- A film screen can name the language of its words, and a film only shows screens in its own language or with none (#318).

## [0.69.0] - 2026-12-16

### Changed

- A meeting shows each bot with its avatar instead of the first letter of its name; a bot that was deleted keeps the letter (#315).

## [0.68.0] - 2026-12-16

### Added

- The Videos page keeps a library of real product screens for films, each with what it shows: the studio must use them for every product screen, large, with a cursor and a push-in, and never redraw one, and the film planner may build a scene only on what a caption says (#312).

## [0.67.0] - 2026-12-16

### Changed

- A promo film shows the team's agents with their avatars whenever one of them appears; the studio gets each enabled agent's face, or the preset team's when the project has none yet (#309).
- The film planner plans again, with the judge's note, when the best concept scores under 21 of 25 or its hook under 4 of 5; after three rounds the best honest concept goes to the studio (#309).
- The studio captures the product's real screens in Chrome, including an interactive demo, instead of redrawing them as text cards (#309).

## [0.66.0] - 2026-12-16

### Added

- A project's site can be a path under a host another project uses, such as `https://www.getloopscale.com/loopgtm/`: the crawl and the audit read the root sitemap and keep only the pages under the path, UTM tags go only on links under it, and the product's name comes from the path. Blog articles stay at the root of the host. Search Console and Cloudflare numbers still cover the whole host (#306).

## [0.65.0] - 2026-12-16

### Added

- The Videos page sets where a promo film sends people at the end, such as the waitlist; the studio and the script close on it, and the site stays the default (#303).

### Changed

- A promo film is planned as marketing: the planner writes three concepts on different copywriting frameworks (problem-agitate-solve, before-after-bridge, old game and new game, hook-story-offer, a series episode), each with three hooks, and a judge scores hook, distinctness, trend, proof and offer before the best one goes to the studio. The film opens on the chosen hook word for word and may exaggerate a feeling, never a fact; posts keep their calm tone (#303).

## [0.64.0] - 2026-12-16

### Added

- A trend check reads what is spreading this week in the project's field, from the week's news and the X posts with the most engagement, and keeps a brief where every trend cites two links it was read from, with the lines that are already overused and what people distrust. A promo video is planned on the week's brief, read again when it is older than seven days, and Scout can start it as the `trend-check` task (#300).

## [0.63.0] - 2026-12-16

### Added

- Every video request makes two versions, one in Brazilian Portuguese and one in English, each written and voiced in its own language whatever the project's language is. The Videos page names the language of each version, and the `POST /api/projects/:id/videos` response now lists both as `videos` (#297).

## [0.62.2] - 2026-12-16

### Fixed

- The first comment under a LinkedIn post tags its links to the project's site the way the post's own links are, so a sign up that comes from the comment counts under LinkedIn (#294).
- The bots' browser no longer hangs when a person hands it back to a bot: a helper that ignores the stop signal is killed after a few seconds, and the container reaps the Chrome processes that used to pile up as zombies (#293).

## [0.62.1] - 2026-12-16

### Changed

- The bots' `pending_cards` tool also lists the cards already scheduled, with when each goes out, so a bot planning its week counts a launch that is already set (#290).

## [0.62.0] - 2026-12-16

### Added

- More than one X account can be connected. Connecting while signed in to another account on x.com keeps the first connection and adds that account beside it. A bot whose browser profile is that account then posts through its API, videos included, and its posts are measured with the others (#287).

## [0.61.3] - 2026-12-16

### Fixed

- The metrics of a LinkedIn company page are read: the reader now scrolls the analytics page, because LinkedIn adds the posts table only once it comes into view (#276).

## [0.61.2] - 2026-12-16

### Fixed

- A release that tags many packages of one repository at once gives at most 3 release posts a run, as other releases do. The others follow in the next runs. One run had queued 10 nearly identical posts (#280).

## [0.61.1] - 2026-12-16

### Changed

- `ops/deploy/backup.sh` keeps the 5 newest backups taken before a deploy of each kind and deletes the older ones. They used to pile up, about 1.5 GB per deploy (#277).

### Fixed

- Release posts no longer stop when GitHub cannot find one of the followed repositories. The other repositories get their posts, and the run names the one that is private, renamed or deleted (#275).
- The metrics of a LinkedIn company page are read again. Since they were added, reading the page failed every day with `__name is not defined` (#276).

## [0.61.0] - 2026-12-15

### Added

- Posts, articles and videos now tell a story whose hero is the reader: what bothers them, what changes, the plan, a real proof and one next step. Each card in the queue shows its reader, pain, turn, proof, source and offer (#272).
- A separate reviewer reads every story before a card reaches the queue. A text that is about the company, or whose proof the sources do not hold, is written once more; refused twice, it is kept as a skipped card with the reason (#272).

### Changed

- A film from the studio runs 60 to 75 seconds and follows a story planned and reviewed before filming. It used to run about 25 seconds (#272).

### Fixed

- A bot writes LinkedIn posts in the language set for LinkedIn when the project itself uses another one (#272).

## [0.60.5] - 2026-12-15

### Changed

- The Setup page shows the logo of each platform (X, LinkedIn, Slack, Telegram, Discord, GitHub, Google and ChatGPT) and the face of each bot beside its name (#269).

## [0.60.4] - 2026-12-15

### Fixed

- A card with a video or images goes out on X with its files. The text used to go out alone, with no warning. Connect X again on the Setup page to allow uploads (#266).

## [0.60.3] - 2026-12-15

### Fixed

- A long label or note in an article diagram goes onto a second line and no longer runs over the edge of its box or into the next note (#263).

## [0.60.2] - 2026-12-15

### Fixed

- Pausing the release posts of a project also stops the ones a new GitHub release started on its own (#260).

## [0.60.1] - 2026-12-15

### Fixed

- A card goes out on a LinkedIn company page again. LinkedIn turned "Start a post" in the page's Create menu into a link, and the bot's browser did not find it (#257).

## [0.60.0] - 2026-12-15

### Added

- A card whose publish failed has a button in the approval queue to try again. Before, it could not go out any more (#254).

### Fixed

- A post from a bot's browser waits up to 45 seconds for the compose box of X, instead of 15, and when none comes the card says what the page showed (#254).

## [0.59.0] - 2026-12-15

### Added

- Setup opens with a table of every account a project posts from: who uses it, whether its sign-in still works and the last post that went out there. The usage of the month moved to the end of the page (#251).
- A card in Slack says which account the post goes out from, and updates when that account changes (#251).

### Changed

- A project with a LinkedIn company page never posts on the personal profile connected in Setup. A card from a bot that cannot post on the page fails and says why (#251).

### Fixed

- A bot that browses X as one account can post as the connected one again. Since 0.54.0 its posts went out from the account of its browser profile; Setup now has the choice for each bot (#251).

## [0.58.0] - 2026-12-15

### Added

- Setup has a publishing channel for each Slack workspace. The posts waiting for approval go there, and so does a notice with the links of each article that went online. Brand kit changes and meeting actions stay in direct messages (#248).
- A card in Slack names the video or image that goes out with the post and links to it (#248).

### Changed

- A card in Slack keeps its text after the decision and says what happened to it: the link of the published post, the time it goes out, or why it was skipped. Editing a waiting card in the queue updates its message (#248).
- The reminder of a waiting card goes in the thread of that card, so the post no longer appears twice (#248).

## [0.57.1] - 2026-12-15

### Fixed

- An article whose plan asks for English and Portuguese no longer carries both versions in one text, which the translation then repeated. The writer now writes in English only, and a text with a Portuguese version in it goes back to it (#245).

## [0.57.0] - 2026-12-15

### Added

- The daily backup can now be copied outside the server, to Cloudflare R2 or another S3 service. `ops/deploy/offsite.sh` encrypts each file with age before sending it, and `ops/deploy/offsite-setup.sh` configures it from the owner's machine (#242).

## [0.56.0] - 2026-12-15

### Added

- `ops/deploy/backup.cron` runs the backup every day and keeps the last 7 days (#239).

### Changed

- The owner's team rules now reach every agent that writes for the project: articles, X and LinkedIn posts, release posts, Reddit replies, video scripts and strategy documents. Before, only the bots read them, so an article could state something the owner had forbidden (#239).

### Fixed

- When a bot asks to start two tasks at once, each answer is now accepted, and the bot continues once both are answered. Before, every answer failed and the requests stayed pending forever (#239).
- `backup.sh` now fails when a database dump fails, instead of leaving an incomplete file that looks like a backup (#239).

## [0.55.1] - 2026-12-14

### Fixed

- A page taken off the site now leaves the project's page index on the next crawl. It used to stay there, so strategy documents and bots kept quoting pages that no longer exist (#236).

## [0.55.0] - 2026-12-14

### Added

- GitHub release webhook at `POST /api/channels/github`, signed with `GITHUB_APP_WEBHOOK_SECRET`: a published release queues the release posts of every project that follows its repository right away, instead of waiting for the daily run. Setup is in `docs/ACCOUNTS.md` (#233).

### Changed

- In a monorepo that tags each package on its own (`loopzero@0.7.0`, `loopclaw@0.3.0`), the newest release of each package now gets its posts, instead of only the newest release of the whole repository. Release posts name the product by its own name, taken from the tag or the brand voice (#233).

## [0.54.0] - 2026-12-14

### Added

- A bot that holds the new release-posts task writes the posts about the releases of the followed repositories for its own X account, in the format of a developer updates account: one post per change a user notices, saying what changed, who gets it and how to use it, with the release link as the first reply. Changes only maintainers notice get no post, and a release made only of those is marked as internal. The Herald template now holds this task (#230).
- An X card of a bot whose browser profile is signed in to another account than the one the X API posts as goes out from that bot's Chrome: the first post from the compose box, the rest of the thread as replies under it (#230).

## [0.53.0] - 2026-12-14

### Added

- A bot given team_day reads what the team did in the last 24 hours from the database: the cards published with their links, the cards waiting for the owner, the cards that failed or need a check, the articles, and every routine run with its answer or error. A daily report can state facts and name a routine that did not do its job (#227).

## [0.52.0] - 2026-12-14

### Added

- A bot that signs in to X in its browser can reply to other people's posts: queue_x_reply puts the reply in the approval queue with the post it answers, shown on the card in the queue and in Slack. Once the owner approves it, the bot's Chrome types it under the post. A project sends at most 4 replies a day, at least 12 minutes apart; a reply that comes too soon waits instead of failing, and every reply stops for a day once X shows a captcha or a lock (#224).

## [0.51.0] - 2026-12-14

### Added

- The daily post metrics now read the posts of a project's LinkedIn company page from the Chrome of its bot with a LinkedIn browser profile: impressions, clicks, reactions, comments, reposts and the followers each post brought in. The analytics page and the post performance metric show the followers gained (#221).

### Fixed

- A bot's routine now reads the latest answer of each of its other routines from the last week, so a daily routine sees the week's plan its Monday routine wrote. Before, the daily article routine found no plan and wrote nothing (#222).

## [0.50.0] - 2026-12-14

### Added

- The owner can change which tasks a bot may start, from checkboxes on its profile. A bot left with no task loses start_task, and gets it back with the first one (#218).

## [0.49.0] - 2026-12-14

### Added

- A project can stop turning each published article into a LinkedIn post, from a switch on the Setup page, so its LinkedIn specialist picks which articles to post about in the week plan. Article summaries on X are unchanged (#215).

## [0.48.0] - 2026-12-14

### Added

- A project can name its LinkedIn company page on the Setup page, and bots then post LinkedIn cards on that page from their browser, through an account that is an admin of the page. Before typing anything, the browser checks that the account can reach the page's admin view, and when it cannot, nothing is posted. Without a page, posts still go on the profile signed in on the bot's Chrome. The first comment with the link still comes from that profile (#212).

## [0.47.0] - 2026-12-14

### Added

- A LinkedIn post published from a bot's browser now carries the card's images or its video. A carousel of slides goes out as a multi-image post. Ledger can attach a ready presentation video from the Videos page, which it finds with the new list_videos tool. The approval queue plays the video on the card. A card with a video and images together, or with a file over 50 MB, is refused with nothing posted. A video on a card that goes through the LinkedIn API is refused too, since that path posts images only (#209).

## [0.46.0] - 2026-12-14

### Added

- A LinkedIn post written by a bot with a LinkedIn browser profile is published from that bot's Chrome, in the account signed in there, so a partner of the company can post from their own profile. Other LinkedIn posts still go through the API in the account connected on Setup. When the profile is signed out, the post fails with a message to sign in again rather than going out from another account. Posts with images still need the API (#206).

## [0.45.0] - 2026-12-14

### Added

- Ledger, a new bot in the New bot window, owns the founder's LinkedIn. Each Monday it proposes 3 posts for the week. For each one it offers 8 to 10 hooks to pick from, writes the post under the chosen hook, edits it again against the account's best posts and puts it in the approval queue. It never sends messages or connection requests (#203).
- A project can write its LinkedIn posts in a language of their own, set next to the project language on the Setup page. An article summary for LinkedIn in Brazilian Portuguese sums up the article's Portuguese version and points to its page (#203).

### Changed

- A LinkedIn post keeps its link out of the body. The bot that wrote it posts the link as the first comment from its own Chrome, signed in to the owner's LinkedIn, right after the post goes out. The card shows that comment before it is approved. Without a signed-in LinkedIn profile, the owner gets the comment in Slack to paste by hand (#203).
- LinkedIn posts now end with 2 or 3 hashtags and cannot carry em dashes, "game changer", "let that sink in" or rocket and fire emoji. A post that breaks these rules goes back to the agent to fix (#203).

### Fixed

- LinkedIn article summaries go to a bot the owner added for LinkedIn before a bot of the starting team with the same task (#203).

## [0.44.0] - 2026-12-14

### Added

- The owner turns the video studio on from the Setup page by pasting a Modal token. LoopGTM checks with Modal that the token works and that the studio app is deployed before keeping it, stores it on the server and never shows it again. Removing the token turns the studio off (#200).

## [0.43.0] - 2026-12-14

### Added

- A studio can direct each video. Codex with the Astra model works on a fresh clone of the project's repository in a Modal container and makes a 9:16 film in the look of the brand kit: flat colour grounds, the kit's hand-drawn symbols drawn on stroke by stroke, and real screens shown flat. Before the film is ready, every number on screen must be written the same way in the repository, the audio must measure -14 LUFS, the last 2.5 seconds must stay still, and a reviewer looks at its stills against the kit's imagery rules. A studio film comes in 9:16 only. When the studio is off, the project has no repository, or the film fails a check, the render service makes the video as before and the video says why. Turn it on with `LOOPGTM_STUDIO=modal` and a Modal token in `MODAL_TOKEN_ID` and `MODAL_TOKEN_SECRET` (#197).

## [0.42.1] - 2026-12-14

### Fixed

- A video's close card shows the brand kit's logo again. A kit logo in SVG with no size of its own was drawn 0 px wide next to the call to action and the site (#194).

## [0.42.0] - 2026-12-14

### Added

- Every video now has a soundtrack, narrated or not. The renderer synthesizes a score and a sound for each thing that happens on screen: the opening hit, a cut to another screen, a camera move, the press into a field, each typed key and the close card. A narrated video keeps its voice on top, with the synthesized score (or its ElevenLabs score) ducked under it (#191).

### Changed

- A video now ends on its logo, its call to action and the site address together, held still until the last frame for at least 4 seconds. Before, the call to action and the address left 2.4 seconds before the end and the logo closed alone (#191).

## [0.41.0] - 2026-12-14

### Added

- The video agent checks its own cut before the full render. It takes a still of each part (the hook, each scene with its caption whole, the close) and looks for what a viewer would notice: text cut off or over the framed element, the wrong element lit, a caption a screen contradicts. When it finds something, it writes the script again once with what it found, and what is still wrong after that shows as a `review` warning on the video (#188).

## [0.40.3] - 2026-12-14

### Security

- The bots' screen route no longer lists the screen software's folders to the signed-in owner. `/computer/` now opens the live screen, and any other folder under it answers 404 (#184).

## [0.40.2] - 2026-12-14

### Fixed

- "Open the browser screen" in Film your app opens the live screen of the server's Chrome. Before, it opened the screen software's file listing (#181).
- Signing in to the app to film opens the server's Chrome on the app's address. Before, it opened on an empty tab, and the address had to be typed into the remote screen (#181).

## [0.40.1] - 2026-12-14

### Fixed

- A narrated scene lasts as long as its line, with at most 0.6 s of still picture after the voice, and a typing scene starts its line as the touch comes in, holding only its last words until the typed text is whole in every aspect ratio. Before, a scene kept its silent length, which left up to 3.5 s with no voice (#178).
- In a narrated video, each later line of the hook comes in as the voice says its first word. Before, the whole hook was on screen from the first frame, two seconds ahead of the voice (#178).
- Text typed into a field stays there while the video stays on that screen; only the caret goes when the scene ends. Before, the field showed its placeholder again in the next scene (#178).
- The close card fades in over the last screen, its text starts after it, and the logo comes in once the close text is gone. Before, the video showed two blank frames before the close, and the close text and the logo overlapped (#178).
- The spotlight keeps the page dimmed while the camera moves between two elements of the same screen. Before, the dim lifted during the move (#178).
- The screen's top and bottom edges keep about 20 pixels of margin from a button or a line wherever the page has room. Before, a button could sit flush with the card's edge (#178).

## [0.40.0] - 2026-12-14

### Added

- Narrated short videos: on the Videos page the owner picks a voice and, optionally, a score under it. The video agent writes a spoken line for the hook, each scene and the close; each part lasts as long as its line, a highlight lights up as the voice says it, and the render service mixes the lines and the ducked score at -14 LUFS. A spoken number is one the screens show, or a round figure within 5% of it after "almost" or "over"; captions keep the exact number. Speech and music come from ElevenLabs with `ELEVENLABS_API_KEY`, are paid once per line or score, and stop at `LOOPGTM_VOICE_MONTHLY_USD` (US$10 by default), past which a video comes out silent with a warning in its checks (#175).

### Fixed

- A video's screen edges keep a few pixels clear of every line and element, and a drift ends on a position that cuts nothing the landing showed whole or came close to. Before, an edge 1 pixel past a line's measured box could cut its drawn text (#175).
- A video's screen edges also clear painted boxes up to 64 pixels high (buttons, fields, chips, progress bars, dots and icons), not only text. Before, an edge could cut the bottom of a button or a progress fill while missing their text (#175).
- The month cap of a paid video provider counts only the current month. Before, a booking dated in a later month counted against it (#175).

## [0.39.1] - 2026-12-14

### Fixed

- A video's drift no longer ends with a nav bar, a button or a card cut at the screen's edge when the scene landed with it whole, and it moves at least 30 and at most 3 pixels a frame at 1920 high, or not at all (#172).
- A caption that repeats its screen in plurals or with small words, such as "agent" over "agents", is now refused like any other repeat (#172).

### Changed

- A scene with typing drifts once the typed text has held whole, instead of sitting still until it ends (#172).

## [0.39.0] - 2026-12-14

### Changed

- A video scene no longer sits still while its caption reads. Once the camera lands, it moves in on an element that stands alone in its row, when it can do so without cutting a line at the screen's sides, and otherwise drifts slowly along the page with the element whole and the edges between lines. A scene with typing keeps its field still (#169).

## [0.38.0] - 2026-12-13

### Changed

- The video agent gives a scene to the strongest real number on the captured screens, such as the largest growth, the biggest count or the best rate, and its caption sells it. Numbers are still copied exactly from a screen, never rounded or invented (#166).

## [0.37.1] - 2026-12-13

### Fixed

- A video's screen edges stay off every line of text the page draws, including lines that are not one of the elements a scene can frame. Before, a status line at the bottom of a card could show cut in half (#163).

## [0.37.0] - 2026-12-13

### Changed

- A video's camera lands so the top and bottom edges of the screen fall between text blocks, and no line shows cut in half (#160).
- A video never opens on a capture whose headline names a competitor from the project's GEO profile. When every capture does, the video fails with the competitor named (#160).

## [0.36.0] - 2026-12-13

### Changed

- A video never shows a label that says its data is made up, such as "made-up data" or "dados de exemplo", in any frame. A script whose framing or camera pan would show one is refused, and the error names the scene (#156).
- Typing in a video takes at most 2 seconds, however long the text (#156).

### Removed

- A video scene can no longer tap a button on its own. The capture never presses anything, so the tap could not show a result; the touch now only comes before typing (#156).

## [0.35.0] - 2026-12-13

### Added

- A video scene can tap a button or type into a field of the filmed screen. A touch comes in and presses, and typed text appears in the field's own font and colours, one letter at a time. Both are drawn over the capture, so nothing reaches the app (#153).

## [0.34.0] - 2026-12-13

### Added

- Videos can film your product signed in, besides the site. On the Videos page you set the app's address and a browser profile name, then sign in once on the live screen of the bots' browser; the password stays in that browser. The video agent only opens pages of the app and scrolls them: it never clicks, types or saves anything (#150).

### Changed

- A screen with a label that says its data is not real, such as "sample data" or "made-up data", is left out of the app's screens, and no scene of a video frames such a label on the site (#150).

## [0.33.1] - 2026-12-13

### Fixed

- Camera pans in product videos no longer run about 1.4 times faster than the readable limit. The pan time assumed the ease peaked at twice its average speed, while GSAP's power2 peaks near three times; the camera now uses a sine ease and plans for 90 px a frame at 1920 high (#147).
- The render check now measures pan speed on the rendered file and fails a video whose page slides more than 100 px a frame at 1920 high (#147).

## [0.33.0] - 2026-12-13

### Added

- Every rendered video is checked against its feed before it is handed over: format, duration, flashes, text legible at phone size and, for 9:16, text under the feed's buttons. A video that fails a check is marked failed and names the check (#144).

### Changed

- Product videos film the whole page as one tall capture and move a camera down it, one element per scene, with a spotlight on the card that element belongs to. Pans stay slow enough to read, and a jump of more than about a screen and a half is a cut (#144).
- A video opens on its hook in the first frame and ends on the project's logo alone. Captions stay on screen long enough to read, add to what the screen shows instead of repeating it, and may only quote numbers found on the captured page (#144).

## [0.32.1] - 2026-12-13

### Fixed

- A table or bar chart Gauge draws for the total of each channel now holds one total per channel for the period, instead of weekly rows under a title that says total (#140).

## [0.32.0] - 2026-12-13

### Added

- The meeting page shows how many tokens the meeting used, next to its calls and cost, so a meeting on the subscription, whose price is unknown, still says what it used (#136).

### Fixed

- Model calls that end with a structured answer (meetings, strategy documents, release notes, the chat routers) are booked in the usage ledger with the tokens the provider reported, instead of 0 (#136).

## [0.31.2] - 2026-12-12

### Fixed

- A fix the coding agent could not make no longer looks like one never asked for. Next to the
  "Fix it with a pull request" button, the SEO and GEO pages now say why the last attempt failed,
  or that it found nothing to change, and the button stays so the owner can try again. A model
  that gave no answer is explained in plain words, in English and Portuguese (#131)

## [0.31.1] - 2026-12-12

### Fixed

- A meeting that goes to the owner's Slack direct messages now posts every turn in its thread. The
  turns were lost with `channel_not_found`: Slack moves a direct message sent under a bot's name
  into a conversation the app cannot reply in. In direct messages each message is now posted as
  the app and opens with the bot's name in bold (#126)

## [0.31.0] - 2026-12-12

### Added

- `LOOPGTM_DEMO_DATA=1` serves sample analytics of a made up shop, `brewline.example`, in place of
  Cloudflare and Google Search Console, so the analyst bot, its charts and its citations can be
  tried without connecting an account. Every citation of visits, sign ups or Google search says
  the numbers are sample data (#123)
- An analyst answer that cites sample data shows a "Sample data" chip above it, set by the panel and
  not by the bot's wording (#123)

### Fixed

- A table drawn along the week no longer drops its other columns: sign ups by source showed the
  same week four times with no source. A table split by a dimension now has one row per week and
  one column per source (#123)

## [0.30.0] - 2026-12-12

### Added

- A meeting called from a Slack conversation, or one that started on its own and goes to the
  owner's Slack, now happens in a Slack thread: the convener opens it with the agenda, who sits in
  and the panel link, and each bot posts its turns there under its own name and face (#120)
- In that thread, numbers show in bold, each idea is a short block with its metric from the
  baseline to the target, and each critique quotes the title of the idea it answers (#120)
- The meeting closes the thread with its actions and a link to the queue, where they are approved
  as before. A failed meeting posts its reason there (#120)
- The owner's replies in a running meeting's thread reach the meeting as if written on the panel,
  with the same limits. An @handle asks that bot, and its answer is posted back in the thread.
  Replies from anyone else stay out of the meeting, and once it ends the thread is a team chat
  again (#120)

## [0.29.0] - 2026-12-12

### Added

- Any preset bot can call a meeting it leads with the new `call_meeting` tool, from the app, a
  Slack or Telegram chat, or a routine. A routine, or someone other than the owner in a group,
  counts against the bots' cap of 2 meetings a day; a hand-off never calls one (#117)
- The web chat can call a meeting too, and answers with its link. A meeting in progress, the day's
  cap or an agenda that cannot seat its bots comes back as an answer the bot can act on (#117)
- A chat message that opens with a teammate's name or handle and a comma or colon, such as "Gauge,
  call Atlas and Quill about the traffic drop", goes to that teammate without the router (#117)
- A meeting called from a Slack thread or a Telegram topic posts its summary there, with each action,
  its owner, baseline, target and ICE, and the meeting link. A failed meeting posts its reason (#117)
- The daily meetings run calls one weekly diagnosis meeting per project and day when visits fell
  30% or more, no AI answer cites the site, or the Google position got worse by 3 or more. Failed
  runs or cards and ChatGPT not connected start none (#117)
- Run the week ends with a step that queues a weekly diagnosis meeting, once per ISO week, and
  links it (#117)
- The summary of a meeting that started on its own goes to the owner's Slack messages in the
  project's workspace, where approval cards go, and stays on the panel when there is none (#117)

## [0.28.0] - 2026-12-12

### Added

- Four more meeting agendas: a content brainstorm led by Compass with Scout, Quill and Pixel, a
  review of what was published led by Gauge with Quill and Compass, a launch led by Compass with
  Quill, Pixel and Relay, and a competition meeting led by Compass with Scout and Atlas (#114)
- The content brainstorm and the competition meeting read the stories of the week from the news
  radar, with how many sources carry each and how relevant it is. A story is never a baseline (#114)
- The competition meeting counts, per competitor, the latest AI answers that cite it or name it,
  and the site's own counts can be an action's baseline (#114)
- The published review lists the items of the last 28 days that have no metrics, and it is refused
  when nothing was published in that time (#114)
- A launch meeting needs at least 40 characters on what launches, when and where, and takes an
  optional launch day that keeps every action's deadline within two weeks after it (#114)
- The competition meeting is refused until the competitors document is ready and the GEO profile
  lists competitors, and the refusal names the task that writes the document (#114)
- The content brainstorm reads the content strategy and the competition meeting reads the
  competitors document, the first 4000 characters of each, as context the bots never cite (#114)
- The "Call a meeting" dialog lists the six agendas, asks a launch for its context and day, and
  shows why the server refused an agenda (#114)
- The published items metric gives the items of the last complete week and of the week before, so
  a meeting can aim at publishing more (#114)

### Changed

- In the first round of a meeting each bot opens with the one number of its domain that matters
  most and why, and a reading that cites more than two numbers is sent back (#114)

## [0.27.0] - 2026-12-12

### Added

- You can write to the bots while a meeting runs. Every later turn reads your message, and a number
  you typed may be repeated but never cited or used as a baseline (#111)
- Naming a bot with @handle in a meeting asks it a question it answers at once, up to 3 per
  meeting, without taking calls from the meeting's budget (#111)
- A Dismiss button on each idea of a running meeting keeps that idea out of the closing actions (#111)
- An End now button closes a meeting early: the rounds not started are skipped and the convener
  still closes with at least one action (#111)

### Changed

- A meeting is now shown as a live chat with a stage bar, typing indicators, idea cards with their
  support and challenge, and action cards with Approve and Skip, beside a rail with the numbers
  cited, the ideas taking shape and the call meter. Bots now write short messages of at most 3
  sentences and address each other by @handle (#111)

## [0.26.0] - 2026-12-12

### Added

- The meeting page follows each started action: its number is read again every day, drawn as a
  small trend line, and after the deadline it says whether the metric reached the target (#108)
- A meeting holds its actions while 6 meeting cards already wait in the queue, and a held action
  has a File button that puts its card in the queue. A meeting card left waiting for 7 days is
  skipped, with the reason on the card and on its action (#108)

### Changed

- A meeting now closes with one action for each direction its ideas took that survived the
  critique, instead of folding them into one action, and an idea can back only one action (#108)

### Fixed

- A meeting turn that runs again, because the provider was busy or gave an empty answer, now uses
  one of two spare calls and can no longer leave a teammate's turn with no call (#108)

## [0.25.0] - 2026-12-12

### Added

- Bots can hold a meeting: the one who calls it brings teammates, they read the project's numbers,
  propose and challenge ideas, and close with ranked actions that each cite a number and land in
  the approval queue. The owner calls one from the new Meetings page, with a weekly diagnosis or a
  search and AI answers agenda (#105)

## [0.24.1] - 2026-12-12

### Fixed

- On a phone, a long card title on the Overview and the other pages now wraps to a second line
  instead of pushing the link at its right out of the card (#102)

## [0.24.0] - 2026-12-12

### Changed

- The Overview is now a dashboard: a diagnosis with the three actions that matter most, health per
  area, and daily charts for visits, Google, AI answers, site health and publishing (#99)

## [0.23.1] - 2026-12-12

### Fixed

- A code fix no longer fails at once when the model returns an empty reply; it retries before
  giving up (#66)
- Writing an article, drafting Reddit replies, writing a video script and tracking GEO answers also
  retry a model reply that brings no result, instead of failing the run (#66)

## [0.23.0] - 2026-12-12

### Added

- Owners can upload a font or a logo on the Brand page, which becomes a new kit version at once
  (#92)

## [0.22.0] - 2026-12-12

### Added

- Bots can propose a new hand drawn cover symbol, shown on the approval card before it joins the
  kit (#89)

## [0.21.0] - 2026-12-12

### Added

- Bots can propose a brand kit change; the owner sees before and after previews on an approval
  card and the kit changes only after approval (#86)

## [0.20.0] - 2026-12-11

### Added

- LoopGTM generates a project's brand kit from its site after the first strategy run, and on
  demand from the Brand page (#82)

### Changed

- Videos use the brand kit's light palette unless the kit sets videos to dark, which the Brand
  page shows (#83)

## [0.19.0] - 2026-12-11

### Changed

- Videos use the project's brand kit colours, fonts and imagery rules (#79)

## [0.18.0] - 2026-12-11

### Changed

- Covers, diagrams and social slides use the project's brand kit. A cover draws one of the kit's
  symbols in its colours, on its colour for the article's first topic; a project whose kit has no
  symbols still gets a cover from the image model, which is told to avoid every picture the kit
  bans. Diagrams use the kit's light colours and slides its dark ones, both in the kit's font,
  unless the font's licence is unknown. A project with no kit keeps the images it had (#76)

## [0.17.0] - 2026-12-11

### Added

- A Brand page, after Strategy in the menu, shows the project's active kit: both palettes with
  their contrast ratios, font specimens, logos on light and dark tiles, the symbols, the banned
  imagery and the imagery and motion rules, and the version history (#73)
- An editor restores an old brand kit version from its history, which copies it into a new active
  version (#73)
- `scripts/import-brand.ts --project <id|name> --from <dir>` makes a site checkout laid out as the
  LoopScale website the project's active brand kit, and `--github` reads the project's own
  repository instead; it refuses a logo outside the SVG allowlist or a symbol that no longer draws
  as the site's cover file, and a second run with the same files inserts nothing (#73)

## [0.16.0] - 2026-12-11

### Added

- `GET /api/projects/:id/brand` returns the project's active brand kit and its version history,
  newest first; a project with no kit returns `{"active": null, "versions": []}` (#70)

## [0.15.0] - 2026-12-11

### Added

- Each project connects its own GitHub repository in Setup, under Repository, through the LoopGTM
  GitHub App, picked from the repositories the App reaches and checked for the App and the base
  branch before it is saved (#67)

### Changed

- Articles and code fixes go to the project's own repository instead of one site set by the
  environment, with a token the GitHub App mints for that repository; `SITE_GITHUB_REPO` is no
  longer read (#67)

### Security

- The production image no longer carries `ops/deploy/.env`: env files at any depth stay out of
  the Docker build context (#67)

## [0.14.0] - 2026-12-11

### Added

- Blog articles can carry three new kinds of figure drawn from their sources: a flow of steps, a
  before and after in rows, and a bar chart whose values are written as the source writes them (#62)

### Changed

- When the site keeps a cover kit in `content/blog/covers/symbols.json`, a blog cover is one
  hand-drawn symbol from that kit on the colour of the article's first topic, and no image model is
  called; a site without the kit keeps covers drawn by the image model (#62)

## [0.13.0] - 2026-12-11

### Added

- Blog articles now carry 1 to 3 topics, chosen by the writer from the list the site keeps in
  `content/blog/topics.json`; a site without that file gets articles with no topics (#59)

## [0.12.0] - 2026-12-11

### Added

- Autopilot for each project, turned on in the Team rules window: the team works alone, blog
  articles publish without approval, and their pull request is merged and promoted to the branch
  the site deploys from, but only while that branch holds nothing but articles (#54)
- On autopilot, every X and LinkedIn card goes to the owner in Slack, signed by the project's
  lead bot, with Publish, Skip and Adjust; a summary of an article waits until the article is
  live, and a card still waiting after 8 hours is sent once more (#54)
- Shared browser profiles: a bot can sign in with a profile named after the account, such as
  `x-yourbrand`, set in its computer panel, so one sign-in serves every bot that names it (#55)
- Each morning LoopGTM checks the X, LinkedIn and Google sign-ins of the shared profiles, and the
  lead bot tells the owner in Slack about each one that is signed out (#55)
- A published blog article also gets a LinkedIn post that sums it up, written by the bot with the
  LinkedIn posts task and ending with the article's address, next to its X thread (#56)

## [0.11.0] - 2026-12-11

### Added

- Approving a blog article puts an X thread that sums it up in the approval queue, with the
  article's link alone in its last post, so the blog goes first and X points to it (#50)

### Changed

- The X post that sums up an article is held back until the article is live on the site, so an X
  post never links a page whose pull request is not merged yet (#50)
- When the team has an X specialist such as Talon, the X posts about articles and releases go to
  the queue under its name, and Talon now plans one blog article a day and owns launches and
  announcements on X (#50)

## [0.10.0] - 2026-12-11

### Added

- Team rules: the owner writes on the Bots page how every bot of the project works, and each bot
  reads them before it answers. They start as LoopGTM's default rules, and the owner can go back to
  them at any time (#46)

### Changed

- By default, bots deliver complete work on their own: they read every source that bears on the
  question, refresh old data and hand the parts that belong to a teammate, asking the owner only for
  decisions, facts and approvals (#46)

### Fixed

- An analyst bot's answer no longer shows an empty table when the model left a Markdown table with
  no values (#46)

## [0.9.0] - 2026-12-11

### Added

- Talon, a suggested teammate for X: it agrees on the week's plan with the owner each Monday, asks
  for the real material behind each post, writes one post a day and queues it for approval (#43)
- Bots with the new `queue_x_post` tool put an X post they wrote themselves in the approval queue,
  after the same checks the X agent's posts pass (#43)

### Changed

- A bot that hands a task to a teammate now gets the teammate's answer back as a message, so it can
  use the result; an answer is never sent back twice (#43)
- X posts follow new writing rules: a short hook the body pays off, one idea per post, no generic
  advice, no hype. Drafts with more than one hashtag or with a link in the first post are refused,
  and a release address goes in its own last post, a reply under the announcement (#43)

## [0.8.0] - 2026-12-10

### Added

- Side by side: a bot's conversation and its browser's screen in one view, opened from the Computer
  tab, from a bar in the chat while the browser is on, or from the link a bot sends when it needs
  the owner. Giving the browser back there tells a bot that was waiting to carry on (#40)

### Changed

- Every bot has its browser by default, the existing ones included, and turns it on without
  waiting for the owner's tap on Telegram or in groups. It still never types a password, and it
  asks the owner in the chat before it publishes, sends, buys or deletes anything. The owner turns
  the browser off per bot on its Computer tab (#40)
- A bot leaves its browser on when it finishes, so the owner can see the page it ended on. Chrome
  still turns off after 15 idle minutes (#40)

### Fixed

- Taking over a bot's browser and giving it back keep the tabs that were open, and the bot goes on
  with the tab in front. Chrome restarted on a blank page before (#40)
- A message sent to a bot shows once while the bot works on a long answer. It showed twice once
  the conversation was read again (#40)

## [0.7.1] - 2026-12-10

### Fixed

- A bot's screen on the Computer tab fits the room under its buttons. It was taller than the tab
  and scrolled Take over and Chrome's address bar out of view when it connected (#37)

## [0.7.0] - 2026-12-10

### Added

- Bots have a browser of their own. A bot with `browser` on its tools turns on its Chrome for a
  goal, opens pages, reads them and fills fields, and asks the owner to take over for a sign in,
  a captcha or a code. On Telegram and in groups the goal waits for the owner's tap. It never
  types into a password field and never reads one. Each bot keeps its own profile, so its logins
  stay between runs; one Chrome runs at a time (#34)
- Each bot has a Computer tab where the owner watches its browser live, takes over keyboard and
  mouse, and gives it back. Only the owner opens it. The link a bot sends when it needs help opens
  that tab (#34)

## [0.6.0] - 2026-12-10

### Added

- Setup has a sign up source per project: the Cloudflare D1 waiting list that Analytics reads its
  sign ups from (`GET`/`PUT /api/projects/:id/signups`) (#25)

### Changed

- Analytics no longer reads `CLOUDFLARE_WEB_ANALYTICS_SITE_TAG` and
  `CLOUDFLARE_WAITLIST_DATABASE_ID`: visits come from the project's own site, and its sign up
  database is set on Setup. A project without one shows visits only, with sign ups left blank
  instead of zero. The log says once when the old variables are still set (#25)

- Release posts on X and LinkedIn now read like a product announcement: they open with
  "Introducing" and the name, say what it is in one sentence, list what it does and end with where
  to get it, with no hype or exclamation marks. Everyday posts keep the brand voice (#30)

### Fixed

- Each project's Analytics and Overview show the visits of its own site. Before, every project
  showed the traffic and sign ups of the one site set in `.env`. A site with no page view in Web
  Analytics now says so instead of showing zero visits (#25)
- Blog articles in the approval queue are shown as formatted text, with headings and links to
  their sources, instead of raw Markdown. X and LinkedIn posts still show the exact text that will
  go out (#26)

## [0.5.0] - 2026-12-10

### Added

- Run the week: one button on the Overview runs the site crawl, the strategy, the news, the SEO
  audit, GEO, the X and LinkedIn posts and the blog article one agent after the other, shows each
  step live, and ends on what the week produced. A project with no GEO question gets five
  suggested ones first. Nothing is published without approval
  (`POST /api/projects/:id/week`, `GET /api/projects/:id/week`) (#27)

### Fixed

- The news read no longer reports "Read 1 sources"; one source and one new story are singular (#27)

## [0.4.2] - 2026-12-09

### Fixed

- The newest release of a repository whose GitHub release list is not sorted by date, such as
  getloopscale/loop-mem, never became posts (#21)

## [0.4.1] - 2026-12-09

### Fixed

- A repository that shipped several releases within 14 days got an X and a LinkedIn post for each
  of them; only its newest release gets posts now (#18)

## [0.4.0] - 2026-12-09

### Added

- Follow GitHub repositories from the Analytics page: each new release becomes an X post and a
  LinkedIn post in the approval queue, and stars, forks, visits, clones and referring sites are
  read every morning and kept past GitHub's 14 day window (#15)

## [0.3.3] - 2026-12-09

## [0.3.2] - 2026-12-09

### Changed

- The panel answers with `X-Robots-Tag: noindex, nofollow`, so search engines list the product page
  at https://www.getloopscale.com/loopgtm/ instead of the sign in screen (#7)

## [0.3.1] - 2026-12-09

### Changed

- The project lives on GitHub again, at `getloopscale/loopgtm`: open pull requests and issues there.
  GitHub Actions is the only CI, and the GitLab pipeline and its mirror to GitHub are gone (#4)

## [0.3.0] - 2026-12-09

### Added

- A task a bot starts from Telegram or from a Slack or Telegram group waits for the owner: the bot
  asks with Approve and Deny buttons in the same conversation, and the task starts only after the
  owner taps Approve. A denial, or a day without an answer, leaves it unstarted, and the bot says
  so. Slack posts the taps to `POST /api/channels/slack-interactions`, the address to set as the
  app's Interactivity Request URL (!116)
- Each bot dreams every night at 03:00 in São Paulo: what the owner told it during the week becomes
  notes in its memory, and a note the owner since corrected is replaced. The `bot-dreams` cron runs
  once across replicas and keeps each bot's diary in `.data/dreams` (!115)
- A bot sets a reminder for itself with `remind_me`, at most 90 days ahead. When it comes, the bot
  answers in the conversation it was set in, and the answer goes to that Telegram topic, Slack
  thread or private chat (!113)
- A routine sends its answer to Slack channels and Telegram groups or topics, as listed in its
  `destinations`, through the gateway's outbox: the answer with the link to it in the panel, then
  each chart and table as an image. A failed send is retried by the `routine-delivery` job, and a
  run whose bot answers `NOTHING_NEW` sends nothing (!112)
- Each bot has a memory in loopmem. It reads the instructions the owner asked it to keep before every
  turn, however long ago they were given, and the notes from the owner's earlier messages that match
  the question. The owner's messages go to the memory through a `remember-owner-message` job, and
  the bot keeps a rule with `remember_instruction`. Messages in Slack count as the owner's only with
  `SLACK_OWNER_USER_ID` set (!111)
- A routine reports each news story once: the addresses it cites are remembered, and its next
  `read_news` leaves those stories out (!111)
- loopmem runs beside the app in the production compose, as the bots' memory, with a pgvector
  Postgres of its own on the compose network only. It embeds on the server and calls Gemini with the
  app's `GEMINI_API_KEY`. A deploy now needs `LOOPMEM_API_KEY` and four database passwords in
  `.env`, the loopmem image built with `ops/deploy/loopmem-image.sh`, and `ops/deploy/backup.sh`
  dumps both databases (!109)
- @gauge and @atlas answer questions about the numbers with figures they cannot make up. They read
  each metric through a catalog of eight (`traffic`, `signups_by_source`, `search`, `published`,
  `keyword_ranks`, `ai_citations`, `post_performance`, `audit_findings`) over complete weeks, and
  write each number as a token the server fills in from the stored result. A number the model types
  itself is sent back for one rewrite, and if it is still there the answer goes out with a "Not
  verified" line naming it. Every result an answer cites is kept with its query and the time it was
  read. On the reference questions with the real model, 12 of 13 now pass in all three runs, against
  7 of 12 before (!98)
- Charts and tables in the answers of @gauge and @atlas: in the panel an interactive chart, a
  sortable table and a CSV download, and each number opens its source, period, query and reading
  time. In Slack the chart is an image block, in Discord its image address, in Telegram a photo;
  tables go as monospace text in Slack and Discord and as an image in Telegram. Each chat answer
  that cites numbers ends with a link to `/answers` in the panel.
  `GET /api/projects/:id/answers/:messageId` and the signed `GET /api/chart-images/:messageId/:ref`
  (!98)
- A "Weekly report" routine for bots that read numbers, on Mondays at 9:00: last week against the
  week before, with a chart of the last 8 weeks and a table of signups by source (!98)
- Overview, the new home of the panel: what waits for the owner (cards to approve, failed cards,
  agent runs that failed in the last day, accounts to connect), the agents' last six runs and new
  cards with their state, last week's visits, sign ups, Google clicks and position next to the week
  before, how often ChatGPT and Gemini cite the site, the posts due in the next 7 days, and the SEO
  audit and tracked keywords. Each block leads to its page, and a week with no data reads "no prior
  week" instead of a zero. `GET /api/projects/:id/overview` (!96)
- Setup shows the Google connection with each permission it grants (Search Console, Google
  Analytics, Google Ads), warns when one is missing, and always offers "Connect Google again".
  Before, the connect link showed only while Google was not connected, so a permission added later
  could not be granted from the panel. `GET /api/google/status`, owner only (!95)
- Keyword research in the CMO chat: the `keyword_research` tool takes words, a competitor page or
  both and lists Google Ads Keyword Planner ideas with their monthly searches and competition, the
  searches the site already shows up for in Search Console, and marks a gap when people search for
  a keyword and no crawled page covers it. Volumes count the United States for a project in English
  and Brazil for one in Portuguese. It needs `GOOGLE_ADS_CUSTOMER_ID` and connecting Google again,
  because the connection now asks for the Google Ads scope (!94)
- Slack and Discord: a connected workspace or server can be locked to one channel from Setup, where
  each row now shows "Answers in" with the channel ID or "Any channel". While locked, the team
  answers only in that channel and its threads; a mention anywhere else and a direct message run no
  model, and the server log says why. This keeps the team private in a workspace or server shared
  with customers. `PATCH /api/projects/:id/slack/workspaces/:teamId` and
  `PATCH /api/projects/:id/discord/guilds/:guildId` set it, owner only (!93)
- Discord: one LoopGTM bot for every server. Each project's Setup page has an "Add to Discord" button
  that links the server to the project, lists the connected servers and disconnects one after a
  confirmation, which also makes the bot leave it. In a channel the team answers a mention of
  `@LoopGTM` in a thread it opens on that message and goes on in the thread without a mention.
  Naming a teammate (`@quill`) picks who answers, as in Slack. Each teammate posts under its own
  name and face through a channel webhook; in a direct message, which has no webhooks, the answer
  opens with the teammate's name (!92)
- Slack: one LoopGTM app for every workspace. Each project's Setup page has an "Add to Slack" button
  that links the workspace to the project, lists the connected workspaces and disconnects one after
  a confirmation. In a channel the team answers a mention of `@LoopGTM` in a thread on that message
  and goes on in the thread without a mention; a direct message to the app is one conversation.
  Naming a teammate (`@quill`) picks who answers, the teammate that last answered in the thread goes
  on, and a short model call picks one for a new thread. The app reacts with 👀 when it starts, and
  each teammate posts under its own name and face, served as a PNG from `/api/avatars` (!91)
- Telegram groups: the owner links a group to a project with a one-time invite link from the app
  (`POST /api/projects/:id/telegram/invites`, valid for one hour), lists the linked groups and
  unlinks one. In a linked group the bot answers when someone mentions it or replies to it. A
  message that names a teammate (`@quill`) goes to that bot, a reply keeps talking to the bot that
  wrote the message, and any other request goes to the teammate a short model call picks. The
  bot reacts with 👀 when it starts, and each answer opens with the teammate's color, name and
  handle. Each group and forum topic has its own conversation, apart from the owner's (!87). A
  group that turns on topics, which Telegram moves to a new chat, keeps its link and its
  conversations (!88)
- Setup has a Telegram block for each project: it names the bot people mention, lists the linked
  groups, makes the invite link with buttons to copy it or open Telegram, and unlinks a group after
  a confirmation. The Bots page links to that block from each team (!89)
- A new way to add a bot: the "+" beside the team opens a window with six suggested teammates
  (Lens, Echo, Herald, Beacon, Tally and Scope) whose job is written already, or a bot the owner
  describes. Either way the owner names it and picks its face from seven shapes and ten colors,
  and the face springs into each new shape while picking (!83)
- A Profile tab in each conversation to change a bot's name, face, role, voice and what it does
  (!83)
- A new bot greets the owner first and learns its job by asking one question at a time, with
  answers the owner can click (or type something else). It saves what it learns to its own role,
  voice and instructions with the `update_my_profile` tool, in the app and on Telegram, and
  proposes a routine that it saves only after the owner says yes (!85)

- Mascots for the bots: each bot on the Bots page has an animated face drawn in SVG, with a shape
  that hints at its job and the color of its stage. It breathes, blinks and glances around, looks
  up while the bot works on an answer, reads along while the answer appears, and follows the
  pointer in the open conversation. A bot that is off sleeps. Motion stops when the system asks
  for reduced motion (!80)
- The team list shows each bot's newest message, its time and how many replies the owner has not
  read; opening the conversation marks them read. Routines move to a tab next to the chat, and a
  message that starts with another bot's handle (`@quill draft a post`) goes to that bot (!80)
- Scout reads X: the `search_x` tool asks xAI's `x_search` a question about the last 7 days and
  returns an answer with the links of the posts it read. Each search is booked on the usage page
  and stops at a month cap, US$10 by default (`XAI_MONTHLY_USD`) (!79)
- A reserve model for the bots: when the main model answers with a usage limit (HTTP 429, a spent
  quota) before the bot called any tool, the turn runs again on `LLM_FALLBACK_MODEL`, by default
  Gemini when `GEMINI_API_KEY` is set. The usage page books the model that answered (!77)
- The bots on Telegram: a message that starts with a bot's handle (`@quill draft a post`) goes to
  that bot instead of the CMO, and every new card of the approval queue reaches the owner's chat
  with Approve and Skip buttons. A press from anyone but the owner decides nothing, and a card
  already decided in the app says so. The webhook now needs `callback_query` in `allowed_updates`
  (!76)
- New bots from a description: the owner describes the bot on the Bots page, a model proposes its
  name, handle, stage, role, voice, instructions, tools and tasks, and the team checks them before
  saving. A team has at most 20 bots, and a bot the owner created can be deleted with its
  conversation and routines; a preset bot is turned off instead (!75)
- Hand-offs between bots: a bot hands a task that belongs to a teammate with the `hand_off` tool,
  and the teammate answers in its own conversation, marked with who asked. A chain stops after
  three hand-offs, a bot that is turned off is refused, and a hand-off never creates a routine
  (!74)
- Routines for each bot: the owner gives a bot an instruction to run on a schedule (every day,
  weekdays, one day a week or a cron expression, at most once an hour), from the Bots page or by
  asking the bot in the chat. Each answer is kept in the bot's conversation, and a routine can be
  run once now, paused or deleted. A routine never publishes: what it writes goes to the approval
  queue (!72)
- A conversation with each bot: the Bots page lists the team and opens a chat with the bot the
  owner picks. The bot answers in its own voice with only its own tools, and the conversation is
  kept per bot. `GET` and `POST /api/projects/:id/bots/:handle/messages` read and continue it; a bot
  that is turned off refuses with 409, and nothing is published from the chat (!71)
- A team of bots per project: Scout, Atlas, Compass, Quill, Pixel, Relay and Gauge, one for each
  stage from trends to measurement, each with a name, a role, a voice, instructions and the tools
  it may use. `GET /api/projects/:id/bots` lists the team and `PATCH /api/projects/:id/bots/:handle`
  changes a bot; a tool no bot has is refused, and none of the tools publishes (!70)
- Metrics of published X posts: every morning LoopGTM reads the impressions, likes, replies,
  reposts, quotes and bookmarks of each X post of the last 30 days. The analytics page lists the
  posts, most engaging first, and the X agent sees how its recent posts did when it writes. A count
  X does not send stays empty instead of zero
- News on your topics: every morning LoopGTM reads your RSS and Atom feeds, Hacker News and
  Reddit for stories on the topics of the content strategy, keeps each story once, and joins the
  same story told by different sources. The strategy page lists the week's stories with the
  sources that confirm each one, and the X and LinkedIn agents may write about them, through the
  approval queue. A source that fails five reads in a row is named in the run result and on the
  page
- LinkedIn posts with images: an approved card publishes its images with their alt text, one as a
  picture and two to twenty as a multi-image post. The LinkedIn agent adds a carousel of 3 to 8
  slides when a post walks through steps, a list or a comparison; each slide is drawn by code from
  the words the agent wrote, and a slide whose text does not fit is sent back to the agent
- A card approved without a time of its own goes out at the first time on its channel at least
  four hours from any other post there, so approving a batch spreads it over the day. Approvals at
  the same moment take turns, and a time the owner set is kept
- Links to the project's site in a published social post carry `utm_source` with the channel,
  `utm_medium=social`, `utm_campaign=loopgtm` and the card id in `utm_content`, so the sign ups a
  post brings count under its channel. A link the owner already tagged stays as written, and the
  length limit is checked on the tagged text (!69)
- Publishing on X through the official API: a card goes out as one post or as a thread, after the
  owner connects X on the Setup page. When X does not answer, LoopGTM reads the account's recent
  posts to learn whether the post went out instead of sending it again, and a later attempt skips
  the posts of a thread already there (!68)
- A card whose publish may have happened now takes what the owner found on the channel: "It went
  out", with the post address, or "It did not go out", which sends it again under a new version so
  the earlier publish can never run twice (#3)
- A marketing mix model on the analytics page: sign ups each channel brought, apart from the base,
  with 90% ranges and a weekly plan to simulate. It stays off until the history holds enough weeks
  and sign ups, and the history is recorded every Monday (!63)
- Figures in technical articles: the writer adds the folder tree, terminal output or code a how-to
  shows, each copied word for word from a cited source and refused otherwise. LoopGTM draws each
  one as a WebP panel, the approval card shows them, and the pull request carries them in both
  languages beside the cover
- A published blog card lists the address of its article in each language and links Brave Search's
  form, since Claude searches the web with Brave and Brave reads no sitemap; the GEO page says the
  same for every new page (!57)

- Sign in to the panel with Google: OpenID Connect with PKCE, state and nonce, through the
  existing Google OAuth client. Only a verified email listed in `GOOGLE_ALLOWED_EMAILS` gets in, as
  the owner (!59)
- The account menu shows the name and photo of whoever signed in with Google or GitHub. The photo
  is served by the panel itself, so the browser still loads no image from another site (!60)

### Changed

- A routine reads and writes a thread of its own. It no longer reads the owner's conversation,
  and its messages no longer push the owner's out of what the bot reads; the app still shows them
  in the conversation (!111)
- Three messages typed in a row in Slack or Telegram get one answer. A message waits 3 seconds for
  the next one of its conversation, each new one restarting the wait up to 12 seconds after the
  first, and the bot then answers them together instead of answering the first alone (!108)
- Messages sent to a bot one after another in the same Slack or Telegram conversation get one
  answer that reads all of them, instead of one answer each (!105)
- The chat with the CMO moved from `/` to `/chat`. The Chat tab, "New chat", the menu and the
  palette lead there, and `G then C` still opens it; `G then H` opens the overview (!96)
- The LoopGTM name at the top of the menu leads to the overview instead of Projects (!97)
- The Bots page fits the window: the page no longer scrolls, the team list and the conversation
  scroll on their own, and the message box stays at the bottom. On a phone the team list and the
  conversation take turns, with a way back to the team. Your messages show in the bot's color
  (!83)
- What fits each channel is checked when a post is written, while the owner edits it (the queue
  shows what is over and holds the save) and again before it is published. X posts are counted the
  way X counts them, with a link as 23 characters and an emoji as 2, and the posts of an X thread
  are separated by a line holding only `---` (!67)
- A new login page: what LoopGTM does and a picture of its approval queue beside the GitHub and
  Google buttons, animated unless the system asks for less motion, and fitted to phones (!61)
- The writer writes a how-to or technical article for developers, with real paths, commands and
  APIs, and keeps everyday words for other articles
- The production image installs the DejaVu fonts, since the slim base ships none and figures are
  drawn as text

### Removed

- The description box under the team list; describing a bot now happens in the New bot window
  (!83)
- Signing in to the panel with `LOOPGTM_PANEL_TOKEN`: the panel is entered only through GitHub or
  Google, so no shared secret can be guessed or leaked from a login form. `POST /api/panel/login`
  is gone, and one of the two sign ins must be configured (!58)
- Publishing without approval: an automation can no longer approve its own drafts. Every card
  waits in the approval queue until a person approves it (!72)

### Fixed

- A tap on a bot's Approve or Deny button in Slack reaches the app: loopzero 0.7.2 reads the
  form-encoded body Slack posts, which the interactivity address answered with 415 before (!118)
- A routine's charts and tables reach Slack as image blocks under one message, where the app's
  token had them refused as file uploads (!116)
- A queue card is marked as sent to Telegram only after Telegram took it, so a restart between the
  two no longer loses the card; a failed send is retried by the `telegram-card` job (!114)
- A deploy no longer cuts off a bot answer in progress. Docker stopped the app after 10 seconds
  and the job worker waited 20, so an answer still being written was lost; the worker now waits up
  to three minutes and the container gets 200 seconds to stop (!106). The server also runs as the
  container's first process instead of under `npx`, which exited on the stop signal and took the
  server down with it in under a second (!107)
- A bot routine whose job failed to be stored stayed "queued" for good: it never ran, and the
  owner could not test it again because a run was still waiting. The run and its job are now written
  in one transaction, so a failure leaves neither and the next minute tries again (!105)
- A message sent to a bot in Slack or Telegram while the app restarted, during a deploy for
  instance, could go unanswered: it was queued only after Slack or Telegram had been told it
  arrived. It is now stored first, and a message that cannot be stored is refused so the platform
  delivers it again. A delivery the platform repeats within a day of the answer gets no second
  answer (!105)
- A chart in a bot answer whose code failed to load showed "Failed to fetch dynamically imported
  module", and every other chart of the page failed until a reload. The load is retried once, and a
  chart that still cannot load says so with a button to try again (!103)
- A conversation with a bot in the panel no longer says "The bot could not answer" when the
  connection drops while the bot works. The server still stores the answer, and the panel now says
  the connection dropped and shows the answer when it arrives (!102)
- A panel link posted in Slack, Discord or Telegram previewed as "LoopZero App, Built with LoopZero":
  the page title and description were still the template's. They now name LoopGTM (!99)
- A bot keeps its conversation after a restart or a deploy, and follows it across the app,
  Telegram, routines and hand-offs: each turn reads the last 20 messages kept for the bot. A turn
  on the reserve model reads the same conversation (!78)
- Scout can read the news it collects: the new `read_news` tool gives the week's top stories on
  the project topics, and existing teams get it on their preset Scout (!73)
- Two video clips asked at the same time could both pass the monthly fal cap: the cost is now
  booked under a lock before fal is asked, and given back only when fal refused the clip at
  submission
- Reading the X account's own posts asks for its fields as `tweet.fields` and, when X refuses that
  name, once more as `post.fields`, since X's documentation uses both; the check after a lost
  answer no longer depends on which one X accepts
- The community agent leaves out a subreddit whose rules Reddit did not return, instead of
  answering it as if it had no rules, and names it in the run result (#2)
- The analytics no longer fail over long ranges: visits are read from Cloudflare in windows it
  accepts, and weeks older than the six months it keeps show "Not kept" instead of a zero (!63, !64)
- The login no longer leaves three 403 errors in the browser console: the panel reads the setup and
  the queue only after the sign in says it is the owner (!62)
- Someone already signed in who opens `/login` is sent to the app instead of seeing the login form
  inside the panel (!60)
- An edit to a blog card in the approval queue reaches both languages: when the English title or
  body changed, the Portuguese version is translated again from it before the pull request opens
  (getloopscale/loopgtm#1)
- The writer sends back an article that leaves a note for an editor in its text, such as an
  editorial review or a to-do, instead of letting it reach the pull request
  (getloopscale/loopgtm#2)

## [0.2.0] - 2026-12-04

### Added

- Rank tracking: each tracked keyword's Google position, clicks and impressions per day from Search
  Console, read daily and on demand, shown on the SEO page and readable from the CMO chat (!34)
- A usage ledger: every model call and paid API call is recorded with its agent, project, tokens
  and cost, unknown prices kept apart, and the Setup page shows the month per agent (!36)
- The CMO chat, and so Claude Code over MCP, can ask the coding agent for a pull request that fixes
  an audit finding or a GEO gap; the audit and GEO reads now carry the ids it needs (!38)
- Team and language: the owner invites GitHub logins to a project as viewers or editors from the
  Setup page. A viewer reads every screen of the project and is refused every change; an editor also
  runs its agents and decides its cards; settings, connections, spending and automations that
  publish on their own stay with the owner. Each project has a language, English or Brazilian
  Portuguese, which the interface, the strategy documents, the GEO fixes and the CMO chat follow (!39)
- LinkedIn publishing: the owner connects a LinkedIn account from the Setup page, and approved cards
  on the LinkedIn channel are posted to it at their time, with the post address stored on the card.
  A refusal from LinkedIn fails the card without a second post; a server error or a dropped
  connection sends it to "needs check" (!40)
- X and LinkedIn agents: each run reads the content strategy and the brand voice and puts new posts
  in the approval queue, in the project language, without repeating the posts of the last three
  weeks. Two X posts or threads, or one LinkedIn post, per run. They can be scheduled on the
  Automations page or started from the CMO chat and over MCP (!41)
- Reddit replies: the community agent searches the last week of Reddit for the content strategy
  topics, reads each subreddit's rules and drafts replies for approval. Each reply ends with a line
  saying the author founded the product, and a reply that links the site where the rules forbid self
  promotion is refused (!43)
- Influencers page: the outreach agent searches the web for people on X and LinkedIn who post for
  the personas and lists each one with the search result it came from. Campaigns move from brief to
  agreed, published and paid, a published step needs the address of the post, and LoopGTM never
  contacts or pays a creator (!44)
- Short videos: the video agent takes phone screenshots of the project site, writes a script for one
  persona and renders it in 9:16, 1:1 and 16:9 with HyperFrames, in a new `renderer` service of the
  production compose file. The Videos page plays each video and offers the files to download; the
  chat and MCP start one with `make_video`, and Automations can schedule it. Nothing is posted (!47)
- A generated clip in short videos: with `FAL_KEY` set, the video agent may ask fal.ai for one 5
  second clip when no screenshot can show a scene. Each prompt is paid once per project, the cost
  goes to the usage ledger, and no clip is asked for once the month would pass
  `LOOPGTM_VIDEO_MONTHLY_USD` (US$20 by default) (!49)

### Fixed

- Every agent that returns a structured answer failed after the model began submitting its answer
  again and again until it ran out of turns. The run now stops on the first valid answer and keeps
  it (!45)
- The writer reads only HTML pages up to 2 MB from its search results, so a huge PDF or text file in
  the results no longer runs the server out of memory (!33)
- GEO asks Gemini to search the web before it answers; left to itself it answered buyer questions
  from memory, with no source to check for the site (!37)
- The LinkedIn agent could run out of turns without a post when its answer did not pass the check;
  it now returns one post per item, in a single text field (!42)

## [0.1.0] - 2026-12-03

### Added

- Agents run on the owner's ChatGPT subscription, connected once from the Setup screen with the
  Codex device login (!7, !9, !10)
- Projects, one per site, and a crawl of every page in the site's sitemap with status, title,
  description, headings and text (!8)
- Six strategy documents written from the crawl: product, marketing strategy, competitors, brand
  voice, content strategy and design guide (!11)
- The panel interface, with web search through a bundled SearXNG (!12)
- A daily approval queue where every agent's draft is approved, edited or skipped, and a chat with
  the CMO that reads the project's documents, crawl and audit and starts any agent's task (!13)
- Strategy, calendar and automation screens, with a schedule per agent and its run history (!14, !17)
- An SEO audit per page with suggested fixes and PageSpeed scores (!15)
- GEO tracking: each prompt is asked of several AI assistants, recording whether the site is cited,
  whether the brand is named and which competitors are cited instead (!16, !20)
- Blog articles written from the content strategy, published as a pull request on the site's
  repository, and pull requests that fix audit findings (!18, !19)
- The CMO chat answers the owner on Telegram, and only the owner (!21)
- A single server deploy with Docker Compose, Postgres, SearXNG and Caddy for HTTPS (!22)
- An analytics page per project with weekly visits, sign ups by source, conversion, Google
  clicks, impressions and average position, and what each agent published (!23, !24, !28)
- The CMO chat over MCP, for Claude Code and other MCP clients, signed in with its own token (!25)
- Sign in to the panel with GitHub, limited to the accounts listed by the owner (!26)
- The CMO chat reads the project's analytics (!29)

[Unreleased]: https://github.com/getloopscale/loopgtm/compare/v0.77.0...develop
[0.77.0]: https://github.com/getloopscale/loopgtm/compare/v0.76.0...v0.77.0
[0.76.0]: https://github.com/getloopscale/loopgtm/compare/v0.75.0...v0.76.0
[0.75.0]: https://github.com/getloopscale/loopgtm/compare/v0.74.0...v0.75.0
[0.74.0]: https://github.com/getloopscale/loopgtm/compare/v0.73.0...v0.74.0
[0.73.0]: https://github.com/getloopscale/loopgtm/compare/v0.72.0...v0.73.0
[0.72.0]: https://github.com/getloopscale/loopgtm/compare/v0.71.0...v0.72.0
[0.71.0]: https://github.com/getloopscale/loopgtm/compare/v0.70.0...v0.71.0
[0.70.0]: https://github.com/getloopscale/loopgtm/compare/v0.69.0...v0.70.0
[0.69.0]: https://github.com/getloopscale/loopgtm/compare/v0.68.0...v0.69.0
[0.68.0]: https://github.com/getloopscale/loopgtm/compare/v0.67.0...v0.68.0
[0.67.0]: https://github.com/getloopscale/loopgtm/compare/v0.66.0...v0.67.0
[0.66.0]: https://github.com/getloopscale/loopgtm/compare/v0.65.0...v0.66.0
[0.65.0]: https://github.com/getloopscale/loopgtm/compare/v0.64.0...v0.65.0
[0.64.0]: https://github.com/getloopscale/loopgtm/compare/v0.63.0...v0.64.0
[0.63.0]: https://github.com/getloopscale/loopgtm/compare/v0.62.2...v0.63.0
[0.62.2]: https://github.com/getloopscale/loopgtm/compare/v0.62.1...v0.62.2
[0.62.1]: https://github.com/getloopscale/loopgtm/compare/v0.62.0...v0.62.1
[0.62.0]: https://github.com/getloopscale/loopgtm/compare/v0.61.3...v0.62.0
[0.61.3]: https://github.com/getloopscale/loopgtm/compare/v0.61.2...v0.61.3
[0.61.2]: https://github.com/getloopscale/loopgtm/compare/v0.61.1...v0.61.2
[0.61.1]: https://github.com/getloopscale/loopgtm/compare/v0.61.0...v0.61.1
[0.61.0]: https://github.com/getloopscale/loopgtm/compare/v0.60.5...v0.61.0
[0.60.5]: https://github.com/getloopscale/loopgtm/compare/v0.60.4...v0.60.5
[0.60.4]: https://github.com/getloopscale/loopgtm/compare/v0.60.3...v0.60.4
[0.60.3]: https://github.com/getloopscale/loopgtm/compare/v0.60.2...v0.60.3
[0.60.2]: https://github.com/getloopscale/loopgtm/compare/v0.60.1...v0.60.2
[0.60.1]: https://github.com/getloopscale/loopgtm/compare/v0.60.0...v0.60.1
[0.60.0]: https://github.com/getloopscale/loopgtm/compare/v0.59.0...v0.60.0
[0.59.0]: https://github.com/getloopscale/loopgtm/compare/v0.58.0...v0.59.0
[0.58.0]: https://github.com/getloopscale/loopgtm/compare/v0.57.1...v0.58.0
[0.57.1]: https://github.com/getloopscale/loopgtm/compare/v0.57.0...v0.57.1
[0.57.0]: https://github.com/getloopscale/loopgtm/compare/v0.56.0...v0.57.0
[0.56.0]: https://github.com/getloopscale/loopgtm/compare/v0.55.1...v0.56.0
[0.55.1]: https://github.com/getloopscale/loopgtm/compare/v0.55.0...v0.55.1
[0.55.0]: https://github.com/getloopscale/loopgtm/compare/v0.54.0...v0.55.0
[0.54.0]: https://github.com/getloopscale/loopgtm/compare/v0.53.0...v0.54.0
[0.53.0]: https://github.com/getloopscale/loopgtm/compare/v0.52.0...v0.53.0
[0.52.0]: https://github.com/getloopscale/loopgtm/compare/v0.51.0...v0.52.0
[0.51.0]: https://github.com/getloopscale/loopgtm/compare/v0.50.0...v0.51.0
[0.50.0]: https://github.com/getloopscale/loopgtm/compare/v0.49.0...v0.50.0
[0.49.0]: https://github.com/getloopscale/loopgtm/compare/v0.48.0...v0.49.0
[0.48.0]: https://github.com/getloopscale/loopgtm/compare/v0.47.0...v0.48.0
[0.47.0]: https://github.com/getloopscale/loopgtm/compare/v0.46.0...v0.47.0
[0.46.0]: https://github.com/getloopscale/loopgtm/compare/v0.45.0...v0.46.0
[0.45.0]: https://github.com/getloopscale/loopgtm/compare/v0.44.0...v0.45.0
[0.44.0]: https://github.com/getloopscale/loopgtm/compare/v0.43.0...v0.44.0
[0.43.0]: https://github.com/getloopscale/loopgtm/compare/v0.42.1...v0.43.0
[0.42.1]: https://github.com/getloopscale/loopgtm/compare/v0.42.0...v0.42.1
[0.42.0]: https://github.com/getloopscale/loopgtm/compare/v0.41.0...v0.42.0
[0.41.0]: https://github.com/getloopscale/loopgtm/compare/v0.40.3...v0.41.0
[0.40.3]: https://github.com/getloopscale/loopgtm/compare/v0.40.2...v0.40.3
[0.40.2]: https://github.com/getloopscale/loopgtm/compare/v0.40.1...v0.40.2
[0.40.1]: https://github.com/getloopscale/loopgtm/compare/v0.40.0...v0.40.1
[0.40.0]: https://github.com/getloopscale/loopgtm/compare/v0.39.1...v0.40.0
[0.39.1]: https://github.com/getloopscale/loopgtm/compare/v0.39.0...v0.39.1
[0.39.0]: https://github.com/getloopscale/loopgtm/compare/v0.38.0...v0.39.0
[0.38.0]: https://github.com/getloopscale/loopgtm/compare/v0.37.1...v0.38.0
[0.37.1]: https://github.com/getloopscale/loopgtm/compare/v0.37.0...v0.37.1
[0.37.0]: https://github.com/getloopscale/loopgtm/compare/v0.36.0...v0.37.0
[0.36.0]: https://github.com/getloopscale/loopgtm/compare/v0.35.0...v0.36.0
[0.35.0]: https://github.com/getloopscale/loopgtm/compare/v0.34.0...v0.35.0
[0.34.0]: https://github.com/getloopscale/loopgtm/compare/v0.33.1...v0.34.0
[0.33.1]: https://github.com/getloopscale/loopgtm/compare/v0.33.0...v0.33.1
[0.33.0]: https://github.com/getloopscale/loopgtm/compare/v0.32.1...v0.33.0
[0.32.1]: https://github.com/getloopscale/loopgtm/compare/v0.32.0...v0.32.1
[0.32.0]: https://github.com/getloopscale/loopgtm/compare/v0.31.2...v0.32.0
[0.31.2]: https://github.com/getloopscale/loopgtm/compare/v0.31.1...v0.31.2
[0.31.1]: https://github.com/getloopscale/loopgtm/compare/v0.31.0...v0.31.1
[0.31.0]: https://github.com/getloopscale/loopgtm/compare/v0.30.0...v0.31.0
[0.30.0]: https://github.com/getloopscale/loopgtm/compare/v0.29.0...v0.30.0
[0.29.0]: https://github.com/getloopscale/loopgtm/compare/v0.28.0...v0.29.0
[0.28.0]: https://github.com/getloopscale/loopgtm/compare/v0.27.0...v0.28.0
[0.27.0]: https://github.com/getloopscale/loopgtm/compare/v0.26.0...v0.27.0
[0.26.0]: https://github.com/getloopscale/loopgtm/compare/v0.25.0...v0.26.0
[0.25.0]: https://github.com/getloopscale/loopgtm/compare/v0.24.1...v0.25.0
[0.24.1]: https://github.com/getloopscale/loopgtm/compare/v0.24.0...v0.24.1
[0.24.0]: https://github.com/getloopscale/loopgtm/compare/v0.23.1...v0.24.0
[0.23.1]: https://github.com/getloopscale/loopgtm/compare/v0.23.0...v0.23.1
[0.23.0]: https://github.com/getloopscale/loopgtm/compare/v0.22.0...v0.23.0
[0.22.0]: https://github.com/getloopscale/loopgtm/compare/v0.21.0...v0.22.0
[0.21.0]: https://github.com/getloopscale/loopgtm/compare/v0.20.0...v0.21.0
[0.20.0]: https://github.com/getloopscale/loopgtm/compare/v0.19.0...v0.20.0
[0.19.0]: https://github.com/getloopscale/loopgtm/compare/v0.18.0...v0.19.0
[0.18.0]: https://github.com/getloopscale/loopgtm/compare/v0.17.0...v0.18.0
[0.17.0]: https://github.com/getloopscale/loopgtm/compare/v0.16.0...v0.17.0
[0.16.0]: https://github.com/getloopscale/loopgtm/compare/v0.15.0...v0.16.0
[0.15.0]: https://github.com/getloopscale/loopgtm/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/getloopscale/loopgtm/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/getloopscale/loopgtm/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/getloopscale/loopgtm/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/getloopscale/loopgtm/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/getloopscale/loopgtm/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/getloopscale/loopgtm/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/getloopscale/loopgtm/compare/v0.7.1...v0.8.0
[0.7.1]: https://github.com/getloopscale/loopgtm/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/getloopscale/loopgtm/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/getloopscale/loopgtm/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/getloopscale/loopgtm/compare/v0.4.2...v0.5.0
[0.4.2]: https://github.com/getloopscale/loopgtm/compare/v0.4.1...v0.4.2
[0.4.1]: https://github.com/getloopscale/loopgtm/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/getloopscale/loopgtm/compare/v0.3.3...v0.4.0
[0.3.3]: https://github.com/getloopscale/loopgtm/compare/v0.3.2...v0.3.3
[0.3.2]: https://github.com/getloopscale/loopgtm/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/getloopscale/loopgtm/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/getloopscale/loopgtm/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/getloopscale/loopgtm/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/getloopscale/loopgtm/releases/tag/v0.1.0
