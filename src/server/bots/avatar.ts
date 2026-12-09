/**
 * A teammate's face as a PNG at a public address, for chat apps that show a picture beside each
 * message (Slack's `icon_url`). The address names the face, not the bot, so it reveals nothing and
 * never changes: a new face is a new address, which also makes Slack drop its cached copy.
 */
import sharp from 'sharp'

import {
  BOT_COLOR_NAMES,
  BOT_COLORS,
  BOT_SHAPES,
  mascotLook,
  type BotColor,
  type BotLook,
  type BotShape,
} from '../../shared/bot-look'
import { MASCOT_SHAPES } from '../../shared/mascot-shapes'

/** The parts of a face the picture needs. */
export type AvatarFace = { shape: BotShape; color: BotColor; accessory: boolean }

/** The background behind the face: Slack crops the picture to a rounded square. */
const BACKGROUND = '#F4F4F6'
const EYE = '#141416'
const SIZE = 256

/** The path of a bot's face, such as `/api/avatars/quill-violet-1.png`. */
export function avatarPath(bot: {
  handle: string
  stage: string
  preset: boolean
  look?: BotLook | null
}): string {
  const look = mascotLook(bot)
  return `/api/avatars/${look.shape}-${look.colorName}-${look.accessory ? 1 : 0}.png`
}

const isShape = (name: string): name is BotShape => BOT_SHAPES.some((s) => s === name)
const isColor = (name: string): name is BotColor => BOT_COLOR_NAMES.some((c) => c === name)

/** Reads the file name of {@link avatarPath}; null for anything else. */
export function readAvatarFile(file: string): AvatarFace | null {
  const match = /^([a-z]+)-([a-z]+)-([01])\.png$/.exec(file)
  if (!match) return null
  const [, shape = '', color = '', accessory] = match
  if (!isShape(shape) || !isColor(color)) return null
  return { shape, color, accessory: accessory === '1' }
}

/** The face as the app draws it at rest (`<Mascot still />`), on its background. */
export function avatarSvg(face: AvatarFace): string {
  const shape = MASCOT_SHAPES[face.shape]
  const { color, line } = BOT_COLORS[face.color]
  const y = shape.eyeY
  const eye = (x: number) => `M${x - 3.8} ${y}a3.8 4.8 0 1 0 7.6 0a3.8 4.8 0 1 0 -7.6 0Z`
  const shine = (x: number) => `M${x - 0.4} ${y - 2}a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0Z`
  const parts = [
    `<rect x="-4" y="-8" width="72" height="72" fill="${BACKGROUND}"/>`,
    `<path d="${shape.body}" fill="${color}" stroke="${color}" stroke-width="4" stroke-linejoin="round"/>`,
    face.accessory && shape.crest
      ? `<path d="${shape.crest}" fill="${color}" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>`
      : '',
    face.accessory && shape.accent
      ? `<path d="${shape.accent}" fill="none" stroke="${line}" stroke-width="3" stroke-linecap="round"/>`
      : '',
    `<path d="${eye(25)} ${eye(39)}" fill="${EYE}"/>`,
    `<path d="${shine(25.6)} ${shine(39.6)}" fill="#FFFFFF"/>`,
    `<path d="M28.5 ${y + 7}q3.5 3 7 0" fill="none" stroke="${EYE}" stroke-width="2.4" stroke-linecap="round"/>`,
  ]
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -8 72 72" width="${SIZE}" height="${SIZE}">${parts.join('')}</svg>`
}

export async function avatarPng(face: AvatarFace): Promise<Uint8Array> {
  return new Uint8Array(
    await sharp(Buffer.from(avatarSvg(face)))
      .png()
      .toBuffer(),
  )
}
