import { addressedBot } from '../../shared/handles'

/** The facts of a group message the bot reads to decide whether it is meant for it. */
export type GroupMessageFacts = {
  text: string
  /** The sender of the message this one replies to, when it is a reply. */
  replyToFromId?: number
  /** The message this one replies to, when it is a reply. */
  replyToMessageId?: number
}

/** What the bot does with one group message. */
export type GroupIntent =
  /** Not meant for the bot: no model runs, nothing is sent. */
  | { kind: 'ignore' }
  /** `/start <code>`: link the group with an invite from the app. */
  | { kind: 'link'; code: string }
  /** `/start` with no code, or a mention with nothing after it: say how to use the bot. */
  | { kind: 'help' }
  /**
   * A request: to the teammate named first, when there is one; else to the teammate whose answer
   * it replies to (`replyTo`), else to the one the router picks.
   */
  | {
      kind: 'ask'
      text: string
      handle: string | null
      /** The whole request, the handle included, for when the handle is not a teammate. */
      whole: string
      replyTo: number | null
    }

const START = /^\/start(?:@([A-Za-z0-9_]+))?(?:\s+(\S+))?\s*$/

/**
 * Reads a group message the way the bot treats it: only a mention of the bot, a reply to one of
 * its messages, or `/start` is for it. Everything else people say to each other is left alone.
 */
export function readGroupMessage(
  facts: GroupMessageFacts,
  me: { id: number; username: string },
): GroupIntent {
  const text = facts.text.trim()
  const start = START.exec(text)
  if (start) {
    const [, to, code] = start
    if (to && to.toLowerCase() !== me.username.toLowerCase()) return { kind: 'ignore' }
    return code ? { kind: 'link', code } : { kind: 'help' }
  }
  if (text.startsWith('/')) return { kind: 'ignore' }

  const mention = new RegExp(`(^|[^\\w@])@${me.username}\\b`, 'i')
  const repliesToBot = facts.replyToFromId === me.id
  if (!mention.test(text) && !repliesToBot) return { kind: 'ignore' }

  const asked = text
    .replace(new RegExp(`@${me.username}\\b`, 'gi'), ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (asked === '') return { kind: 'help' }
  const named = addressedBot(asked)
  return {
    kind: 'ask',
    text: named?.text ?? asked,
    handle: named?.handle ?? null,
    whole: asked,
    replyTo: repliesToBot ? (facts.replyToMessageId ?? null) : null,
  }
}

/** The key a group's thread is kept under: the chat, and the forum topic when there is one. */
export function chatKeyOf(chatId: number, topicId?: number): string {
  return topicId === undefined ? `telegram:${chatId}` : `telegram:${chatId}:${topicId}`
}
