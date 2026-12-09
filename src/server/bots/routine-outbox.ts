import { Outbox } from 'loopzero-gateway'

import { jobBackend } from '../db/job-backend'
import { ROUTINE_DELIVERY_JOB, type RoutineOutbox } from './routine-delivery'

let outbox: RoutineOutbox | undefined

/** The outbox routines send through: the app's job queue, handled by the routine-delivery job. */
export function routineOutbox(): RoutineOutbox {
  outbox ??= new Outbox({ queue: jobBackend(), job: ROUTINE_DELIVERY_JOB })
  return outbox
}
