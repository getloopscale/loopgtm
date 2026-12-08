import { discordMessages } from '../analysis/delivery'
import type { Bot } from '../bots/store'
import { readRequest } from '../team-chat/request'
import { answerInChat, type TeamTurnDeps } from '../team-chat/turn'
import type { DiscordGuild } from './guilds'
import type { DiscordMessage } from './message'

/** A message posted in Discord: where, and under whose name and face. */
export type DiscordPost = {
  /** The channel, thread or direct message to post in. */
  channelId: string
  text: string
  persona?: { username: string; avatarUrl: string }
}

/** What a Discord turn needs from the database, the models and Discord. */
export type DiscordTurnDeps = Pick<
  TeamTurnDeps,
  'team' | 'choose' | 'ask' | 'noteSent' | 'warn' | 'answerLink'
> & {
  /** The signed public address of a chart's image, which Discord fetches to show it. */
  chartUrl?: (replyId: string, ref: string) => string
  guild: (guildId: string) => Promise<DiscordGuild | null>
  /**
   * The project a direct message talks to: the one project linked to Discord servers, or null when
   * none or several are, since a direct message names no server.
   */
  directProject: () => Promise<string | null>
  /** The teammate that last answered in a conversation, or null when none did. */
  lastBotInChat: (projectId: string, chatKey: string) => Promise<string | null>
  /** The public address of a teammate's face, which Discord shows beside its messages. */
  avatarUrl: (bot: Bot) => string
  /** Posts and gives the posted message's id. */
  post: (post: DiscordPost) => Promise<string>
  /** Starts a thread on a message and gives its id, which is the message's id. */
  startThread: (channelId: string, messageId: string, name: string) => Promise<string>
  react: (channelId: string, messageId: string, emoji: string) => Promise<void>
}

export type DiscordOutcome = 'ignored' | 'not_linked' | 'help' | 'answered'

/** How the team is mentioned in Discord, for the help text. */
export const DISCORD_MENTION = '@LoopGTM'

/** A Discord thread name has at most 100 characters. */
const THREAD_NAME_MAX = 100

/**
 * The key a Discord conversation is kept under. A direct message is one conversation. In a server,
 * a thread is the conversation, and a mention in a channel opens a thread on that message, whose
 * id is the message's id, so the mention and the replies in its thread share one key.
 */
export function discordChatKey(message: DiscordMessage): string {
  if (message.guildId === null) return `discord:dm:${message.channelId}`
  const conversation = message.channelType === 'thread' ? message.channelId : message.messageId
  return `discord:${message.guildId}:${conversation}`
}

/** The name of the thread a mention opens: what was asked, or the app's name for a bare mention. */
export function threadName(question: string): string {
  const name = question.replace(/\s+/g, ' ').trim()
  return (name || 'LoopGTM').slice(0, THREAD_NAME_MAX)
}

/** The channel a message counts as said in: a thread's parent, or the channel itself. */
function channelOf(message: DiscordMessage): string | null {
  return message.channelType === 'thread' ? message.parentChannelId : message.channelId
}

/**
 * The project a message talks to; null when none does, and `locked` when the server answers in
 * another channel only. A thread whose parent is unknown counts as outside the channel.
 */
async function projectOf(
  message: DiscordMessage,
  deps: DiscordTurnDeps,
): Promise<string | null | { locked: string }> {
  if (message.guildId === null) {
    const projectId = await deps.directProject()
    if (projectId === null) {
      deps.warn(
        `discord:dm:${message.channelId}: no single project without a channel lock is linked to Discord`,
      )
    }
    return projectId
  }
  const guild = await deps.guild(message.guildId)
  if (!guild) {
    deps.warn(`discord:${message.guildId}: a message arrived from a server no project is linked to`)
    return null
  }
  const locked = guild.answerChannelId
  if (locked !== null && channelOf(message) !== locked) return { locked }
  return guild.projectId
}

/**
 * Where the answers go. In a channel the first answer opens a thread on the message and the rest
 * follow it there; when the thread cannot be opened (a missing permission), the answer goes in the
 * channel so the person still gets it.
 */
function placeOf(message: DiscordMessage, question: string, deps: DiscordTurnDeps) {
  let place: Promise<string> | null = null
  return () => {
    if (message.channelType !== 'group') return Promise.resolve(message.channelId)
    place ??= deps
      .startThread(message.channelId, message.messageId, threadName(question))
      .catch((error: unknown) => {
        const reason = error instanceof Error ? error.message : String(error)
        deps.warn(
          `${discordChatKey(message)}: could not open a thread, answering in the channel: ${reason}`,
        )
        return message.channelId
      })
    return place
  }
}

/**
 * Answers one Discord message with the teammate it is for, under that teammate's name and face. A
 * mention of the app or a direct message is always for the team; a message in a thread without a
 * mention only when a teammate already answered in it, so people talking among themselves run no
 * model. A direct message has no webhooks, so the teammate's name leads the text there instead.
 */
export async function handleDiscordMessage(
  message: DiscordMessage,
  deps: DiscordTurnDeps,
): Promise<DiscordOutcome> {
  if (message.channelType === 'group' && !message.addressed) return 'ignored'
  const projectId = await projectOf(message, deps)
  if (projectId === null) return 'not_linked'
  if (typeof projectId !== 'string') {
    // Only a mention is written down, so chatter in other threads leaves no trace.
    if (message.addressed) {
      deps.warn(
        `${discordChatKey(message)}: this server answers only in ${projectId.locked}, so nothing was answered`,
      )
    }
    return 'ignored'
  }

  const chatKey = discordChatKey(message)
  const direct = message.guildId === null
  const lastBot = await deps.lastBotInChat(projectId, chatKey)
  if (message.channelType === 'thread' && !message.addressed && lastBot === null) return 'ignored'

  const question = message.text
    .replaceAll(`<@${message.botUserId}>`, ' ')
    .replaceAll(`<@!${message.botUserId}>`, ' ')
  const place = placeOf(message, question, deps)
  const say = async (text: string, bot?: Bot) => {
    const channelId = await place()
    if (!bot) return deps.post({ channelId, text })
    if (direct) return deps.post({ channelId, text: `**${bot.name}**\n${text}` })
    return deps.post({
      channelId,
      text,
      persona: { username: bot.name, avatarUrl: deps.avatarUrl(bot) },
    })
  }

  return answerInChat(
    {
      projectId,
      chatKey,
      author: message.authorName,
      mention: DISCORD_MENTION,
      request: readRequest(question, lastBot === null ? null : chatKey),
    },
    {
      ...deps,
      // In Discord a conversation is the thread: whoever answered last in it goes on.
      botOfMessage: () => Promise.resolve(lastBot),
      say,
      ...(deps.chartUrl
        ? {
            show: async ({ bot, replyId, pieces, language }) => {
              const chartUrl = deps.chartUrl!
              for (const text of discordMessages(pieces, language, (ref) =>
                chartUrl(replyId, ref),
              )) {
                await say(text, bot)
              }
            },
          }
        : {}),
      react: (emoji) => deps.react(message.channelId, message.messageId, emoji),
    },
  )
}
