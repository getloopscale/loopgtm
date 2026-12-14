import { route } from 'loopzero/server/define'

import { ownerOnly } from '../panel/policy'
import { StudioError, verifyModalToken } from '../video/studio'
import {
  forgetModalToken,
  modalTokenSchema,
  saveModalToken,
  studioConnection,
} from '../video/studio-token'

/** Where the video studio's Modal token comes from. The token itself never leaves the server. */
export const GET = route()
  .policy(ownerOnly)
  .handler(() => studioConnection())
  .build()

/** Saves a Modal token for the studio once Modal accepts it and the studio app is deployed. */
export const PUT = route()
  .policy(ownerOnly)
  .body(modalTokenSchema)
  .handler(async ({ body }) => {
    try {
      await saveModalToken(body, process.env, verifyModalToken)
    } catch (error) {
      if (error instanceof StudioError) {
        return Response.json({ error: 'refused', message: error.message }, { status: 422 })
      }
      throw error
    }
    return studioConnection()
  })
  .build()

/** Forgets the saved token; a token set in the server's environment stays. */
export const DELETE = route()
  .policy(ownerOnly)
  .handler(() => {
    forgetModalToken()
    return studioConnection()
  })
  .build()
