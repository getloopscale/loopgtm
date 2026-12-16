import { eq } from 'drizzle-orm'

import type { VideoCta } from '../../shared/video-cta'
import type { Database } from '../db'
import { projects } from '../db/schema'

/** Where the project's promo videos send people, null for the site, undefined for no project. */
export async function readVideoCta(db: Database, projectId: string): Promise<VideoCta | undefined> {
  const [row] = await db
    .select({ ctaUrl: projects.videoCtaUrl })
    .from(projects)
    .where(eq(projects.id, projectId))
  return row ? row.ctaUrl : undefined
}

/** Sets where promo videos send people, or null for the site. False when the project does not exist. */
export async function setVideoCta(
  db: Database,
  projectId: string,
  ctaUrl: VideoCta,
): Promise<boolean> {
  const rows = await db
    .update(projects)
    .set({ videoCtaUrl: ctaUrl })
    .where(eq(projects.id, projectId))
    .returning({ id: projects.id })
  return rows.length > 0
}
