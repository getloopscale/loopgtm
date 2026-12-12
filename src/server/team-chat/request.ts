import { addressedBot } from '../../shared/handles'

/** The chat apps the team answers in, each as it is named in keys, logs and the router's prompt. */
export const CHAT_PLATFORMS = { telegram: 'Telegram', slack: 'Slack', discord: 'Discord' } as const

export type ChatPlatform = keyof typeof CHAT_PLATFORMS

/**
 * A request to the team, read from a message once the platform took its mention of the bot out.
 * It goes to the teammate named first (`handle`), else to the one whose answer it replies to
 * (`replyTo`), else to the one the router picks.
 */
export type TeamRequest<Ref = string> = {
  kind: 'ask'
  text: string
  handle: string | null
  /** The whole request, the handle included, for when the handle is not a teammate. */
  whole: string
  replyTo: Ref | null
}

/**
 * Reads what someone asked once the mention of the bot is gone: nothing asked means they want to
 * know how to use it, anything else is a request.
 */
export function readRequest<Ref>(
  asked: string,
  replyTo: Ref | null,
): { kind: 'help' } | TeamRequest<Ref> {
  const text = asked.replace(/\s+/g, ' ').trim()
  if (text === '') return { kind: 'help' }
  const named = addressedBot(text)
  return {
    kind: 'ask',
    text: named?.text ?? text,
    handle: named?.handle ?? null,
    whole: text,
    replyTo,
  }
}

/**
 * The teammate a request opens with by name or handle, followed by a comma or a colon, as people
 * address someone in a chat ("Gauge, call Atlas and Quill about the traffic drop"), with what
 * follows. Null when the request opens with no teammate that way.
 */
export function namedTeammate(
  text: string,
  team: readonly { handle: string; name: string }[],
): { handle: string; text: string } | null {
  const match = /^@?([^,:]{1,40}?)\s*[,:]\s*(\S[\s\S]*)$/.exec(text.trim())
  if (!match) return null
  const said = match[1]!.trim().toLowerCase()
  const bot = team.find((b) => b.handle === said || b.name.trim().toLowerCase() === said)
  return bot ? { handle: bot.handle, text: match[2]!.trim() } : null
}
