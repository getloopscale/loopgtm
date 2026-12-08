import type { PostgresJobBackend } from 'loopzero/server/jobs'

import type { EnqueueRun } from './routines'

/**
 * Stores the `run-routine` job of a run inside the transaction that writes the run. Keyed by the
 * run, so a run never gets two jobs.
 */
export function queueRoutineRun(backend: PostgresJobBackend): EnqueueRun {
  return (client, runId) =>
    backend.enqueueInTransaction(client, {
      name: 'run-routine',
      input: { runId },
      idempotencyKey: `run-routine:${runId}`,
    })
}
