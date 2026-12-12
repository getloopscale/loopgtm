import { inArray } from 'drizzle-orm'

import type { BrandPreviewView, BrandProposalView } from '../../shared/brand'
import type { Database } from '../db'
import { brandVersions, type BrandPreviews } from '../db/schema'
import { kitChanges } from './diff'

const image = (id: string | null) => (id ? `/api/images/${id}` : null)

function previewView(previews: BrandPreviews | null): BrandPreviewView | null {
  if (!previews) return null
  return {
    cover: image(previews.cover),
    figure: image(previews.figure),
    videoFrame: image(previews.videoFrame),
    ...(previews.videoFrameError ? { videoFrameError: previews.videoFrameError } : {}),
  }
}

/**
 * What the approval cards of brand proposals show, by card id: the changes from the version each
 * was built on, and the renders of both versions.
 */
export async function brandProposalViews(
  db: Database,
  cardIds: string[],
): Promise<Map<string, BrandProposalView>> {
  const views = new Map<string, BrandProposalView>()
  if (cardIds.length === 0) return views
  const proposals = await db
    .select()
    .from(brandVersions)
    .where(inArray(brandVersions.draftId, cardIds))
  const baseIds = proposals.flatMap((p) => (p.baseVersionId ? [p.baseVersionId] : []))
  const bases = baseIds.length
    ? await db.select().from(brandVersions).where(inArray(brandVersions.id, baseIds))
    : []
  for (const proposal of proposals) {
    const base = bases.find((b) => b.id === proposal.baseVersionId) ?? null
    views.set(proposal.draftId!, {
      version: proposal.number,
      baseVersion: base?.number ?? null,
      state: proposal.state,
      changes: base ? kitChanges(base.kit, proposal.kit) : [],
      before: previewView(base?.previews ?? null),
      after: previewView(proposal.previews),
    })
  }
  return views
}
