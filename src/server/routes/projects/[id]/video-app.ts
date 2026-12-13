import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { videoAppSchema } from '../../../../shared/video-app'
import {
  BrowserBusyError,
  BrowserServiceError,
  defaultBrowserService,
} from '../../../browser/service'
import { getDb } from '../../../db'
import { ownerOnly } from '../../../panel/policy'
import { NoVideoAppError, appSignIn, readVideoApp, setVideoApp } from '../../../video/app-config'

const params = z.object({ id: z.uuid() })
const notFound = () => Response.json({ error: 'not_found' }, { status: 404 })

/** The app the video agent films, or null, and whether this instance has the bots' browser. */
export const GET = route()
  .policy(ownerOnly)
  .params(params)
  .handler(async ({ params }) => {
    const app = await readVideoApp(getDb(), params.id)
    if (app === undefined) return notFound()
    return { app, browser: defaultBrowserService() !== null }
  })
  .build()

/** Sets the app the video agent films, or turns app filming off with null. */
export const PUT = route()
  .policy(ownerOnly)
  .params(params)
  .body(z.object({ app: videoAppSchema }))
  .handler(async ({ params, body }) =>
    (await setVideoApp(getDb(), params.id, body.app)) ? { app: body.app } : notFound(),
  )
  .build()

/**
 * Opens the app's browser profile in login mode, so the owner signs in on the live screen
 * (`sign-in`), or turns that Chrome off when they are done (`done`).
 */
export const POST = route()
  .policy(ownerOnly)
  .params(params)
  .body(z.object({ action: z.enum(['sign-in', 'done']) }))
  .handler(async ({ params, body }) => {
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
      return await appSignIn(getDb(), service, params.id, body.action)
    } catch (error) {
      if (error instanceof NoVideoAppError) {
        return Response.json({ error: 'no_app', message: error.message }, { status: 409 })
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
  })
  .build()
