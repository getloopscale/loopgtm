import { eq } from 'drizzle-orm'

import { getDb, type Database } from '../db'
import { brandVersions } from '../db/schema'
import { publicOrigin } from '../oauth-state'
import { PublishError, type Publisher } from '../queue/publish'
import { activate, BrandVersionError, StaleBaseError } from './store'

/**
 * The publisher of the `brand` channel: approving a proposal's card activates its version. The
 * activation checks, under the project's brand lock, that the version the proposal was built on is
 * still the active one; when it is not, the proposal becomes `stale` and the card fails with both
 * version numbers. Nothing leaves LoopGTM, so a failure here never needs a check of a platform.
 */
export function brandPublisher(
  db: () => Database = getDb,
  origin = () => publicOrigin(process.env),
): Publisher {
  return async (card) => {
    const versionId = card.payload?.brandVersionId
    if (typeof versionId !== 'string') {
      throw new PublishError('The card names no brand version', {
        created: false,
        retryable: false,
      })
    }
    const [version] = await db().select().from(brandVersions).where(eq(brandVersions.id, versionId))
    if (!version || version.draftId !== card.id) {
      throw new PublishError(`Brand version ${versionId} does not belong to card ${card.id}`, {
        created: false,
        retryable: false,
      })
    }
    const url = `${origin()}/brand?version=${version.number}`
    // An earlier attempt activated it and its answer was lost: it is done.
    if (version.state === 'active') return { externalUrl: url }
    try {
      await activate(db(), version.id)
    } catch (error) {
      if (error instanceof StaleBaseError || error instanceof BrandVersionError) {
        throw new PublishError(error.message, { created: false, retryable: false })
      }
      // The activation is one transaction: when it throws, nothing changed.
      throw new PublishError(
        `Could not activate brand version ${version.number}: ${error instanceof Error ? error.message : String(error)}`,
        { created: false },
      )
    }
    return { externalUrl: url }
  }
}
