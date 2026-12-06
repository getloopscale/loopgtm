import { BOT_COLORS, BOT_SHAPES, type BotColor, type BotLook } from '../../shared/bot-look'

/**
 * The faces of the bots. Each preset bot has a shape that hints at its job (Scout's antenna, Quill's
 * drop of ink, Gauge's needle); the color says the stage it serves. A bot the owner made gets one of
 * the same shapes and its stage's color, picked from its handle so it never changes, until the owner
 * picks a face for it.
 *
 * Paths are drawn on a 64 by 64 box. `accent` is the part drawn in a line (antenna, meridian,
 * needle); `crest` is a filled part above the body. `eyeY` is where the eyes sit.
 */
export const MASCOT_SHAPES = {
  scout: {
    body: 'M10 38a22 22 0 1 0 44 0a22 22 0 1 0 -44 0Z',
    crest: 'M29 7a3 3 0 1 0 6 0a3 3 0 1 0 -6 0Z',
    accent: 'M32 16V9',
    eyeY: 37,
  },
  atlas: {
    body: 'M24 14h16a14 14 0 0 1 14 14v16a14 14 0 0 1 -14 14h-16a14 14 0 0 1 -14 -14v-16a14 14 0 0 1 14 -14Z',
    crest: '',
    accent: 'M15 27c11 -6 23 -6 34 0',
    eyeY: 39,
  },
  compass: { body: 'M32 12L53 36L32 59L11 36Z', crest: 'M32 1L36 9L28 9Z', accent: '', eyeY: 37 },
  quill: {
    body: 'M32 7C42 20 54 29 54 40A22 22 0 0 1 10 40C10 29 22 20 32 7Z',
    crest: '',
    accent: 'M32 7c3 -3 8 -4 12 -2',
    eyeY: 40,
  },
  pixel: {
    body: 'M18 14h28v6h6v32h-6v6h-28v-6h-6v-32h6Z',
    crest: 'M51 4h5v5h-5Z M57 11h3v3h-3Z',
    accent: '',
    eyeY: 37,
  },
  relay: {
    body: 'M32 12L53 24L53 47L32 59L11 47L11 24Z',
    crest: '',
    accent: 'M21 16L15 7 M43 16L49 7',
    eyeY: 37,
  },
  gauge: { body: 'M10 57v-19a22 22 0 0 1 44 0v19Z', crest: '', accent: 'M32 30L40 23', eyeY: 44 },
} as const

export type MascotShape = keyof typeof MASCOT_SHAPES

/** The color of each stage. */
const STAGE_COLORS: Record<string, BotColor> = {
  trends: 'blue',
  research: 'teal',
  strategy: 'amber',
  content: 'violet',
  visual: 'pink',
  publishing: 'orange',
  measurement: 'green',
}

/** For a bot with a stage outside the seven: picked from its handle. */
const SPARE_COLORS: readonly BotColor[] = ['yellow', 'sky', 'plum']

const SHAPE_NAMES: readonly MascotShape[] = BOT_SHAPES

function hash(text: string) {
  let h = 0
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0
  return h
}

export type MascotLook = {
  shape: MascotShape
  /** The name of the color, as a picked face stores it. */
  colorName: BotColor
  color: string
  line: string
  /** Whether the crest and accent of the shape are drawn: only the preset bot owns them. */
  accessory: boolean
}

/**
 * How a bot looks: the face the owner picked, else its own shape when it is a preset bot, else one
 * picked from its handle, in the color of its stage.
 */
export function mascotLook(bot: {
  handle: string
  stage: string
  preset: boolean
  look?: BotLook | null
}): MascotLook {
  if (bot.look) {
    const { shape, color } = bot.look
    return { shape, colorName: color, ...BOT_COLORS[color], accessory: true }
  }
  const h = hash(bot.handle)
  const own = bot.preset && bot.handle in MASCOT_SHAPES
  const shape = own ? (bot.handle as MascotShape) : SHAPE_NAMES[h % SHAPE_NAMES.length]!
  const color = STAGE_COLORS[bot.stage] ?? SPARE_COLORS[(h >>> 8) % SPARE_COLORS.length]!
  return { shape, colorName: color, ...BOT_COLORS[color], accessory: own }
}
