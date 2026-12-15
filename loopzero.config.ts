import { config } from 'loopzero'

import { JOB_WORKER, storageFromEnv } from './src/server/db/config'
import { jobBackend } from './src/server/db/job-backend'
import { useOwnCredentialHome } from './src/server/models/credential-home'

// Before any agent resolves a credential: LoopGTM's ChatGPT login lives in its own directory.
useOwnCredentialHome()

/**
 * The project has two surfaces, and one of them is the whole backend.
 *
 * `src/app` is the interface. `src/server` is everything that only runs on the server, agents
 * included. Postgres holds the data, the job queue and the cron lock; without `DATABASE_URL` the
 * server still starts and reports not ready.
 */
export default config()
  .appDir('src/app')
  .serverDir('src/server')
  .agentsDir('src/server/agents')
  .set({
    storage: storageFromEnv(),
    jobs: storageFromEnv() ? { backend: jobBackend(), worker: JOB_WORKER } : undefined,
    // The devtools button only exists in development. The chat screen keeps this corner empty for it.
    devtools: { position: 'top-right' },
    // The panel has a theme of its own (`src/app/theme.ts`). LoopZero's automatic provider knows only its
    // built-in themes and writes them over any other, so the layout mounts the provider itself.
    ui: false,
    // A deploy binds 0.0.0.0, and LoopZero refuses that while any write route is public. Five are
    // public on purpose, each behind its own check, and `routes/public-writes.test.ts` fails when
    // another appears (signing in goes through GitHub, with GET routes only):
    // - POST /api/panel/logout only clears the caller's own cookie;
    // - POST /api/channels/telegram needs the secret token given to Telegram's setWebhook;
    // - POST /api/channels/slack needs Slack's signature, made with the app's signing secret;
    // - POST /api/channels/github needs GitHub's X-Hub-Signature-256, made with the webhook secret;
    // - POST /api/channels/slack-interactions needs the same signature, and a tap decides only
    //   when it comes from SLACK_OWNER_USER_ID.
    security: { allowUnauthenticatedWrites: true },
  })
  .build()
