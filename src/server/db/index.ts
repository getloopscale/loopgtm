// Adapted from getloopscale/loopfactory (Apache-2.0), src/server/db/index.ts. See NOTICE.
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { getStorageManager, type PostgresFactory } from 'loopzero/server/storage'

import { DATABASE_NAME } from './config'
import * as schema from './schema'

export { DatabaseConfigError, readDatabaseUrl } from './config'

export type Database = NodePgDatabase<typeof schema>

/** A database on the process pool, which can hand out one connection for a transaction. */
export type PooledDatabase = Database & { $client: pg.Pool }

/**
 * The process-wide pool, owned by LoopZero's storage manager so that it is drained on shutdown
 * and survives Postgres dropping an idle connection. Created on first use, so importing this
 * module never connects.
 */
export function getPool(): pg.Pool {
  return getStorageManager().usePostgres(DATABASE_NAME, createPool) as pg.Pool
}

/** How the storage manager builds the pool: from the server and database in `loopzero.config.ts`. */
export const createPool: PostgresFactory = (server, db) => {
  const { host, port, user, password } = server
  return new pg.Pool({ host, port, user, password, database: db.database, ...db.pool })
}

export function getDb(): PooledDatabase {
  return drizzle(getPool(), { schema })
}

/**
 * Runs `work` in one transaction on one connection, handed over both as a database and as the raw
 * client, so a job queued through `JobBackend.enqueueInTransaction(client, …)` commits or rolls back
 * with the rows `work` writes. Drizzle's own `transaction` does not expose its client.
 */
export async function inTransaction<T>(
  db: PooledDatabase,
  work: (tx: Database, client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await db.$client.connect()
  let broken: Error | undefined
  try {
    await client.query('BEGIN')
    const result = await work(drizzle(client, { schema }), client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    try {
      await client.query('ROLLBACK')
    } catch (rollbackError) {
      // The connection is in an unknown state: it is destroyed rather than returned to the pool.
      broken = rollbackError instanceof Error ? rollbackError : new Error(String(rollbackError))
      console.error(`db: rollback failed, connection discarded: ${broken.message}`)
    }
    throw error
  } finally {
    client.release(broken)
  }
}
