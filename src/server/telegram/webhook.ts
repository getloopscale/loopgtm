import { handleChannelWebhook } from 'loopzero/server/agent'
import { telegram } from 'loopzero/server/webhook'

import {
  readButtonUpdate,
  readMessageUpdate,
  readMigrationUpdate,
  type ButtonPress,
  type ChatMigration,
  type TelegramMessage,
} from './updates'

/**
 * Telegram's delivery to the CMO chat, the bots and the linked groups. LoopZero checks the `secret_token` given to `setWebhook`;
 * a text message is then queued for the `telegram-reply` job, a press on a card's button for the
 * `telegram-button` job, a group that became a supergroup for the `telegram-migrate` job, and Telegram gets its 200 at once, so a slow answer never makes it deliver
 * the update again.
 */
export async function telegramWebhook(
  request: Request,
  deps: {
    secret: string | undefined
    enqueue: (message: TelegramMessage) => void
    enqueueButton: (press: ButtonPress) => void
    enqueueMigration: (migration: ChatMigration) => void
  },
): Promise<Response> {
  if (!deps.secret) {
    return Response.json(
      { error: 'not_configured', message: 'TELEGRAM_WEBHOOK_SECRET is not set' },
      { status: 503 },
    )
  }
  return handleChannelWebhook(
    request,
    { agent: 'chat', platform: 'telegram' },
    {
      validators: { telegram: telegram({ secretToken: deps.secret }) },
      onMessage: ({ payload }) => {
        const message = readMessageUpdate(payload)
        if (message) deps.enqueue(message)
        const press = readButtonUpdate(payload)
        if (press) deps.enqueueButton(press)
        const migration = readMigrationUpdate(payload)
        if (migration) deps.enqueueMigration(migration)
      },
    },
  )
}
