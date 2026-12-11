import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { activeKit } from '../../../../../brand/store'
import { SVG_HEADERS } from '../../../../../brand/svg'
import { shapesToSvg } from '../../../../../brand/symbols'
import { getDb, type Database } from '../../../../../db'
import { viewProject } from '../../../../../panel/policy'

/**
 * The response for `<name>.svg`: the symbol of the project's active kit, drawn with the colours
 * covers use (ink as the light text, paper as the light surface, the light accent fill). 404 when
 * the project has no kit or the kit has no such symbol.
 */
export async function symbolResponse(
  db: Database,
  projectId: string,
  file: string,
): Promise<Response> {
  const notFound = () => Response.json({ error: 'not_found' }, { status: 404 })
  const name = /^([a-z0-9]+(?:-[a-z0-9]+)*)\.svg$/.exec(file)?.[1]
  if (!name) return notFound()
  const active = await activeKit(db, projectId)
  const symbol = active?.kit.symbols.find((s) => s.name === name)
  if (!active || !symbol) return notFound()
  const light = active.kit.colors.light
  const svg = shapesToSvg(symbol, {
    ink: light.text,
    paper: light.surface,
    accent: light.accentFill,
  })
  return new Response(svg, {
    // The kit can change at any time, so the drawing is read again rather than kept.
    headers: { ...SVG_HEADERS, 'cache-control': 'private, no-cache' },
  })
}

/** One symbol of the project's active kit, as an SVG the Brand page shows through `<img>`. */
export const GET = route()
  .policy(viewProject)
  .params(z.object({ id: z.uuid(), name: z.string().max(80) }))
  .handler(async ({ params }) => symbolResponse(getDb(), params.id, params.name))
  .build()
