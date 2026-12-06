import { defineJob } from 'loopzero/server/jobs'

import {
  askBot,
  askBotForReply,
  BotNotFoundError,
  botOfMessage,
  notePlatformMessage,
} from '../bots/conversation'
import { listBots } from '../bots/store'
import { getDb } from '../db'
import { runChatTurn } from '../models/run'
import { answerTelegram, ownerIdFrom } from '../telegram/bot'
import { handleGroupMessage } from '../telegram/group-turn'
import { linkChat, linkedChat } from '../telegram/groups'
import { chooseTeammate } from '../team-chat/router'
import { telegramProjectId } from '../telegram/team'
import { sharedTransport } from '../telegram/transport'
import { telegramMessageSchema } from '../telegram/updates'

/**
 * Answers one Telegram message. In the owner's private chat: the bot named first (`@quill ...`) or
 * the CMO. In a linked group: the teammate the message is for, in its name. One attempt only: a
 * retry after the answer was sent would send it twice, and Telegram gives no way to tell whether
 * it arrived.
 */
export default defineJob('telegram-reply', {
  input: telegramMessageSchema,
  maxAttempts: 1,
  async handler({ input, signal }) {
    const transport = sharedTransport()
    const db = getDb()
    if (input.chatType !== 'private') {
      await handleGroupMessage(input, {
        me: () => transport.me(),
        linked: (chatId) => linkedChat(db, chatId),
        link: (link) => linkChat(db, link),
        team: async (projectId) => (await listBots(db, projectId)).filter((b) => b.enabled),
        botOfMessage: (projectId, key, messageId) => botOfMessage(db, projectId, key, messageId),
        choose: (projectId, text, team) =>
          chooseTeammate({ platform: 'telegram', projectId, text, team, signal }),
        ask: ({ projectId, handle, text, chat }) =>
          askBotForReply(db, projectId, handle, text, { channel: 'group', chat, signal }),
        noteSent: (replyId, messageId) => notePlatformMessage(db, replyId, messageId),
        send: (place, text, opts) => transport.send(place, text, opts),
        react: (chatId, messageId, emoji) => transport.react(chatId, messageId, emoji),
        warn: (message) => console.warn(message),
      })
      return
    }
    await answerTelegram(input, {
      ownerId: ownerIdFrom(),
      ask: (message, sessionId) =>
        runChatTurn({
          message,
          sessionId,
          signal,
          ledger: { agent: 'chat', projectId: null },
        }),
      askBot: async (handle, text) => {
        const projectId = await telegramProjectId(db)
        try {
          return await askBot(db, projectId, handle, text, { channel: 'telegram', signal })
        } catch (error) {
          if (!(error instanceof BotNotFoundError)) throw error
          const team = (await listBots(db, projectId)).map((b) => `@${b.handle}`)
          throw new Error(`There is no @${handle}. The team: ${team.join(', ')}`)
        }
      },
      send: async (chatId, text) => {
        await transport.send({ chatId }, text)
      },
    })
  },
})
