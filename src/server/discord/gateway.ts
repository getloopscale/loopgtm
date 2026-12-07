import type { MessageEvent } from 'loopzero-gateway'

import { type DiscordMessage, readDiscordEvent } from './message'

/** What listening to Discord needs: the bot's socket and a way to queue a turn. */
export type GatewayDeps = {
  /** The bot's user id, known once the socket is up; undefined before. */
  botUserId: () => string | undefined
  /** Queues the team's turn for one message; a message queued twice runs once. */
  enqueue: (message: DiscordMessage) => Promise<unknown>
  /** Where a message the bot could not queue is written, with its context. */
  error: (message: string) => void
}

/**
 * Turns what the socket delivers into queued turns. A channel message that does not mention the bot
 * is dropped here, so the busy rest of a server costs no job; a thread message is queued, because
 * the turn alone knows whether a teammate answered in that thread. The slow part, the model, runs
 * in the `discord-reply` job, never on the socket.
 */
export function onDiscordEvent(deps: GatewayDeps) {
  return async (event: MessageEvent): Promise<void> => {
    const botUserId = deps.botUserId()
    if (botUserId === undefined) return
    const message = readDiscordEvent(event, botUserId)
    if (message === null) return
    if (message.channelType === 'group' && !message.addressed) return
    try {
      await deps.enqueue(message)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      const where = message.guildId ?? `dm:${message.channelId}`
      deps.error(`discord:${where}: message ${message.messageId} was not queued: ${reason}`)
      throw error
    }
  }
}
