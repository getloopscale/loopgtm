import { defineJob } from 'loopzero/server/jobs'
import type { OutboundMessage, SendResult } from 'loopzero-gateway'

import { answerUrl, chartImageUrl } from '../analysis/delivery'
import { avatarPath } from '../bots/avatar'
import { askBotForReply, lastBotInChat, notePlatformMessage } from '../bots/conversation'
import { listBots } from '../bots/store'
import { getDb } from '../db'
import { discordBot } from '../discord/bot'
import { findGuild, singleLinkedProject } from '../discord/guilds'
import { discordMessageSchema } from '../discord/message'
import { type DiscordPost, handleDiscordMessage } from '../discord/team-turn'
import { publicOrigin } from '../oauth-state'
import { chooseTeammate } from '../team-chat/router'

/** Raised when Discord refuses a call the turn cannot go on without. */
export class DiscordCallError extends Error {
  constructor(where: string, call: string, code: string, message: string) {
    super(`Discord refused ${call} in ${where}: ${code}: ${message}`)
    this.name = 'DiscordCallError'
  }
}

function sent(where: string, call: string, result: SendResult): string {
  if (!result.ok || result.messageId === undefined) {
    const error = result.error ?? { code: 'no_message_id', message: 'Discord gave no message id' }
    throw new DiscordCallError(where, call, error.code, error.message)
  }
  return result.messageId
}

/**
 * Answers one Discord message with the project's team. One attempt only: a retry after the answer
 * was posted would post it twice. The server's link is read for each turn, so a server
 * disconnected in Setup stops answering at once.
 */
export default defineJob('discord-reply', {
  input: discordMessageSchema,
  maxAttempts: 1,
  async handler({ input, signal }) {
    const db = getDb()
    const adapter = discordBot()
    const origin = publicOrigin(process.env)
    const where = input.guildId ?? `dm:${input.channelId}`

    await handleDiscordMessage(input, {
      guild: (guildId) => findGuild(db, guildId),
      directProject: () => singleLinkedProject(db),
      team: async (projectId) => (await listBots(db, projectId)).filter((b) => b.enabled),
      lastBotInChat: (projectId, key) => lastBotInChat(db, projectId, key),
      choose: (projectId, text, team) =>
        chooseTeammate({ platform: 'discord', projectId, text, team, signal }),
      ask: ({ projectId, handle, text, chat }) =>
        askBotForReply(db, projectId, handle, text, { channel: 'group', chat, signal }),
      noteSent: (replyId, messageId) => notePlatformMessage(db, replyId, messageId),
      avatarUrl: (bot) => `${origin}${avatarPath(bot)}`,
      answerLink: (projectId, replyId) => answerUrl(origin, projectId, replyId),
      chartUrl: (replyId, ref) => chartImageUrl(origin, replyId, ref),
      post: async (post: DiscordPost) => {
        const out: OutboundMessage = {
          channel: { id: post.channelId, type: input.guildId === null ? 'dm' : 'group' },
          text: post.text,
        }
        const result = post.persona
          ? await adapter.sendAs(post.persona, out)
          : await adapter.sendMessage(out)
        return sent(where, 'create message', result)
      },
      startThread: async (channelId, messageId, name) => {
        const result = await adapter.startThread(channelId, messageId, name)
        if (!result.ok) {
          throw new DiscordCallError(where, 'start thread', result.error.code, result.error.message)
        }
        return result.threadId
      },
      react: async (channelId, messageId, emoji) => {
        sent(where, 'add reaction', await adapter.react(channelId, messageId, emoji))
      },
      warn: (message) => console.warn(message),
    })
  },
})
