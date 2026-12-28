import { channelRendering } from 'loopzero-gateway'
import type { BotFaceColor } from 'loopzero-ui/bot-face'

import { botFace, type BotLook } from '../../shared/bot-look'

/**
 * One emoji per face color, so the header of a bot's message in a group carries the color of its
 * face in the app. Telegram shows one name and one picture for the whole bot; this is how a reader
 * tells the teammates apart.
 */
export const COLOR_EMOJI: Record<BotFaceColor, string> = {
  blue: '🔵',
  sky: '🩵',
  teal: '🟢',
  green: '💚',
  amber: '🟧',
  orange: '🟠',
  yellow: '🟡',
  violet: '🟣',
  plum: '💜',
  pink: '🩷',
}

/** The first line of a bot's message in a group: its face color, its name and its handle. */
export function personaHeader(bot: {
  handle: string
  name: string
  stage: string
  preset: boolean
  look?: BotLook | null
}): string {
  const emoji = COLOR_EMOJI[botFace(bot).color]
  return `${emoji} ${bot.name} · @${bot.handle}`
}

/**
 * A bot's answer as it goes into a group: the header, then the answer as Telegram text. Markdown
 * markers are taken out and the text goes plain, as `loopzero-gateway` renders Telegram: legacy
 * Markdown refuses a whole message over one unpaired `_` or `*`.
 */
export function inPersona(bot: Parameters<typeof personaHeader>[0], answer: string): string {
  return `${personaHeader(bot)}\n\n${channelRendering('telegram').translate(answer)}`
}
