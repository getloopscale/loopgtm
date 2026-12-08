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
 * a text message is then stored for the `telegram-reply` job, a press on a card's button for the
 * `telegram-button` job, a group that became a supergroup for the `telegram-migrate` job. Telegram
 * gets its 200 once the job is stored and before it runs, so a restart cannot lose the update and a
 * slow answer never makes Telegram deliver it again. An update that cannot be stored answers 503.
 */
export async function telegramWebhook(
  request: Request,
  deps: {
    secret: string | undefined
    enqueue: (message: TelegramMessage) => Promise<unknown>
    enqueueButton: (press: ButtonPress) => Promise<unknown>
    enqueueMigration: (migration: ChatMigration) => Promise<unknown>
  },
): Promise<Response> {
  if (!deps.secret) {
    return Response.json(
      { error: 'not_configured', message: 'TELEGRAM_WEBHOOK_SECRET is not set' },
      { status: 503 },
    )
  }
  let unstored: { updateId: unknown; error: unknown } | undefined
  const response = await handleChannelWebhook(
    request,
    { agent: 'chat', platform: 'telegram' },
    {
      validators: { telegram: telegram({ secretToken: deps.secret }) },
      onMessage: async ({ payload }) => {
        const message = readMessageUpdate(payload)
        const press = readButtonUpdate(payload)
        const migration = readMigrationUpdate(payload)
        try {
          if (message) await deps.enqueue(message)
          if (press) await deps.enqueueButton(press)
          if (migration) await deps.enqueueMigration(migration)
        } catch (error) {
          unstored = { updateId: (message ?? press ?? migration)?.updateId, error }
        }
      },
    },
  )
  if (unstored === undefined) return response
  const reason = unstored.error instanceof Error ? unstored.error.message : String(unstored.error)
  console.error(
    `telegram: update ${String(unstored.updateId)} could not be stored, Telegram will deliver it again: ${reason}`,
  )
  return Response.json({ error: 'not_stored', message: reason }, { status: 503 })
}
