import { route } from 'loopzero/server/define'

import { jobBackend } from '../../db/job-backend'
import {
  queueTelegramButton,
  queueTelegramMessage,
  queueTelegramMigration,
} from '../../team-chat/inbox'
import { telegramWebhook } from '../../telegram/webhook'

/**
 * `POST /api/channels/telegram`, the webhook given to Telegram's `setWebhook`. Public because
 * Telegram cannot sign in or send the CSRF header; the `secret_token` check in `telegramWebhook` is what lets a delivery in,
 * and only the owner's messages get an answer.
 */
export const POST = route()
  .policy('public')
  // Telegram sends no browser headers; the secret token, not the CSRF gate, authenticates it.
  .csrf(false)
  .handler(async ({ request }) =>
    telegramWebhook(request, {
      secret: process.env.TELEGRAM_WEBHOOK_SECRET,
      enqueue: (message) => queueTelegramMessage(jobBackend(), message),
      enqueueButton: (press) => queueTelegramButton(jobBackend(), press),
      enqueueMigration: (migration) => queueTelegramMigration(jobBackend(), migration),
    }),
  )
  .build()
