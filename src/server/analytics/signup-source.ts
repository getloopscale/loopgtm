import { eq } from 'drizzle-orm'

import type { Database } from '../db'
import { projects } from '../db/schema'

/**
 * The Cloudflare D1 database of a project's waiting list, read for its sign ups on Analytics, or
 * null when none is set. Undefined when the project does not exist.
 */
export async function signupsDatabase(
  db: Database,
  projectId: string,
): Promise<string | null | undefined> {
  const [row] = await db
    .select({ databaseId: projects.signupsDatabaseId })
    .from(projects)
    .where(eq(projects.id, projectId))
  return row ? row.databaseId : undefined
}

/** Sets or clears (`null`) a project's sign up database; false when the project does not exist. */
export async function setSignupsDatabase(
  db: Database,
  projectId: string,
  databaseId: string | null,
): Promise<boolean> {
  const rows = await db
    .update(projects)
    .set({ signupsDatabaseId: databaseId })
    .where(eq(projects.id, projectId))
    .returning({ id: projects.id })
  return rows.length > 0
}
