import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { previewBudgetLine, queueProposalCard, rendererVideoFrame } from '../brand/previews'
import { getDb } from '../db'
import { videosDir } from '../video/make'
import { rendererClient } from '../video/renderer'

/**
 * Draws the before and after previews of a proposed brand kit version and puts it in the approval
 * queue as a `brand` card. A video frame the render service cannot draw leaves its error on the
 * card instead of holding the card back. The card is filed once per version.
 */
export default defineJob('brand-preview', {
  input: z.object({
    versionId: z.uuid(),
    rationale: z.string().max(400).nullable(),
    /** The symbol the "after" cover draws, for a proposal that adds one. */
    coverSymbol: z.string().optional(),
  }),
  maxAttempts: 3,
  async handler({ input, signal }) {
    const outcome = await queueProposalCard(
      getDb(),
      input.versionId,
      input.rationale,
      { videoFrame: rendererVideoFrame(rendererClient({ signal }), videosDir()) },
      input.coverSymbol,
    )
    console.log(previewBudgetLine(input.versionId, outcome))
  },
})
