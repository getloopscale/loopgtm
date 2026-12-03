# Environment

Configuration lives in `.env` (copy `.env.example`). `.env` is ignored by git, and a real value never
goes into a commit.

| Variable               | Required | What it does                                                                                   |
| ---------------------- | -------- | ---------------------------------------------------------------------------------------------- |
| `DATABASE_URL`         | yes      | Postgres for data, the job queue and the cron lock. `docker compose up -d` runs one locally.   |
| `LOOPGTM_PANEL_TOKEN`  | yes      | What the owner types to sign in. At least 32 characters.                                       |
| `LOOPGTM_PANEL_SECRET` | yes      | Encrypts the session cookie. At least 32 characters.                                           |
| `LOOPZERO_AUTH_HOME`   | no       | Directory of the ChatGPT credential. Defaults to `~/.loopgtm`; a deploy points it at a volume. |
| `LLM_MODEL`            | no       | Model id for the agents. Defaults to `openai-chatgpt/gpt-6.2-sol`.                             |

## Models

Agents run on the owner's ChatGPT subscription through LoopZero's Codex device login, so there is no
model API key. The owner starts the login from the panel (`POST /api/panel/chatgpt`), opens the
address it returns and types the code. The framework keeps the credential with mode 0600 and
refreshes it.

LoopGTM keeps its credential in `~/.loopgtm`, apart from `~/.loopzero`, where aifactory keeps its own.
A refresh token changes on every refresh, so two apps sharing one login would sign each other out.

```bash
cp .env.example .env   # then fill in the two panel values: openssl rand -hex 32
docker compose up -d
npm run db:migrate
npm run dev
```
