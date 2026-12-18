# Accounts and keys

Each integration reads its credentials from `.env`, which git ignores. Nothing here goes into a
commit, a log line or the database. Callback URLs below are for local development on
`http://localhost:3000`; register the same path on any other local port you run on, and the deploy
(see Deploy in the README) adds its own domain to each app.

Portal screens change. When a step here does not match what you see, the scope or product name is
what matters.

## GitHub sign in (module 25)

1. In the settings of the organization (or your account), open **Developer settings**, **OAuth
   Apps**, and register a new app with the callback
   `https://<your-domain>/api/auth/github/callback`. For local development add
   `http://localhost:3000/api/auth/github/callback` as a second redirect URI.
2. Generate a client secret and put the pair in `.env`, with the GitHub logins allowed in:

```bash
GITHUB_OAUTH_CLIENT_ID=
GITHUB_OAUTH_CLIENT_SECRET=
GITHUB_ALLOWED_LOGINS=
```

LoopGTM asks only for `read:user`, to learn the login. An account outside the list is sent back to
the login page. GitHub and Google (next section) are the only ways into the panel, so set up at
least one of them or nobody can sign in. Turn on two-factor authentication on every account in
either list: the panel trusts the provider's check and asks for nothing else.

## Sign in with Google

Google sign in reuses the OAuth client of the Search Console connection below, so set that client up
first. Then add this redirect URI to it, plus `http://localhost:3000/api/auth/google/callback` for
local development:

`https://<your-domain>/api/auth/google/callback`

and list the Google accounts allowed in as the owner:

```bash
GOOGLE_ALLOWED_EMAILS=
```

LoopGTM asks only for `openid email`, with PKCE, a state and a nonce. A Google account gets in only
when Google says its email is verified and the email is on the list. While the client's audience is
in **Testing**, the account must also be one of its test users.

## Google Search Console, Analytics and PageSpeed (modules 8, 9, 20)

1. In the [Google Cloud console](https://console.cloud.google.com/), create a project (or reuse
   one) and enable the **Google Search Console API** and the **Google Analytics Data API**.
2. Under **Google Auth Platform**, set the audience to **External** in **Testing** and add your
   own Google account as a test user. A single owner does not need Google's verification.
3. Create an **OAuth client ID** of type **Web application** with this redirect URI:
   `http://localhost:3000/api/connect/google/callback`
4. Put the client in `.env`:

```bash
GOOGLE_OAUTH_CLIENT_ID=
GOOGLE_OAUTH_CLIENT_SECRET=
```

LoopGTM asks for `webmasters.readonly`, `analytics.readonly` and `adwords` (below). Add
`https://<your-domain>/api/connect/google/callback` as a redirect URI for the deployed app, then
press **Connect Google** on the Setup page once. The same block lists which permissions the
connection grants and keeps a button to connect again. The tokens are kept in the LoopZero credential
file `google.json` (mode 0600) next to the ChatGPT login, never in the database.

### Keyword Planner (module 7)

The keyword research tool reads monthly search volume from the Google Ads Keyword Planner with the
same Google connection. Since September 2026 the Google Ads API takes no developer token: the access
level belongs to the Google Cloud project that owns the OAuth client.

1. In that project, enable the **Google Ads API** and ask for **Basic** access on its overview page.
   Google reviews the request; the default level, Explorer, cannot call the Keyword Planner.
2. Put the Google Ads account the ideas are planned in into `.env`, ten digits with or without
   dashes. When the call goes through a manager account, name the manager too:

```bash
GOOGLE_ADS_CUSTOMER_ID=
# GOOGLE_ADS_LOGIN_CUSTOMER_ID=
```

3. Press **Connect Google again** on the Setup page. Google Ads has no read-only scope, so the consent screen asks to
   manage the Google Ads account; LoopGTM only reads keyword ideas with it. A connection made before
   this scope existed shows Google Ads as missing on Setup, and the tool answers that Google has to
   be connected again.

In the same project, enable the **PageSpeed Insights API** and create an **API key** restricted to
it, for the speed scores of the SEO audit (module 9). Without a key the API shares one daily quota
with every caller, and on 2026-12-03 it answered 429 on the first request.

