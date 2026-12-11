# Environment

Configuration lives in `.env` (copy `.env.example`). `.env` is ignored by git, and a real value never
goes into a commit.

| Variable                      | Required | What it does                                                                                                                                                                                                             |
| ----------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`                | yes      | Postgres for data, the job queue and the cron lock. `docker compose up -d` runs one locally.                                                                                                                             |
| `LOOPGTM_PANEL_SECRET`        | yes      | Encrypts the session cookie. At least 32 characters.                                                                                                                                                                     |
| `GITHUB_OAUTH_CLIENT_ID`      | one of   | The GitHub OAuth app the panel signs in with. GitHub or Google sign in is required. See `docs/ACCOUNTS.md`.                                                                                                              |
| `GITHUB_OAUTH_CLIENT_SECRET`  | one of   | Secret of that OAuth app.                                                                                                                                                                                                |
| `GITHUB_ALLOWED_LOGINS`       | one of   | GitHub logins, comma separated, that sign in as the owner.                                                                                                                                                               |
| `GOOGLE_ALLOWED_EMAILS`       | one of   | Verified Google emails, comma separated, that sign in as the owner, with the Google OAuth client.                                                                                                                        |
| `LOOPZERO_AUTH_HOME`          | no       | Directory of the ChatGPT credential. Defaults to `~/.loopgtm`; a deploy points it at a volume.                                                                                                                           |
| `LLM_MODEL`                   | no       | Model id for the agents. Defaults to `openai-chatgpt/gpt-6.2-sol`.                                                                                                                                                       |
| `LLM_FALLBACK_MODEL`          | no       | Model a bot moves to when the main one hits a usage limit. Defaults to `google/gemini-flash-latest` when `GEMINI_API_KEY` is set; `none` turns it off.                                                                   |
| `XAI_API_KEY`                 | no       | xAI key for Scout's `search_x` (X search through `x_search`). Without it the tool says it is not set up.                                                                                                                 |
| `XAI_MONTHLY_USD`             | no       | Month cap for X searches, in US$. Defaults to 10.                                                                                                                                                                        |
| `XAI_SEARCH_MODEL`            | no       | Grok model for X searches. Defaults to `grok-4.3`.                                                                                                                                                                       |
| `SEARXNG_SECRET`              | yes      | Secret of the local SearXNG container in `compose.yaml`.                                                                                                                                                                 |
| `LOOPZERO_SEARCH`             | no       | Web search for the competitors document: `searxng:http://localhost:54331`. Without it that document is blocked.                                                                                                          |
| `LOOPGTM_RENDERER_URL`        | no       | The video render service. Defaults to `http://renderer:8090`, its name in the production compose file.                                                                                                                   |
| `LOOPGTM_BROWSER_URL`         | no       | The bots' browser service (`ops/browser`). Production sets `http://browser:8091`; in development `http://127.0.0.1:54332`. Without it the Computer tab says the server has no browser and no bot gets the browser tools. |
| `LOOPGTM_BROWSER_CDP_URL`     | no       | Chrome's DevTools port as the app reaches it. By default the service's host on the port the session reports; in development `http://127.0.0.1:54334`.                                                                    |
| `LOOPGTM_BROWSER_VIEWER_URL`  | no       | Where the owner's browser opens a bot's screen. Defaults to `/computer/`, behind Caddy and the owner's sign in.                                                                                                          |
| `LOOPGTM_VIDEOS_DIR`          | no       | Folder shared with the render service. Defaults to `storage/videos`.                                                                                                                                                     |
| `FAL_KEY`                     | no       | A generated clip in a short video. Off without it; the price, model and month cap are in `docs/ACCOUNTS.md`.                                                                                                             |
| `GITHUB_APP_ID`               | no       | The LoopGTM GitHub App's ID. Articles and code fixes go to each project's own repository through it. See `docs/ACCOUNTS.md`.                                                                                             |
| `GITHUB_APP_SLUG`             | with App | The App's slug, for the install link `https://github.com/apps/<slug>/installations/new`.                                                                                                                                 |
| `GITHUB_APP_PRIVATE_KEY_FILE` | with App | Path to the App's private key (`.pem`). In production, `/run/secrets/loopgtm/github-app.pem` (`docs/DEPLOY.md`).                                                                                                         |
| `GITHUB_TOKEN`                | no       | Local development only, without an App: a personal token used on the project's connected repository. Also reads the metrics of followed repositories.                                                                    |
| `PAGESPEED_API_KEY`           | no       | Speed scores in the SEO audit. See `docs/ACCOUNTS.md`.                                                                                                                                                                   |

## Models

Agents run on the owner's ChatGPT subscription through LoopZero's Codex device login, so there is no
model API key. The owner starts the login from the panel (`POST /api/panel/chatgpt`), opens the
address it returns and types the code. The framework keeps the credential with mode 0600 and
refreshes it.

The same login reaches ChatGPT's web search and image generation (checked on 2026-12-03), so GEO
tracking asks ChatGPT and covers come from it without an OpenAI API key.

LoopGTM keeps its credential in `~/.loopgtm`, apart from `~/.loopzero`, where aifactory keeps its own.
A refresh token changes on every refresh, so two apps sharing one login would sign each other out.

```bash
cp .env.example .env   # then fill in the two panel values: openssl rand -hex 32
docker compose up -d
npm run db:migrate
npm run dev
```

## Tests

`npm test` runs the unit tests. The integration tests also run when `DATABASE_URL` is set; they
write rows and delete them, so point them at a database of their own, not the one the running app
reads:

```bash
docker compose exec postgres createdb -U loopgtm loopgtm_test
DATABASE_URL=postgres://loopgtm:loopgtm@127.0.0.1:54330/loopgtm_test npm test
```
