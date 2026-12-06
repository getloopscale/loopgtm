import { z } from 'zod'

/** The shapes a bot's face can take, named after the preset bot that first had each one. */
export const BOT_SHAPES = ['scout', 'atlas', 'compass', 'quill', 'pixel', 'relay', 'gauge'] as const

/** The colors a bot's face can take. */
export const BOT_COLOR_NAMES = [
  'blue',
  'teal',
  'amber',
  'violet',
  'pink',
  'orange',
  'green',
  'yellow',
  'sky',
  'plum',
] as const

export type BotShape = (typeof BOT_SHAPES)[number]
export type BotColor = (typeof BOT_COLOR_NAMES)[number]

/** Each color, with the darker line drawn on it. */
export const BOT_COLORS: Record<BotColor, { color: string; line: string }> = {
  blue: { color: '#4C8DFF', line: '#2F5FBF' },
  teal: { color: '#2BB8A6', line: '#17786C' },
  amber: { color: '#F2A93B', line: '#A96F17' },
  violet: { color: '#9B7BFF', line: '#6447C9' },
  pink: { color: '#FF6FA8', line: '#B83A6D' },
  orange: { color: '#FF8A3D', line: '#B5551A' },
  green: { color: '#59C36A', line: '#2F8A3E' },
  yellow: { color: '#E5C640', line: '#9C8418' },
  sky: { color: '#5BC8E8', line: '#2A8AA6' },
  plum: { color: '#C77DDB', line: '#8A4A9C' },
}

/** The face the owner picked for a bot. */
export const botLookSchema = z.object({
  shape: z.enum(BOT_SHAPES),
  color: z.enum(BOT_COLOR_NAMES),
})

export type BotLook = z.infer<typeof botLookSchema>
