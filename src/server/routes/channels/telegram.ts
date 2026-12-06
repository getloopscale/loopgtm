import { route } from 'loopzero/server/define'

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
  .handler(async ({ request, ctx }) =>
    telegramWebhook(request, {
      secret: process.env.TELEGRAM_WEBHOOK_SECRET,
      enqueue: (message) =>
        ctx.queue.enqueue('telegram-reply', message, {
          idempotencyKey: `telegram-reply:${message.updateId}`,
        }),
      enqueueButton: (press) =>
        ctx.queue.enqueue('telegram-button', press, {
          idempotencyKey: `telegram-button:${press.updateId}`,
        }),
      enqueueMigration: (migration) =>
        ctx.queue.enqueue('telegram-migrate', migration, {
          idempotencyKey: `telegram-migrate:${migration.updateId}`,
        }),
    }),
  )
  .build()
