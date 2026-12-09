import { piecePng } from '../analysis/delivery'
import type { Bot } from '../bots/store'
import { answerInChat, helpText, SEEN_REACTION, type TeamTurnDeps } from '../team-chat/turn'
import { chatKeyOf, readGroupMessage } from './group-message'
import type { LinkResult } from './groups'
import { inPersona } from './persona'
import type { TelegramPlace } from './transport'
import type { TelegramMessage } from './updates'

export { SEEN_REACTION }

/** What the group turn needs from the database, the models and Telegram. */
export type GroupTurnDeps = Pick<
  TeamTurnDeps,
  'team' | 'choose' | 'ask' | 'warn' | 'botOfMessage' | 'noteSent' | 'answerLink'
> & {
  /** Sends an image with a caption; given, an answer's charts and tables go as images. */
  sendImage?: (
    place: TelegramPlace,
    png: Uint8Array,
    caption: string,
    opts?: { replyTo?: number },
  ) => Promise<number>
  me: () => Promise<{ id: number; username: string }>
  linked: (chatId: number) => Promise<{ projectId: string; linkedBy: number } | null>
  link: (input: {
    code: string
    chatId: number
    title: string
    linkedBy: number
  }) => Promise<LinkResult>
  send: (place: TelegramPlace, text: string, opts?: { replyTo?: number }) => Promise<number>
  react: (chatId: number, messageId: number, emoji: string) => Promise<void>
}

export type GroupOutcome = 'ignored' | 'linked' | 'expired' | 'help' | 'not_linked' | 'answered'

const NOT_LINKED =
  'This group is not linked to a LoopGTM project yet. In LoopGTM, open the project, then Telegram, and add the bot to this group with the invite link.'

const EXPIRED =
  'This invite link expired or was used already. Make a new one in LoopGTM and add the bot again.'

/**
 * Handles one message in a Telegram group: links the group with an invite code, or hands a
 * request to the team as a reply in the same topic. Only a mention of the bot, a reply to it or
 * `/start` gets anything; the rest runs no model.
 */
export async function handleGroupMessage(
  message: TelegramMessage,
  deps: GroupTurnDeps,
): Promise<GroupOutcome> {
  const me = await deps.me()
  const intent = readGroupMessage(message, me)
  if (intent.kind === 'ignore') return 'ignored'
  const place: TelegramPlace = {
    chatId: message.chatId,
    ...(message.topicId !== undefined ? { topicId: message.topicId } : {}),
  }
  const reply = (text: string) => deps.send(place, text, { replyTo: message.messageId })

  if (intent.kind === 'link') {
    const result = await deps.link({
      code: intent.code,
      chatId: message.chatId,
      title: message.chatTitle ?? 'Telegram group',
      linkedBy: message.fromId,
    })
    if (result.kind === 'expired') {
      await reply(EXPIRED)
      return 'expired'
    }
    const team = await deps.team(result.projectId)
    await reply(`Linked to ${result.projectName}. ${helpText(`@${me.username}`, team)}`)
    return 'linked'
  }

  const chat = await deps.linked(message.chatId)
  if (!chat) {
    await reply(NOT_LINKED)
    return 'not_linked'
  }
  const request =
    intent.kind === 'help'
      ? intent
      : { ...intent, replyTo: intent.replyTo === null ? null : String(intent.replyTo) }
  return answerInChat(
    {
      projectId: chat.projectId,
      chatKey: chatKeyOf(message.chatId, message.topicId),
      author: message.fromName ?? 'Someone',
      mention: `@${me.username}`,
      request,
    },
    {
      ...deps,
      say: async (text, bot?: Bot) => String(await reply(bot ? inPersona(bot, text) : text)),
      ...(deps.sendImage
        ? {
            show: async ({ bot, pieces, language }) => {
              const sendImage = deps.sendImage!
              // Telegram text has no fixed width font, so a table goes as an image too.
              for (const piece of pieces) {
                await sendImage(
                  place,
                  await piecePng(piece, language),
                  inPersona(bot, piece.title),
                  {
                    replyTo: message.messageId,
                  },
                )
              }
            },
          }
        : {}),
      react: (emoji) => deps.react(message.chatId, message.messageId, emoji),
    },
  )
}
