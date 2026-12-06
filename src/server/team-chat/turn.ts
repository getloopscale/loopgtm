import type { Bot } from '../bots/store'
import type { TeamRequest } from './request'

/** The reaction that tells the chat the bot read the message and is on it. */
export const SEEN_REACTION = '👀'

/**
 * What answering in a chat needs from the database, the models and the chat app. Message ids are
 * strings because each app has its own kind: a number on Telegram, a timestamp on Slack, a
 * snowflake on Discord.
 */
export type TeamTurnDeps = {
  /** The project's teammates that are turned on. */
  team: (projectId: string) => Promise<Bot[]>
  botOfMessage: (projectId: string, chatKey: string, messageId: string) => Promise<string | null>
  choose: (projectId: string, text: string, team: readonly Bot[]) => Promise<string>
  ask: (input: {
    projectId: string
    handle: string
    text: string
    chat: { key: string; author: string }
  }) => Promise<{ reply: string; replyId: string; bot: Bot }>
  noteSent: (replyId: string, messageId: string) => Promise<void>
  /**
   * Answers the message in the chat and gives the id of what it sent: in the teammate's name when
   * `bot` is given, as the app itself otherwise.
   */
  say: (text: string, bot?: Bot) => Promise<string>
  /** Reacts to the message being answered. */
  react: (emoji: string) => Promise<void>
  /** Where a failure that does not stop the turn is written, with its context. */
  warn: (message: string) => void
}

/** The message being answered: where it was said, by whom, and what it asks. */
export type TeamTurn = {
  projectId: string
  /** The key the chat's thread is kept under, such as `telegram:-100:7`. */
  chatKey: string
  author: string
  /** How people mention the bot in this chat, such as `@loopgtm_cmo_bot`. */
  mention: string
  request: { kind: 'help' } | TeamRequest
}

function teamLine(team: readonly Bot[]): string {
  return team
    .map((b) => `@${b.handle} (${b.role.charAt(0).toLowerCase()}${b.role.slice(1)})`)
    .join('\n')
}

/** How to use the team in a chat, with who is on it. */
export function helpText(mention: string, team: readonly Bot[]): string {
  return [
    `Mention me and ask: ${mention} how did the launch post do?`,
    `Name a teammate to pick who answers, or reply to one of us to keep going with them:`,
    teamLine(team),
  ].join('\n\n')
}

/**
 * Answers one request in a linked chat with the teammate it is for, in that teammate's name: the
 * one named first, else the one whose answer it replies to, else the one the router picks. A bare
 * mention gets the help text. The bot reacts first so people see it is on it; a reaction the chat
 * refuses is written down and the answer goes on. A failed answer is said in the chat and rethrown.
 */
export async function answerInChat(
  turn: TeamTurn,
  deps: TeamTurnDeps,
): Promise<'help' | 'answered'> {
  const team = await deps.team(turn.projectId)
  const request = turn.request
  if (request.kind === 'help') {
    await deps.say(helpText(turn.mention, team))
    return 'help'
  }

  await deps.react(SEEN_REACTION).catch((error: unknown) => {
    const reason = error instanceof Error ? error.message : String(error)
    deps.warn(`${turn.chatKey}: could not react to the message from ${turn.author}: ${reason}`)
  })

  // A name that is not a teammate is most likely a person in the chat: the whole request goes on.
  const named = team.some((b) => b.handle === request.handle)
  let handle = named ? request.handle : null
  const text = named ? request.text : request.whole
  if (!handle && request.replyTo !== null) {
    handle = await deps.botOfMessage(turn.projectId, turn.chatKey, request.replyTo)
  }
  try {
    handle ??= await deps.choose(turn.projectId, text, team)
    const answer = await deps.ask({
      projectId: turn.projectId,
      handle,
      text,
      chat: { key: turn.chatKey, author: turn.author },
    })
    const sent = await deps.say(answer.reply, answer.bot)
    await deps.noteSent(answer.replyId, sent)
    return 'answered'
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    await deps.say(`${handle ? `@${handle}` : 'The team'} could not answer: ${reason}`)
    throw error
  }
}
