import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { VOICES, videoVoiceSchema } from '../../../../shared/video-voice'
import { getDb } from '../../../db'
import { ownerOnly } from '../../../panel/policy'
import { readVideoVoice, setVideoVoice, voiceBudget } from '../../../video/voice-settings'

const params = z.object({ id: z.uuid() })
const notFound = () => Response.json({ error: 'not_found' }, { status: 404 })

/** The project's narration, the voices it may pick, and the instance's voice budget this month. */
export const GET = route()
  .policy(ownerOnly)
  .params(params)
  .handler(async ({ params }) => {
    const db = getDb()
    const voice = await readVideoVoice(db, params.id)
    if (voice === undefined) return notFound()
    return { voice, voices: VOICES, budget: await voiceBudget(db) }
  })
  .build()

/** Turns narration on with a voice and, optionally, a score, or off with null. */
export const PUT = route()
  .policy(ownerOnly)
  .params(params)
  .body(z.object({ voice: videoVoiceSchema }))
  .handler(async ({ params, body }) =>
    (await setVideoVoice(getDb(), params.id, body.voice)) ? { voice: body.voice } : notFound(),
  )
  .build()
