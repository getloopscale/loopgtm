/**
 * A teammate's face as a PNG at a public address, for chat apps that show a picture beside each
 * message (Slack's `icon_url`). The address names the face, not the bot, so it reveals nothing and
 * never changes: a new face is a new address, which also makes Slack drop its cached copy.
 */
import { botFaceSvg, type BotFaceLook } from 'loopzero-ui/bot-face'
import sharp from 'sharp'

import { botFace, botLookSchema, type BotLook } from '../../shared/bot-look'

/** The background behind the face: Slack crops the picture to a rounded square. */
const BACKGROUND = '#F4F4F6'
const SIZE = 256

/** The parts of a face that its address names only when the face has them, in this order. */
const EXTRAS = ['eyes', 'hair', 'hairColor', 'headwear', 'item', 'finish', 'style'] as const

/** The path of a bot's face, such as `/api/avatars/drop-violet-1.png` or `...-1-hair.wave.png`. */
export function avatarPath(bot: {
  handle: string
  stage: string
  preset: boolean
  look?: BotLook | null
}): string {
  const look = botFace(bot)
  const extras = EXTRAS.flatMap((part) => (look[part] ? [`-${part}.${look[part]}`] : []))
  return `/api/avatars/${look.shape}-${look.color}-${look.accessory === false ? 0 : 1}${extras.join('')}.png`
}

/**
 * Reads the file name of {@link avatarPath}; null for anything else. Messages already in Slack ask
 * for a face by the old name of its shape, such as `quill-violet-1.png`.
 */
export function readAvatarFile(file: string): BotFaceLook | null {
  const match = /^([a-z]+)-([a-z]+)-([01])((?:-[a-zA-Z]+\.[a-zA-Z]+)*)\.png$/.exec(file)
  if (!match) return null
  const [, shape, color, accessory, extras = ''] = match
  const parts = extras
    .split('-')
    .filter(Boolean)
    .map((part) => part.split('.'))
  if (parts.some(([part]) => !EXTRAS.some((known) => known === part))) return null
  const look = botLookSchema.safeParse({
    ...Object.fromEntries(parts),
    shape,
    color,
    accessory: accessory === '1',
  })
  return look.success ? look.data : null
}

/** The face at rest, on its background. */
export function avatarSvg(face: BotFaceLook): string {
  return botFaceSvg(face, { size: SIZE, background: BACKGROUND })
}

export async function avatarPng(face: BotFaceLook): Promise<Uint8Array> {
  return new Uint8Array(
    await sharp(Buffer.from(avatarSvg(face)))
      .png()
      .toBuffer(),
  )
}
