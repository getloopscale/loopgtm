import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../db'
import { viewProject } from '../../../panel/policy'
import type { TelegramGroupsView } from '../../../../shared/panel'
import { listLinkedChats } from '../../../telegram/groups'
import { sharedTransport } from '../../../telegram/transport'

/**
 * The Telegram groups linked to the project, whether the bot is set up at all (without
 * TELEGRAM_BOT_TOKEN no group can be linked), and the bot's username, which people mention in a
 * group. The username is read from Telegram once and kept.
 */
export const GET = route()
  .policy(viewProject)
  .params(z.object({ id: z.uuid() }))
  .handler(async ({ params }): Promise<TelegramGroupsView> => {
    const configured = Boolean(process.env.TELEGRAM_BOT_TOKEN)
    return {
      configured,
      botUsername: configured ? (await sharedTransport().me()).username : null,
      groups: (await listLinkedChats(getDb(), params.id)).map((g) => ({
        chatId: g.chatId,
        title: g.title,
        linkedAt: g.linkedAt.toISOString(),
      })),
    }
  })
  .build()
