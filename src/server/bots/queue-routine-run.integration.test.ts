import { randomUUID } from 'node:crypto'

import { drizzle } from 'drizzle-orm/node-postgres'
import { defineJob } from 'loopzero/server/jobs'
import { createTestJobQueue, type TestJobQueue } from 'loopzero/testing'
import pg from 'pg'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import { inTransaction, type PooledDatabase } from '../db'
import * as schema from '../db/schema'
import runRoutineJob from '../jobs/run-routine'
import { queueRoutineRun } from './queue-routine-run'

/** The `run-routine` job is written by the real job backend inside the caller's transaction. */

const url = process.env.DATABASE_URL

describe.skipIf(!url)('the job of a routine run', () => {
  let pool: pg.Pool
  let db: PooledDatabase
  let jobs: TestJobQueue | undefined
  const ran: string[] = []
  const recording = defineJob(runRoutineJob.name, {
    handler: ({ input }) => {
      ran.push((input as { runId: string }).runId)
    },
  })

  beforeAll(() => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
  })

  afterEach(async () => {
    ran.length = 0
    await jobs?.close()
    jobs = undefined
  })

  afterAll(async () => {
    await pool.end()
  })

  it('is stored when the transaction commits', async () => {
    jobs = await createTestJobQueue({ pool, jobs: [recording] })
    const runId = randomUUID()

    await inTransaction(db, (_tx, client) => queueRoutineRun(jobs!.backend)(client, runId))
    await jobs.drain()

    expect(ran).toEqual([runId])
  })

  it('is gone when the transaction rolls back after it was written', async () => {
    jobs = await createTestJobQueue({ pool, jobs: [recording] })

    await expect(
      inTransaction(db, async (_tx, client) => {
        await queueRoutineRun(jobs!.backend)(client, randomUUID())
        throw new Error('the run could not be written')
      }),
    ).rejects.toThrow(/could not be written/)
    await jobs.drain()

    expect(ran).toEqual([])
  })
})
