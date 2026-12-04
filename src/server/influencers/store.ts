import { and, asc, desc, eq } from 'drizzle-orm'

import type { Database } from '../db'
import { creatorCampaigns, creators } from '../db/schema'
import { CampaignError, moveCampaign, type CampaignState } from './rules'

export async function listCreators(db: Database, projectId: string) {
  return db
    .select()
    .from(creators)
    .where(eq(creators.projectId, projectId))
    .orderBy(asc(creators.foundAt))
}

export async function listCampaigns(db: Database, projectId: string) {
  return db
    .select()
    .from(creatorCampaigns)
    .where(eq(creatorCampaigns.projectId, projectId))
    .orderBy(desc(creatorCampaigns.createdAt))
}

/** Starts a campaign with a creator of the same project. */
export async function addCampaign(
  db: Database,
  input: { projectId: string; creatorId: string; brief: string },
) {
  const [creator] = await db
    .select({ id: creators.id })
    .from(creators)
    .where(and(eq(creators.id, input.creatorId), eq(creators.projectId, input.projectId)))
  if (!creator) throw new CampaignError(`Creator ${input.creatorId} does not exist in this project`)
  const [row] = await db.insert(creatorCampaigns).values(input).returning()
  if (!row) throw new Error('Could not add the campaign')
  return row
}

/**
 * Records what a person did on a campaign: a new step, the agreed fee, the post address or notes.
 * The step follows the rules in `rules.ts`, under a row lock so two changes cannot cross.
 */
export async function updateCampaign(
  db: Database,
  projectId: string,
  campaignId: string,
  change: { state?: CampaignState; postUrl?: string; feeUsd?: number; notes?: string },
) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(creatorCampaigns)
      .where(and(eq(creatorCampaigns.id, campaignId), eq(creatorCampaigns.projectId, projectId)))
      .for('update')
    if (!row) throw new CampaignError(`Campaign ${campaignId} does not exist in this project`)
    const postUrl = change.postUrl ?? row.postUrl
    const state =
      change.state && change.state !== row.state
        ? moveCampaign(row.state, change.state, { postUrl })
        : row.state
    const [updated] = await tx
      .update(creatorCampaigns)
      .set({
        state,
        postUrl,
        feeUsd: change.feeUsd ?? row.feeUsd,
        notes: change.notes ?? row.notes,
        updatedAt: new Date(),
      })
      .where(eq(creatorCampaigns.id, campaignId))
      .returning()
    return updated!
  })
}
