import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { runMakeVideo } from '../video/make'

/** Makes one short video: screenshots of the site, a script, one render per aspect ratio. */
export default defineJob('make-video', {
  input: z.object({ videoId: z.uuid() }),
  // A failed run marks the video failed with its reason; the person asks for a new one.
  maxAttempts: 1,
  async handler({ input, signal, extendLease }) {
    await runMakeVideo(input.videoId, { db: getDb(), signal, extendLease })
  },
})
