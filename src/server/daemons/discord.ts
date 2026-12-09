import { defineDaemon } from 'loopzero/server/daemon'

import { discordBot } from '../discord/bot'
import { onDiscordEvent } from '../discord/gateway'

/**
 * The Discord bot's socket, held for as long as the server runs. Each message for the team becomes
 * a `discord-reply` job keyed by the message's id, so a message Discord delivers twice is answered
 * once. Without `DISCORD_BOT_TOKEN` the bot is not set up and nothing connects.
 */
export default defineDaemon('discord-gateway', {
  async start({ queue, log }) {
    if (!process.env.DISCORD_BOT_TOKEN) {
      log.info('DISCORD_BOT_TOKEN is not set; the Discord bot stays off')
      return
    }
    const adapter = discordBot()
    adapter.onInbound(
      onDiscordEvent({
        botUserId: () => adapter.getBot().user?.id,
        enqueue: (message) =>
          queue.enqueue('discord-reply', message, {
            idempotencyKey: `discord-reply:${message.messageId}`,
          }),
        error: (message) => log.error(message),
      }),
    )
    // A refused login (a wrong token, the Message Content intent off) is thrown, and the runner
    // tries again later with backoff.
    if (!(await adapter.connect())) throw new Error('the Discord bot could not log in')
    log.info(`connected as ${adapter.getBot().user?.tag ?? 'the bot'}`)
    return () => adapter.disconnect()
  },
})
