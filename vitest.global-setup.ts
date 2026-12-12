import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'

/**
 * Applies the migrations once, before any test file starts. Each integration test file also
 * migrates in its own `beforeAll`, so it still runs alone; against a fresh database, files running
 * in parallel would otherwise race to create the same tables and one would fail with
 * `Failed query: CREATE TABLE ...`. Once this has run, those calls find nothing left to apply.
 */
export default async function migrateOnce(): Promise<void> {
  const url = process.env.DATABASE_URL
  if (!url) return
  const pool = new pg.Pool({ connectionString: url })
  try {
    await migrate(drizzle(pool), { migrationsFolder: 'drizzle' })
  } finally {
    await pool.end()
  }
}
