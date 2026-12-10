import { route } from 'loopzero/server/define'

import { viewerAccess } from '../../browser/computer'
import { defaultBrowserService } from '../../browser/service'
import { ownerOnly } from '../../panel/policy'

/**
 * Caddy's `forward_auth` asks this before it passes a request to the bots' screen (`/computer/*`):
 * the screen opens for the signed-in owner, and only while a bot's Chrome is on. Anyone else gets
 * the policy's refusal and no frame.
 */
export const GET = route()
  .policy(ownerOnly)
  .handler(async () => {
    const service = defaultBrowserService()
    if (!service) return Response.json({ error: 'browser_not_configured' }, { status: 503 })
    const { open } = await viewerAccess(service)
    if (!open) {
      return Response.json(
        { error: 'browser_off', message: 'No bot browser is on' },
        { status: 403 },
      )
    }
    return new Response(null, { status: 204 })
  })
  .build()
