import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { readAsset } from '../../brand/store'
import { SVG_HEADERS } from '../../brand/svg'
import { getDb, type Database } from '../../db'
import { signedIn, visibleProjects } from '../../panel/policy'

/**
 * The response for one kit asset, a font, a logo or a licence text, as the person who may see the
 * projects in `visible` (null for all of them) gets it: 404 when the asset is not theirs to see.
 */
export async function brandAssetResponse(
  db: Database,
  id: string,
  visible: string[] | null,
): Promise<Response> {
  const asset = await readAsset(db, id)
  if (!asset || (visible && !visible.includes(asset.projectId))) {
    return Response.json({ error: 'not_found' }, { status: 404 })
  }
  // An asset never changes: new bytes are a new asset with a new id.
  const cache = { 'cache-control': 'private, max-age=31536000, immutable' }
  return new Response(new Uint8Array(asset.bytes), {
    headers:
      asset.mimeType === SVG_HEADERS['content-type']
        ? { ...SVG_HEADERS, ...cache }
        : { 'content-type': asset.mimeType, 'x-content-type-options': 'nosniff', ...cache },
  })
}

/** One file of a project's brand kit, for the Brand page: the same access as the image library. */
export const GET = route()
  .policy(signedIn)
  .params(z.object({ id: z.uuid() }))
  .handler(async ({ params, ctx }) =>
    brandAssetResponse(getDb(), params.id, await visibleProjects(ctx.subject)),
  )
  .build()
