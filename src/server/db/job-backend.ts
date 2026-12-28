// Adapted from getloopscale/loopfactory (Apache-2.0), src/server/factory/job-backend.ts. See NOTICE.
import { PostgresJobBackend } from 'loopzero/server/jobs'
import { getStorageManager } from 'loopzero/server/storage'

import { createPool } from './index'
import { DATABASE_NAME } from './config'

let backend: PostgresJobBackend | undefined

/**
 * The one job backend, shared by `loopzero.config.ts` and by code that has to queue a job without a
 * request: a job or a cron writes through the backend itself.
 */
export function jobBackend(): PostgresJobBackend {
  return (backend ??= PostgresJobBackend.fromStorageManager(
    getStorageManager(),
    DATABASE_NAME,
    createPool,
  ))
}
