import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { BotNotFoundError } from '../../../../../bots/store'
import { actOnComputer, computerState } from '../../../../../browser/computer'
import {
  BrowserBusyError,
  BrowserServiceError,
  defaultBrowserService,
  type BrowserService,
} from '../../../../../browser/service'
import { getDb } from '../../../../../db'
import { ownerOnly } from '../../../../../panel/policy'

const params = z.object({ id: z.uuid(), handle: z.string().min(1).max(24) })

/** Runs one computer call, turning the errors the owner can act on into answers. */
async function answer(run: (service: BrowserService) => Promise<unknown>) {
  const service = defaultBrowserService()
  if (!service) {
    return Response.json(
      {
        error: 'browser_not_configured',
        message: 'The bots browser is not set up on this instance (LOOPGTM_BROWSER_URL).',
      },
      { status: 503 },
    )
  }
  try {
    return await run(service)
  } catch (error) {
    if (error instanceof BotNotFoundError) {
      return Response.json({ error: 'not_found', message: error.message }, { status: 404 })
    }
    if (error instanceof BrowserBusyError) {
      return Response.json({ error: 'browser_busy', message: error.message }, { status: 409 })
    }
    if (error instanceof BrowserServiceError) {
      return Response.json(
        { error: 'browser_unavailable', message: error.message },
        { status: 502 },
      )
    }
    throw error
  }
}

/** Whether the bot's Chrome is on, who holds it, and the screen to watch. Owner only: it is a signed-in browser. */
export const GET = route()
  .policy(ownerOnly)
  .params(params)
  .handler(({ params }) => {
    // A server without a browser is a state the tab shows, not a failure.
    if (!defaultBrowserService()) return { state: 'unavailable' as const }
    return answer((service) => computerState(getDb(), service, params.id, params.handle))
  })
  .build()

/**
 * Turns the bot's Chrome on to watch (`watch`), hands keyboard and mouse to the owner (`take`),
 * gives it back to the bot (`release`) or turns it off (`stop`).
 */
export const POST = route()
  .policy(ownerOnly)
  .params(params)
  .body(z.object({ action: z.enum(['watch', 'take', 'release', 'stop']) }))
  .handler(({ params, body }) =>
    answer((service) => actOnComputer(getDb(), service, params.id, params.handle, body.action)),
  )
  .build()
