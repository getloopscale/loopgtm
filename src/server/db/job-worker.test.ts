import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { JOB_WORKER } from './config'

/**
 * A deploy stops the app container while a bot may be answering. The worker lets that answer
 * finish before the process exits, and Docker has to wait for it: past `stop_grace_period` it kills
 * the process, and a reply job runs once, so the question would go unanswered.
 */

const compose = readFileSync('ops/deploy/compose.yaml', 'utf8')

function appGraceSeconds(): number | undefined {
  const app = compose.slice(compose.indexOf('\n  app:'), compose.indexOf('\n  postgres:'))
  const match = /^ {4}stop_grace_period: (\d+)s$/m.exec(app)
  return match ? Number(match[1]) : undefined
}

describe('stopping the app during a deploy', () => {
  it('lets the worker wait long enough for a bot answer in progress', () => {
    expect(JOB_WORKER.shutdownTimeoutMs).toBeGreaterThanOrEqual(120_000)
  })

  it('gives the container more time to stop than the worker waits', () => {
    expect(appGraceSeconds()).toBeGreaterThan(JOB_WORKER.shutdownTimeoutMs / 1000)
  })
})
