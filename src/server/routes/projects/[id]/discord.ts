import { route } from 'loopzero/server/define'
import { z } from 'zod'

import type { DiscordGuildsView } from '../../../../shared/panel'
import { getDb } from '../../../db'
import { listGuilds } from '../../../discord/guilds'
import { discordConfig } from '../../../discord/install'
import { viewProject } from '../../../panel/policy'

/**
 * The Discord servers linked to the project, and whether the Discord bot is set up at all (without
 * its credentials no server can add it).
 */
export const GET = route()
  .policy(viewProject)
  .params(z.object({ id: z.uuid() }))
  .handler(async ({ params }): Promise<DiscordGuildsView> => ({
    configured: 'config' in discordConfig(process.env),
    connectPath: `/api/connect/discord?project=${params.id}`,
    guilds: (await listGuilds(getDb(), params.id)).map((g) => ({
      guildId: g.guildId,
      name: g.name,
      answerChannelId: g.answerChannelId,
      installedAt: g.installedAt.toISOString(),
    })),
  }))
  .build()