```bash
PAGESPEED_API_KEY=
```

## X (modules 13, 14)

1. In the [X developer portal](https://developer.x.com/), create a project and an app.
2. Under **User authentication settings**, turn on OAuth 2.0, type **Web App**, permissions
   **Read and write**, callback `http://localhost:3000/api/connect/x/callback`. In production add
   the callback on the deployed domain too, for example
   `https://gtm.getloopscale.com/api/connect/x/callback`.
3. Put the OAuth 2.0 client in `.env`:

```bash
X_CLIENT_ID=
X_CLIENT_SECRET=
```

Scopes: `tweet.read tweet.write users.read media offline.access`.

4. Buy credits at console.x.com, then open the Setup page and click **Connect X**. Approved cards on
   the `x` channel then publish as that account, a thread as replies to its first post.

When X does not answer a post, LoopGTM reads the account's posts of the last ten minutes to learn
whether it went out, and a later attempt reads the last seven days so it skips the posts already
there. Those reads also spend credits.

Since late 2026 the X API is pay per use: you buy credits at [console.x.com](https://console.x.com/)
and each call spends them, so posting costs money from the first post. Apps created on or after
2026-12-01 cannot use OAuth 1.0a; LoopGTM uses OAuth 2.0 only. The console also shows app-only
keys; LoopGTM does not need them.

## LinkedIn (modules 13, 15)

1. In [LinkedIn Developers](https://www.linkedin.com/developers/apps), create an app tied to a
   company page.
2. Under **Products**, add **Share on LinkedIn** and **Sign In with LinkedIn using OpenID Connect**.
3. Under **Auth**, add the redirect URL `http://localhost:3000/api/connect/linkedin/callback`.

```bash
LINKEDIN_CLIENT_ID=
LINKEDIN_CLIENT_SECRET=
```

Scopes: `openid profile w_member_social`. Posts go to the profile of the person who connects.

## Meta: Facebook Page and Instagram (modules 13, 17)

1. In [Meta for Developers](https://developers.facebook.com/apps), create an app with the use
   cases **Manage everything on your Page** and **Manage messaging and content on Instagram**. Add
   **Create and manage ads with the Marketing API** too if you want module 17 on Meta.
2. Add the redirect URI `http://localhost:3000/api/connect/meta/callback`.
3. Posting for real needs Meta's app review for `pages_manage_posts`,
   `instagram_content_publish` and `pages_show_list`, and business verification. Start it early.

```bash
META_APP_ID=
META_APP_SECRET=
```

## TikTok (module 13)

1. In [TikTok for Developers](https://developers.tiktok.com/), create an app and add **Login Kit**
   and the **Content Posting API**, with the scopes `user.info.basic`, `user.info.profile` and
   `video.upload`.
2. Add the redirect URI on the deployed domain, for example
   `https://gtm.getloopscale.com/api/connect/tiktok/callback`. TikTok takes only `https` URIs, so a
   local run cannot connect.
3. Put the app keys in `.env`:

```bash
TIKTOK_CLIENT_KEY=
TIKTOK_CLIENT_SECRET=
```

Until TikTok reviews the app, only its sandbox can sign in, and only the accounts listed under
**Target users** in the sandbox settings. Put the sandbox keys in `.env` and turn sandbox mode on:

```bash
TIKTOK_SANDBOX=1
TIKTOK_SANDBOX_CLIENT_KEY=
TIKTOK_SANDBOX_CLIENT_SECRET=
```

Once the review passes, remove `TIKTOK_SANDBOX` and connect each account again: tokens from the
sandbox do not work with the production keys.

4. Open the Setup page while signed in to the account on tiktok.com and click **Connect TikTok**.
   Sign out, sign in to the next account and connect again: each account keeps its own tokens.

With `video.upload`, a video goes to the account's TikTok inbox as a draft, and you post it from
the app. TikTok keeps at most five drafts per account that have not been posted in 24 hours.

Posting directly needs `video.publish` and an audit by TikTok. Until the app passes it, direct posts
can only be private to the account, and they stay private. After the audit, set
`TIKTOK_DIRECT_POST=1` and connect each account again so it grants the new scope.

## Telegram (module 4)

1. Talk to [@BotFather](https://t.me/BotFather), send `/newbot` and keep the token it returns.
2. Send any message to [@userinfobot](https://t.me/userinfobot) to learn your numeric user id. The
   bot answers that id only.

```bash
TELEGRAM_BOT_TOKEN=
TELEGRAM_OWNER_ID=
TELEGRAM_WEBHOOK_SECRET=
# Only with more than one project: the project whose bots answer in the owner's private chat.
TELEGRAM_PROJECT_ID=
```

`TELEGRAM_WEBHOOK_SECRET` is any long random string. Telegram only reaches a public HTTPS address,
so point the bot at LoopGTM's deployed domain, or at a temporary tunnel while you test:

```bash
curl "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setWebhook" \
  --data-urlencode "url=https://<your-domain>/api/channels/telegram" \
  --data-urlencode "secret_token=$TELEGRAM_WEBHOOK_SECRET" \
  -d 'allowed_updates=["message","callback_query"]'
```

`callback_query` carries the presses on the Approve and Skip buttons; without it the buttons do
nothing. A delivery without the secret gets 401. Messages from anyone but the owner get no answer
and never reach the model, and their button presses decide nothing.

A message that starts with a bot's handle goes to that bot (`@quill draft a post on the launch`);
any other message goes to the CMO. Every new card of the approval queue reaches the owner's chat
within a minute, with Approve and Skip buttons.

### Groups

A project's team also works in Telegram groups. On the project's Telegram page, the owner makes an
invite link, which works once, for an hour. It opens Telegram, lets the owner pick a group and adds
the bot there with the code, and that group is then linked to the project. Nothing goes in the
environment.

In a linked group the bot answers only a message that mentions it (`@yourbot how did the launch
post do?`) or replies to one of its messages. Everything else people say to each other is left
alone and runs no model. A teammate's handle after the mention picks who answers
(`@yourbot @gauge numbers for last week`); a reply keeps going with the teammate that wrote the
message; with no handle, a short model call picks the teammate whose job it is. Each answer starts
with the teammate's color, name and handle, and each group, and each topic of a forum group, keeps
its own conversation, apart from the owner's.

Telegram's privacy mode, on by default, delivers commands and replies to a bot but not a plain
mention. Turn it off with BotFather (`/setprivacy`, then Disable) or make the bot an admin of the
group; either way the bot reads every message of the group and answers only the ones for it.
Telegram applies the change to a group as soon as it is made; the bot does not need to be added
again.

Turning on topics makes Telegram move a group to a new supergroup with another chat id. The link
and the group's conversations follow it, so there is nothing to link again.

People in a linked group can run the project's bots, so link only groups whose members you trust.
Profiles and routines change only in the app.

## Slack

One Slack app serves every workspace: each project's Setup page has an "Add to Slack" button, and
the workspace that adds the app is linked to that project. Create the app once at
[api.slack.com/apps](https://api.slack.com/apps) with "From a manifest", using LoopGTM's domain:

```yaml
display_information:
  name: LoopGTM
features:
  bot_user:
    display_name: LoopGTM
    always_online: true
oauth_config:
  redirect_urls:
    - https://<your-domain>/api/connect/slack/callback
  scopes:
    bot:
      - chat:write
      - chat:write.customize
      - reactions:write
      - channels:history
      - groups:history
      - im:history
      - users:read
settings:
  event_subscriptions:
    request_url: https://<your-domain>/api/channels/slack
    bot_events:
      - message.channels
      - message.groups
      - message.im
  org_deploy_enabled: false
  socket_mode_enabled: false
  token_rotation_enabled: false
```

Then copy three values from the app's Basic Information page:

```bash
SLACK_CLIENT_ID=
SLACK_CLIENT_SECRET=
SLACK_SIGNING_SECRET=
```

Optionally, your own Slack member id (in Slack, your profile, then "Copy member ID"). The bots keep
what you write in Slack in their memory only when it is set; messages from anyone else never are:

```bash
SLACK_OWNER_USER_ID=
```

Slack checks the events address with a signed request before it saves it, so the deploy with these
values has to be up first. A delivery without a valid signature gets 401. To let people outside your
own workspace add the app, turn on "Manage Distribution" in the app.

Each workspace's bot token goes to `<LOOPZERO_AUTH_HOME>/.loopzero/slack/`, one 0600 file per
workspace, and never to the database. Disconnecting a workspace in Setup blanks its token; the app
stays in the workspace until someone removes it there.

In a workspace, invite the app to a channel (`/invite @LoopGTM`). The team answers a message that
mentions `@LoopGTM`, in a thread on that message, and goes on answering in that thread without a
mention. A thread no teammate answered in, and the rest of the channel, run no model. Naming a
teammate after the mention picks who answers (`@LoopGTM @gauge numbers for last week`); with no
name, the teammate that last answered in the thread goes on, and a new thread goes to the teammate
a short model call picks. A direct message to the app is one conversation. Each teammate posts
under its own name and face (the `chat:write.customize` scope); the face is a PNG at
`/api/avatars/<shape>-<color>-<0|1>.png`, public so Slack can fetch it.

People in a connected workspace can run the project's bots. In a workspace shared with people
outside the team, such as a customer community, lock it to one channel: in Setup, "Choose one
channel" on the workspace's row takes the channel ID (channel details in Slack, it starts with C).
Make that a private channel with only the team in it. While locked, the team answers only in that
channel and its threads, a mention in any other channel and a direct message to the app run no
model, and the log names the channel the workspace is locked to.

## Discord

One Discord bot serves every server: each project's Setup page has an "Add to Discord" button, and
the server that adds the bot is linked to that project. Create the application once at
[discord.com/developers/applications](https://discord.com/developers/applications):

1. New Application, named LoopGTM.
2. On the Bot page, turn on the Message Content Intent. Without it Discord delivers every message
   with empty text, and the team answers nothing.
3. On the OAuth2 page, add the redirect `https://<your-domain>/api/connect/discord/callback`.
4. Copy three values: the Client ID and Client Secret from the OAuth2 page, and the token from the
   Bot page (Reset Token shows it once).

```bash
DISCORD_CLIENT_ID=
DISCORD_CLIENT_SECRET=
DISCORD_BOT_TOKEN=
```

The bot holds one connection to Discord from the server process, opened by `loopzero start` when
`DISCORD_BOT_TOKEN` is set, so run a single LoopGTM process with the token: a second one would
answer every message twice. Linking a server keeps nothing secret, since the one token serves
every server; the link is a row in `discord_guilds`. Disconnecting a server in Setup removes the row
and the bot leaves the server.

The install asks for the permissions the team uses: see and send messages, send in threads, start
public threads, read the history, add reactions and manage webhooks. The owner who adds the bot
needs the Manage Server permission in that server.

In a server, the team answers a message that mentions `@LoopGTM` in a channel the bot can see: it
opens a thread on that message and answers there, and goes on answering in that thread without a
mention. A thread no teammate answered in, and the rest of the channel, run no model. Naming a
teammate after the mention picks who answers (`@LoopGTM @gauge numbers for last week`); with no
name, the teammate that last answered in the thread goes on, and a new thread goes to the teammate
a short model call picks. Each teammate posts under its own name and face through a webhook the
bot makes in the channel; the face is the same public PNG Slack uses.

A direct message to the bot is one conversation. Discord has no webhooks there, so the answer comes
from the bot with the teammate's name in bold at the top. A direct message names no server, so it
reaches a project only while the servers linked to Discord all belong to one project; otherwise it
is left unanswered and the log says why.

People in a connected server can run the project's bots. In a server shared with people outside
the team, lock it to one channel: in Setup, "Choose one channel" on the server's row takes the
channel ID (Copy Channel ID in Discord, with Developer Mode on). Make that a private channel only
the team can see. While locked, the team answers only in that channel and the threads opened in it,
and a mention anywhere else runs no model. Anyone in the server can send the bot a direct message,
so a direct message reaches no project while one of its servers is locked.

## xAI (module 26, Scout)

Scout reads what people say on X with xAI's `x_search` tool. In the [xAI console](https://console.x.ai),
create a Grok API key (a requests-per-minute limit of 30 is enough) and add credit.

```bash
XAI_API_KEY=
```

A search costs about US$0.10 (US$5 per 1,000 posts read, plus tokens). `XAI_MONTHLY_USD` caps the
month, 10 by default; the cap is checked before each search, so a month can pass it by one search.

## Cloudflare (module 20)

1. In [API tokens](https://dash.cloudflare.com/profile/api-tokens), create a custom token with
   **Account Analytics: Read** and **D1: Read** on the account that holds the sites.
2. The account id is on the account's overview page.

```bash
CLOUDFLARE_API_TOKEN=
CLOUDFLARE_ACCOUNT_ID=
```

Each project gets the visits that Web Analytics recorded for its own site: the host of its address,
with and without `www.`. Add the site to Web Analytics in the same account; a project whose host has
no page view in the period shows that instead of zero visits.

Sign ups are set per project. In Setup, paste the ID of the project's waiting list D1 database
(shown on the database's page in the Cloudflare dashboard). Without it, Analytics shows visits only.
The page reads, from the `waitlist` table, only the number of sign ups per day and `utm_source`. No
address or note leaves the database.

`CLOUDFLARE_WEB_ANALYTICS_SITE_TAG` and `CLOUDFLARE_WAITLIST_DATABASE_ID` were read up to 0.5.0, and
every project showed that one site. They are ignored now, and the log says so once when they are
still set.

## Reddit (module 16)

1. In [Reddit apps](https://www.reddit.com/prefs/apps), create an app of type **web app** with the
   redirect URI `http://localhost:3000/api/connect/reddit/callback`.
2. Reddit limits commercial use of its API; read its current terms before going past drafts.

```bash
REDDIT_CLIENT_ID=
REDDIT_CLIENT_SECRET=
```

## AI assistants for GEO tracking (module 10)

GEO tracking always asks ChatGPT through the subscription. Each key adds another assistant:

- **Gemini**, grounded on Google Search: create a key in [Google AI Studio](https://aistudio.google.com/apikey).
  New keys start with `AQ.`, and a paid tier may ask for prepaid credit first. The model defaults
  to the `gemini-flash-latest` alias, because Google retires pinned Flash versions for new keys
  (`gemini-2.5-flash` answered 404 on 2026-12-03); set `GEO_GEMINI_MODEL` to pin one.
- **Perplexity**: create a key under **API** in the [Perplexity settings](https://www.perplexity.ai/settings/api)
  and add credit. The model defaults to `sonar`.
- **Any other assistant** through [OpenRouter](https://openrouter.ai/keys): list model ids in
  `GEO_OPENROUTER_MODELS`; each one is asked with OpenRouter's web search.

Each answer costs money on these three; check the current prices before turning one on.

```bash
GEMINI_API_KEY=
PERPLEXITY_API_KEY=
OPENROUTER_API_KEY=
GEO_OPENROUTER_MODELS=
```

## Web search

SearXNG runs in `compose.yaml` and needs no account; see `.env.example`. On a server its
engines get blocked: on 2026-12-04 DuckDuckGo answered the production IP with a CAPTCHA and the Google
engine ran out of its daily quota, so every search came back empty.

For steady results, use Tavily. Its Researcher plan is free, with 1,000 credits a month and no card
(read on tavily.com/pricing on 2026-12-04); one search costs about one credit.

1. Sign up at app.tavily.com and copy the API key shown at the end of the onboarding. It is shown
   once.
2. In `.env`, set `LOOPZERO_SEARCH=tavily` and `TAVILY_API_KEY`. Without `LOOPZERO_SEARCH`, the
   production compose keeps SearXNG.

## fal.ai, for a generated clip in a short video (module 18)

Most videos need no account: they are rendered from screenshots of the site. When a scene needs
footage no screenshot can show, the video agent may ask fal.ai for one 5 second clip. Without `FAL_KEY` it never does.

On 2026-12-04 fal.ai's page priced Kling 4.0 Flash (`kling/v4/flash/text-to-video`, 720p) at
US$0.094 a second, so a clip costs about US$0.47. Each prompt is paid once per project and the file
is reused, and the agent stops asking for clips when the month's fal cost in the usage ledger
reaches `LOOPGTM_VIDEO_MONTHLY_USD` (US$20 by default).

1. Sign up at fal.ai, add credit in Billing, and create a key under API Keys. It is shown once.
2. In `.env`, set `FAL_KEY`. To change the model or the price the cap counts with, set
   `FAL_VIDEO_MODEL` and `FAL_VIDEO_USD_PER_SECOND` from the model's page.

## ElevenLabs, for narrated short videos (module 18)

A project's videos are silent until its owner turns on Narration on the Videos page. A narrated
video has a voice that reads one short line over each part and, if the owner asks, an instrumental
score under it. Without `ELEVENLABS_API_KEY` the card says the instance cannot narrate, and every
video stays silent.

On 2026-12-14 ElevenLabs priced speech at US$0.08 per 1,000 characters and music at US$0.15 a
minute; a 26 second test video with five lines and a score cost US$0.09. Each line and each score
is paid once and reused, and a video comes out silent, with a warning in its checks, when the
month's ElevenLabs cost in the usage ledger would pass `LOOPGTM_VOICE_MONTHLY_USD` (US$10 by
default). The cap counts every project together, since they share the key. Music for commercial
use needs a paid plan (Starter or above).

1. Sign up at elevenlabs.io and create an API key with access to Text to Speech and Music.
2. In `.env`, set `ELEVENLABS_API_KEY`. To change the models or the prices the cap counts with, set
   `ELEVENLABS_TTS_MODEL`, `ELEVENLABS_MUSIC_MODEL`, `ELEVENLABS_USD_PER_1K_CHARS` and
   `ELEVENLABS_USD_PER_MUSIC_MINUTE`.

## GitHub App, for articles and code fixes (modules 11 and 12)

LoopGTM talks to GitHub through its own GitHub App. Each project connects its own repository in
Setup, under Repository, and an approved blog card or a code fix becomes a pull request there. A
blog article's branch `blog/<slug>` holds `content/blog/en/<slug>.md`, `content/blog/pt-br/<slug>.md`
and `public/blog/<slug>.webp`. Merging it is the owner's step, unless the project is on autopilot.

The App's token is minted for one repository at a time and lasts an hour, and its rate limit is the
App's own, not shared with anyone's personal token.

1. In the settings of the organization (or your account), open **Developer settings**, **GitHub
   Apps**, and create a new app. Make it installable on any account, so customers can install it.
2. Turn the webhook off. Give it these repository permissions and no others: **Contents** read and
   write, **Pull requests** read and write, **Metadata** read.
3. Note the App ID and the slug (the last part of the App's public page,
   `https://github.com/apps/<slug>`).
4. Under **Private keys**, generate a key. GitHub downloads a `.pem` file; that file is the only
   copy. Keep it outside the repository, readable by the app only.
5. Put the three values in `.env`:

```bash
GITHUB_APP_ID=
GITHUB_APP_SLUG=
GITHUB_APP_PRIVATE_KEY_FILE=/path/to/loopgtm.private-key.pem
```

6. Install the App on each repository a project publishes to, from
   `https://github.com/apps/<slug>/installations/new`, then pick the repository in Setup. Setup
   refuses a repository the App is not installed on, or a base branch the repository does not have.

### Release webhook

The release posts run once a day by themselves. To have them written as soon as a version is out,
send GitHub's `release` events to `https://<your-host>/api/channels/github`. Either the App's
webhook or an organization webhook works; the organization one needs no new permission and covers
every repository of the organization.

1. Make a secret: `openssl rand -hex 32`. Put it in `.env` as `GITHUB_APP_WEBHOOK_SECRET=`.
2. In the App settings (or the organization's **Settings**, **Webhooks**), set the payload URL to
   the address above, the content type to `application/json`, and the same secret.
3. Pick **Let me select individual events** and tick **Releases** only.

GitHub sends a ping when the webhook is saved; a green check on it means the secret matches. Only a
full release that is published (`released`) queues posts; drafts and pre-releases wait.

For local development without an App, leave `GITHUB_APP_ID` empty and set `GITHUB_TOKEN` to a
[fine-grained token](https://github.com/settings/personal-access-tokens) with **Contents** and **Pull
requests** read and write on the repositories you connect. A project still needs its repository
connected; there is no repository set by the environment anymore, and `SITE_GITHUB_REPO` and
`SITE_GITHUB_BASE` are not read.
