import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { teamActivity } from '../../../bots/activity'
import { BOT_TOOLS } from '../../../bots/presets'
import { designBot } from '../../../bots/design'
import { BotError, createFromTemplate, listBots } from '../../../bots/store'
import { BOT_TEMPLATES } from '../../../bots/templates'
import { botLookSchema } from '../../../../shared/bot-look'
import { getDb } from '../../../db'
import { ownerOnly, viewProject } from '../../../panel/policy'

/**
 * The project's team of bots, each with its newest message and the replies the owner has not read,
 * the tools a bot can be given, and the teammates the New bot window suggests.
 */
export const GET = route()
  .policy(viewProject)
  .params(z.object({ id: z.uuid() }))
  .handler(async ({ params }) => {
    const db = getDb()
    const team = await listBots(db, params.id)
    const activity = await teamActivity(db, params.id)
    return {
      bots: team.map((bot) => ({
        ...bot,
        ...(activity.get(bot.id) ?? { lastMessage: null, unread: 0 }),
      })),
      tools: BOT_TOOLS,
      templates: BOT_TEMPLATES.map((t) => ({ id: t.id, name: t.name, role: t.role, look: t.look })),
    }
  })
  .build()

/**
 * Adds a bot to the team, in one of two ways: one of the suggested teammates (`template`), whose job
 * is written already, or a bot a model designs from the owner's `description`. Either way the owner
 * may pick its name and face. Owner only: the second way runs a model.
 */
export const POST = route()
  .policy(ownerOnly)
  .params(z.object({ id: z.uuid() }))
  .body(
    z
      .object({
        template: z.string().min(1).max(40).optional(),
        description: z.string().trim().min(10).max(2000).optional(),
        name: z.string().trim().min(1).max(40).optional(),
        look: botLookSchema.optional(),
      })
      .refine((b) => (b.template === undefined) !== (b.description === undefined), {
        message: 'Send either a template or a description',
      }),
  )
  .handler(async ({ params, body, request }) => {
    try {
      const db = getDb()
      const pick = { name: body.name, look: body.look }
      const bot =
        body.template !== undefined
          ? await createFromTemplate(db, params.id, body.template, pick)
          : await designBot(db, params.id, body.description ?? '', {
              ...pick,
              signal: request.signal,
            })
      return Response.json(bot, { status: 201 })
    } catch (error) {
      if (error instanceof BotError) {
        return Response.json({ error: 'invalid_bot', message: error.message }, { status: 422 })
      }
      throw error
    }
  })
  .build()
