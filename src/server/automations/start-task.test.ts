import { describe, expect, it } from 'vitest'

import { enqueueStartTask, type TaskQueue } from './start-task'

function recorder() {
  const jobs: Parameters<TaskQueue['enqueue']>[0][] = []
  const queue: TaskQueue = {
    enqueue: async (job) => {
      jobs.push(job)
      return { jobId: `job-${jobs.length}` }
    },
  }
  return { jobs, queue }
}

const PROJECT = '7c9e6679-7425-40de-944b-e07fc1f90ae7'

describe('starting a task', () => {
  it('queues the job of the task for the project and returns its id', async () => {
    const { jobs, queue } = recorder()
    const { jobId } = await enqueueStartTask(PROJECT, 'seo-audit', undefined, {}, queue)
    expect(jobId).toBe('job-1')
    expect(jobs).toEqual([{ name: 'audit-site', input: { projectId: PROJECT } }])
  })

  it('writes the named strategy documents', async () => {
    const { jobs, queue } = recorder()
    await enqueueStartTask(PROJECT, 'write-documents', ['competitors'], {}, queue)
    expect(jobs).toEqual([
      { name: 'write-documents', input: { projectId: PROJECT, kinds: ['competitors'] } },
    ])
  })

  it('writes the posts about new releases of the followed repositories', async () => {
    const { jobs, queue } = recorder()
    await enqueueStartTask(PROJECT, 'release-posts', undefined, {}, queue)
    expect(jobs).toEqual([{ name: 'release-posts', input: { projectId: PROJECT } }])
  })

  it('drafts posts on the channel the task names', async () => {
    const { jobs, queue } = recorder()
    await enqueueStartTask(PROJECT, 'linkedin-posts', undefined, {}, queue)
    expect(jobs[0]).toEqual({
      name: 'draft-social',
      input: { projectId: PROJECT, channel: 'linkedin' },
    })
  })

  it('carries an idempotency key, so a caller that runs twice queues one job', async () => {
    const { jobs, queue } = recorder()
    await enqueueStartTask(PROJECT, 'x-posts', undefined, { idempotencyKey: 'k1' }, queue)
    expect(jobs[0]).toMatchObject({ name: 'draft-social', idempotencyKey: 'k1' })
  })
})
