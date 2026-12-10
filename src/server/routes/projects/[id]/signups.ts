import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { setSignupsDatabase, signupsDatabase } from '../../../analytics/signup-source'
import { getDb } from '../../../db'
import { ownerOnly, viewProject } from '../../../panel/policy'

const params = z.object({ id: z.uuid() })

/** The Cloudflare D1 database the project's sign ups are read from, or null. */
export const GET = route()
  .policy(viewProject)
  .params(params)
  .handler(async ({ params }) => {
    const databaseId = await signupsDatabase(getDb(), params.id)
    if (databaseId === undefined) return Response.json({ error: 'not_found' }, { status: 404 })
    return { databaseId }
  })
  .build()

/** Sets the project's sign up database, or clears it with `null`. A D1 database id is a UUID. */
export const PUT = route()
  .policy(ownerOnly)
  .params(params)
  .body(z.object({ databaseId: z.uuid().nullable() }))
  .handler(async ({ params, body }) => {
    const found = await setSignupsDatabase(getDb(), params.id, body.databaseId)
    if (!found) return Response.json({ error: 'not_found' }, { status: 404 })
    return { databaseId: body.databaseId }
  })
  .build()
