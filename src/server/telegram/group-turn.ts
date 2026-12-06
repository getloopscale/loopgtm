import type { Bot } from '../bots/store'
import { chatKeyOf, readGroupMessage } from './group-message'
import type { LinkResult } from './groups'
import { inPersona } from './persona'
import type { TelegramPlace } from './transport'
import type { TelegramMessage } from './updates'

/** The reaction that tells the group the bot read the message and is on it. */
export const SEEN_REACTION = '👀'

/** What the group turn needs from the database, the models and Telegram. */
export type GroupTurnDeps = {
  me: () => Promise<{ id: number; username: string }>
  linked: (chatId: number) => Promise<{ projectId: string; linkedBy: number } | null>
  link: (input: {
    code: string
    chatId: number
    title: string
    linkedBy: number
  }) => Promise<LinkResult>
  /** The project's teammates that are turned on. */
  team: (projectId: string) => Promise<Bot[]>
  botOfMessage: (projectId: string, chatKey: string, messageId: number) => Promise<string | null>
  choose: (projectId: string, text: string, team: readonly Bot[]) => Promise<string>
  ask: (input: {
    projectId: string
    handle: string
    text: string
    chat: { key: string; author: string }
  }) => Promise<{ reply: string; replyId: string; bot: Bot }>
  noteSent: (replyId: string, messageId: number) => Promise<void>
  send: (place: TelegramPlace, text: string, opts?: { replyTo?: number }) => Promise<number>
  react: (chatId: number, messageId: number, emoji: string) => Promise<void>
  /** Where a failure that does not stop the turn is written, with its context. */
  warn: (message: string) => void
}

export type GroupOutcome = 'ignored' | 'linked' | 'expired' | 'help' | 'not_linked' | 'answered'

function teamLine(team: readonly Bot[]): string {
  return team
    .map((b) => `@${b.handle} (${b.role.charAt(0).toLowerCase()}${b.role.slice(1)})`)
    .join('\n')
}

function helpText(username: string, team: readonly Bot[]): string {
  return [
    `Mention me and ask: @${username} how did the launch post do?`,
    `Name a teammate to pick who answers, or reply to one of us to keep going with them:`,
    teamLine(team),
  ].join('\n\n')
}

const NOT_LINKED =
  'This group is not linked to a LoopGTM project yet. In LoopGTM, open the project, then Telegram, and add the bot to this group with the invite link.'

const EXPIRED =
  'This invite link expired or was used already. Make a new one in LoopGTM and add the bot again.'

/**
 * Handles one message in a Telegram group: links the group with an invite code, says how to use
 * the bot, or answers a request with the teammate it is for, in that teammate's name, as a reply
 * in the same topic. Only a mention of the bot, a reply to it or `/start` gets anything; the rest
 * runs no model. A failed answer is said in the group and rethrown.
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
    await reply(`Linked to ${result.projectName}. ${helpText(me.username, team)}`)
    return 'linked'
  }

  const chat = await deps.linked(message.chatId)
  if (!chat) {
    await reply(NOT_LINKED)
    return 'not_linked'
  }
  const team = await deps.team(chat.projectId)
  if (intent.kind === 'help') {
    await reply(helpText(me.username, team))
    return 'help'
  }

  await deps.react(message.chatId, message.messageId, SEEN_REACTION).catch((error: unknown) => {
    const reason = error instanceof Error ? error.message : String(error)
    deps.warn(
      `telegram: could not react to message ${message.messageId} in ${message.chatId}: ${reason}`,
    )
  })

  const key = chatKeyOf(message.chatId, message.topicId)
  // A name that is not a teammate is most likely a person in the group: the whole request goes on.
  const named = team.some((b) => b.handle === intent.handle)
  let handle = named ? intent.handle : null
  const text = named ? intent.text : intent.whole
  if (!handle && intent.replyTo !== null) {
    handle = await deps.botOfMessage(chat.projectId, key, intent.replyTo)
  }
  try {
    handle ??= await deps.choose(chat.projectId, text, team)
    const answer = await deps.ask({
      projectId: chat.projectId,
      handle,
      text,
      chat: { key, author: message.fromName ?? 'Someone' },
    })
    const sent = await reply(inPersona(answer.bot, answer.reply))
    await deps.noteSent(answer.replyId, sent)
    return 'answered'
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    await reply(`${handle ? `@${handle}` : 'The team'} could not answer: ${reason}`)
    throw error
  }
}
