import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../../db'
import { ownerOnly } from '../../../../panel/policy'
import { createInvite, inviteLink } from '../../../../telegram/groups'
import { sharedTransport } from '../../../../telegram/transport'

/**
 * A one-time link that adds the bot to a Telegram group the owner picks and links that group to
 * the project. It works once, for an hour. Owner only: people in a linked group can run the
 * project's bots.
 */
export const POST = route()
  .policy(ownerOnly)
  .params(z.object({ id: z.uuid() }))
  .handler(async ({ params }) => {
    if (!process.env.TELEGRAM_BOT_TOKEN) {
      return Response.json(
        { error: 'not_configured', message: 'TELEGRAM_BOT_TOKEN is not set' },
        { status: 503 },
      )
    }
    const { username } = await sharedTransport().me()
    const { code, expiresAt } = await createInvite(getDb(), params.id)
    return Response.json(
      { url: inviteLink(username, code), expiresAt: expiresAt.toISOString() },
      { status: 201 },
    )
  })
  .build()
