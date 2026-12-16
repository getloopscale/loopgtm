import { and, eq } from 'drizzle-orm'

import { mascotLook } from '../../shared/bot-look'
import { avatarSvg } from '../bots/avatar'
import { PRESET_BOTS } from '../bots/presets'
import type { Database } from '../db'
import { bots } from '../db/schema'
import type { StudioAvatar } from './studio'

type Member = {
  handle: string
  name: string
  stage: string
  preset: boolean
  look?: Parameters<typeof mascotLook>[0]['look']
}

/** One agent's face as the app draws it, for the film. */
export function studioAvatar(bot: Member): StudioAvatar {
  const look = mascotLook(bot)
  return {
    handle: bot.handle,
    name: bot.name,
    role: bot.stage,
    svg: avatarSvg({ shape: look.shape, color: look.colorName, accessory: look.accessory }),
  }
}

/** The faces of the project's enabled agents, or of the preset team when it has none yet. */
export async function studioAvatars(db: Database, projectId: string): Promise<StudioAvatar[]> {
  const team = await db
    .select({
      handle: bots.handle,
      name: bots.name,
      stage: bots.stage,
      preset: bots.preset,
      look: bots.look,
    })
    .from(bots)
    .where(and(eq(bots.projectId, projectId), eq(bots.enabled, true)))
  const members: Member[] =
    team.length > 0 ? team : PRESET_BOTS.map((b) => ({ ...b, preset: true }))
  return members.map(studioAvatar)
}
