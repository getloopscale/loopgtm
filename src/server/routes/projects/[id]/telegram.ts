import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../db'
import { viewProject } from '../../../panel/policy'
import { listLinkedChats } from '../../../telegram/groups'

/**
 * The Telegram groups linked to the project, and whether the bot is set up at all: without
 * TELEGRAM_BOT_TOKEN no group can be linked.
 */
export const GET = route()
  .policy(viewProject)
  .params(z.object({ id: z.uuid() }))
  .handler(async ({ params }) => ({
    configured: Boolean(process.env.TELEGRAM_BOT_TOKEN),
    groups: (await listLinkedChats(getDb(), params.id)).map((g) => ({
      chatId: g.chatId,
      title: g.title,
      linkedAt: g.linkedAt.toISOString(),
    })),
  }))
  .build()
