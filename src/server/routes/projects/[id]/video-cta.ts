import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { videoCtaSchema } from '../../../../shared/video-cta'
import { getDb } from '../../../db'
import { editProject, viewProject } from '../../../panel/policy'
import { readVideoCta, setVideoCta } from '../../../video/cta'

const params = z.object({ id: z.uuid() })
const notFound = () => Response.json({ error: 'not_found' }, { status: 404 })

/** Where the project's promo videos send people at the end, or null for the site. */
export const GET = route()
  .policy(viewProject)
  .params(params)
  .handler(async ({ params }) => {
    const ctaUrl = await readVideoCta(getDb(), params.id)
    return ctaUrl === undefined ? notFound() : { ctaUrl }
  })
  .build()

/** Sets where promo videos send people, such as the waitlist, or null for the site. */
export const PUT = route()
  .policy(editProject)
  .params(params)
  .body(z.object({ ctaUrl: videoCtaSchema }))
  .handler(async ({ params, body }) =>
    (await setVideoCta(getDb(), params.id, body.ctaUrl)) ? { ctaUrl: body.ctaUrl } : notFound(),
  )
  .build()
