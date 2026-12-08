import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { planChart } from '../../../../shared/analysis'
import { chartSignatureMatches, piecePng } from '../../../analysis/delivery'
import { readChart } from '../../../analysis/store'
import { getDb } from '../../../db'

/**
 * `GET /api/chart-images/<message>/<chart>.png?sig=...`: the image of a chart a bot drew, which
 * Slack and Discord fetch to show it. Public because they cannot sign in; the signature names one
 * chart of one answer, so the address reads nothing else.
 */
export const GET = route()
  .policy('public')
  .params(z.object({ messageId: z.uuid(), ref: z.string().regex(/^c\d{1,3}(\.png)?$/) }))
  .query(z.object({ sig: z.string().min(1).max(100) }))
  .handler(async ({ params, query }) => {
    const ref = params.ref.replace(/\.png$/, '')
    if (!chartSignatureMatches(params.messageId, ref, query.sig)) {
      return Response.json({ error: 'not_found' }, { status: 404 })
    }
    const chart = await readChart(getDb(), params.messageId, ref)
    if (!chart) return Response.json({ error: 'not_found' }, { status: 404 })
    const plan = planChart(chart.spec, chart.result)
    const png = await piecePng(
      plan.kind === 'table'
        ? { kind: 'table', ref, title: plan.title, alt: '', plan }
        : { kind: 'chart', ref, title: plan.title, alt: '', plan },
      chart.language,
    )
    return new Response(new Uint8Array(png), {
      headers: {
        'content-type': 'image/png',
        // A stored answer never changes, so its chart never does.
        'cache-control': 'public, max-age=31536000, immutable',
      },
    })
  })
  .build()
