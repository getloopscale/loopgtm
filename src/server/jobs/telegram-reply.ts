import { defineJob } from 'loopzero/server/jobs'

import { answerUrl, piecePng, piecesOf, sourcesLine } from '../analysis/delivery'
import {
  askBotForReply,
  BotNotFoundError,
  botOfMessage,
  notePlatformMessage,
} from '../bots/conversation'
import { listBots } from '../bots/store'
import { getDb } from '../db'
import { runChatTurn } from '../models/run'
import { publicOrigin } from '../oauth-state'
import { answerTelegram, ownerIdFrom } from '../telegram/bot'
import { handleGroupMessage } from '../telegram/group-turn'
import { linkChat, linkedChat } from '../telegram/groups'
import {
  CHAT_BATCH,
  CHAT_TURN_SECONDS,
  asOneTelegramMessage,
  sentByOwner,
} from '../team-chat/inbox'
import { chooseTeammate } from '../team-chat/router'
import { telegramProjectId } from '../telegram/team'
import { sharedTransport } from '../telegram/transport'
import { telegramMessageSchema } from '../telegram/updates'

/**
 * Answers one Telegram chat's pending messages, as one turn. In the owner's private chat: the bot named first (`@quill ...`) or
 * the CMO. In a linked group: the teammate the message is for, in its name. One attempt only: a
 * retry after the answer was sent would send it twice, and Telegram gives no way to tell whether
 * it arrived; a run whose worker stopped is failed rather than run again.
 */
export default defineJob('telegram-reply', {
  input: telegramMessageSchema,
  maxAttempts: 1,
  // The messages of one conversation sent while it was being answered come in one run.
  batch: CHAT_BATCH,
  maxRunSeconds: CHAT_TURN_SECONDS,
  async handler({ inputs, signal }) {
    const input = asOneTelegramMessage(inputs)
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
          askBotForReply(db, projectId, handle, text, {
            channel: 'group',
            chat: {
              ...chat,
              fromOwner: sentByOwner(
                ownerIdFrom(),
                inputs.map((m) => m.fromId),
              ),
            },
            signal,
          }),
        noteSent: (replyId, messageId) => notePlatformMessage(db, replyId, messageId),
        send: (place, text, opts) => transport.send(place, text, opts),
        sendImage: (place, png, caption, opts) => transport.sendImage(place, png, caption, opts),
        answerLink: (projectId, replyId) =>
          answerUrl(publicOrigin(process.env), projectId, replyId),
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
          const asked = await askBotForReply(db, projectId, handle, text, {
            channel: 'telegram',
            signal,
          })
          const analysis = asked.answer.analysis
          if (!analysis || analysis.results.length === 0) return asked.reply
          const link = answerUrl(publicOrigin(process.env), projectId, asked.replyId)
          const pieces = piecesOf(analysis.results, analysis.charts, analysis.language, (m) =>
            console.warn(`telegram: answer ${asked.replyId}: ${m}`),
          )
          return {
            text: `${asked.reply}\n\n${sourcesLine(analysis.language, link)}`,
            images: await Promise.all(
              pieces.map(async (p) => ({
                png: await piecePng(p, analysis.language),
                caption: p.title,
              })),
            ),
          }
        } catch (error) {
          if (!(error instanceof BotNotFoundError)) throw error
          const team = (await listBots(db, projectId)).map((b) => `@${b.handle}`)
          throw new Error(`There is no @${handle}. The team: ${team.join(', ')}`)
        }
      },
      send: async (chatId, text) => {
        await transport.send({ chatId }, text)
      },
      sendImage: async (chatId, png, caption) => {
        await transport.sendImage({ chatId }, png, caption)
      },
    })
  },
})
