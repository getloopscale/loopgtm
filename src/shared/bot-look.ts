import {
  BOT_FACE_COLORS,
  BOT_FACE_EYES,
  BOT_FACE_FINISHES,
  BOT_FACE_HAIRS,
  BOT_FACE_HEADWEAR,
  BOT_FACE_ITEMS,
  BOT_FACE_SHAPES,
  BOT_FACE_STYLES,
  type BotFaceColor,
  type BotFaceLook,
  type BotFaceShape,
} from 'loopzero-ui/bot-face'
import { z } from 'zod'

/**
 * The shape of each preset bot. A face stored before LoopGTM drew its bots with `loopzero-ui` names
 * its shape after one of them, so these names are still read, and never written.
 */
const PRESET_SHAPES = {
  scout: 'round',
  atlas: 'square',
  compass: 'diamond',
  quill: 'drop',
  pixel: 'pixel',
  relay: 'hexagon',
  gauge: 'dome',
} as const satisfies Record<string, BotFaceShape>

type PresetShape = keyof typeof PRESET_SHAPES

const isPreset = (name: string): name is PresetShape => Object.hasOwn(PRESET_SHAPES, name)

/** The name `loopzero-ui` has for a shape, whichever of the two names it was stored under. */
const shapeOf = (name: BotFaceShape | PresetShape): BotFaceShape =>
  isPreset(name) ? PRESET_SHAPES[name] : name

/** The face the owner picked for a bot. */
export const botLookSchema = z.object({
  shape: z
    .enum([...BOT_FACE_SHAPES, ...(Object.keys(PRESET_SHAPES) as PresetShape[])])
    .transform(shapeOf),
  color: z.enum(BOT_FACE_COLORS),
  accessory: z.boolean().optional(),
  eyes: z.enum(BOT_FACE_EYES).optional(),
  hair: z.enum(BOT_FACE_HAIRS).optional(),
  hairColor: z.enum(BOT_FACE_COLORS).optional(),
  headwear: z.enum(BOT_FACE_HEADWEAR).optional(),
  item: z.enum(BOT_FACE_ITEMS).optional(),
  finish: z.enum(BOT_FACE_FINISHES).optional(),
  style: z.enum(BOT_FACE_STYLES).optional(),
})

/** A picked face as the database holds it, under the old or the new name of its shape. */
export type BotLook = Omit<BotFaceLook, 'shape'> & { shape: BotFaceShape | PresetShape }

/** The color of each stage. */
const STAGE_COLORS: Record<string, BotFaceColor> = {
  trends: 'blue',
  research: 'teal',
  strategy: 'amber',
  content: 'violet',
  visual: 'pink',
  publishing: 'orange',
  measurement: 'green',
}

/** For a bot with a stage outside the seven: picked from its handle. */
const SPARE_COLORS: readonly BotFaceColor[] = ['yellow', 'sky', 'plum']

/** The shapes a bot without a picked face can get. A bot keeps its face only while their order holds. */
const DEALT_SHAPES = Object.values(PRESET_SHAPES)

function hash(text: string) {
  let h = 0
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0
  return h
}

/**
 * How a bot looks: the face the owner picked, else its own shape when it is a preset bot, else one
 * picked from its handle, in the color of its stage. Only a preset bot and a picked face have the
 * crest of the shape.
 */
export function botFace(bot: {
  handle: string
  stage: string
  preset: boolean
  look?: BotLook | null
}): BotFaceLook {
  if (bot.look) return { ...bot.look, shape: shapeOf(bot.look.shape) }
  const h = hash(bot.handle)
  const color = STAGE_COLORS[bot.stage] ?? SPARE_COLORS[(h >>> 8) % SPARE_COLORS.length]!
  return bot.preset && isPreset(bot.handle)
    ? { shape: PRESET_SHAPES[bot.handle], color }
    : { shape: DEALT_SHAPES[h % DEALT_SHAPES.length]!, color, accessory: false }
}
