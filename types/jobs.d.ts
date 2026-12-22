/**
 * JobRegistry augmentation — REQUIRED for typed `ctx.queue.enqueue` calls.
 *
 * Without this augmentation, `ctx.queue.enqueue('foo', ...)` errors with:
 *   "Type 'foo' is not assignable to type 'never'"
 *
 * This is the canonical LoopZero jobs onboarding bug (EC-110). To add a
 * job:
 *
 * 1. Create `src/server/jobs/<name>.ts` exporting `defineJob('<name>', ...)`
 * 2. Add `'<name>': { ...inputShape }` below
 * 3. Set `jobs.backend` in `loopzero.config.ts` and uncomment the
 *    `RouteContext` block at the end of this file
 * 4. Use `ctx.queue.enqueue('<name>', { ...input })` from any route handler
 *
 * The registry lives in `loopzero/server/jobs`, the module `QueueClient` comes
 * from, so it works in an app that imports only `loopzero/server/<domain>`
 * subpaths.
 */
declare module 'loopzero/server/jobs' {
  interface JobRegistry {
    'crawl-site': { projectId: string }
    'write-article': { articleId: string }
    'x-article-summary': { articleId: string }
    'linkedin-article-summary': { articleId: string }
    'linkedin-first-comment': { draftId: string; waited?: number }
    'ship-article': { draftId: string }
    'submit-article-index': { articleId: string }
    'check-article-index': { articleId: string }
    'slack-card': { cardId: string; reminder: boolean }
    'slack-card-refresh': { cardId: string }
    'slack-article-live': { draftId: string }
    'slack-card-press': {
      cardId: string
      action: 'publish' | 'skip'
      responseUrl?: string
    }
    'code-fix': { fixId: string }
    'geo-run': { projectId: string }
    'track-ranks': { projectId: string }
    'read-news': { projectId: string }
    'read-metrics': { day: string }
    'read-github': { day: string }
    'fit-marketing-mix': { projectId: string }
    'audit-site': { projectId: string }
    'run-automation': { runId: string }
    'run-routine': { runId: string }
    'bot-handoff': { projectId: string; from: string; to: string; task: string; depth: number }
    'publish-draft': { draftId: string; version: number }
    'telegram-reply': import('../src/server/telegram/updates').TelegramMessage
    'discord-reply': import('../src/server/discord/message').DiscordMessage
    'slack-reply': import('../src/server/slack/webhook').SlackMessage
    'telegram-button': import('../src/server/telegram/updates').ButtonPress
    'telegram-migrate': import('../src/server/telegram/updates').ChatMigration
    'generate-brand': { projectId: string; author?: string }
    'brand-preview': { versionId: string; rationale: string | null }
    'meeting-answer': { messageId: string; projectId: string }
    'write-documents': {
      projectId: string
      kinds?: import('../src/server/strategy/kinds').DocumentKind[]
    }
  }
}

// `ctx.queue` exists on every route only when loopzero.config.ts sets
// `jobs.backend`, which is why this block starts commented out. Uncomment it
// once yours does, and `ctx.queue` is typed in `route().handler(({ ctx }) => ...)`:
//
declare module 'loopzero/server/define' {
  interface RouteContext {
    queue: import('loopzero/server/jobs').QueueClient
  }
}

export {}
