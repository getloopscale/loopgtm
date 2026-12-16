import type { StartTask } from '../agents/tools/cmo'
import { jobBackend } from '../db/job-backend'
import type { DocumentKind } from '../strategy/kinds'

/** The one call of the job backend that starting a task needs. */
export type TaskQueue = {
  enqueue(job: {
    name: string
    input: Record<string, unknown>
    idempotencyKey?: string
  }): Promise<{ jobId: string }>
}

const today = () => new Date().toISOString().slice(0, 10)

/** The job behind each task, with its input. */
function jobOf(projectId: string, task: StartTask, kinds: readonly DocumentKind[] | undefined) {
  switch (task) {
    case 'crawl':
      return { name: 'crawl-site', input: { projectId } }
    case 'seo-audit':
      return { name: 'audit-site', input: { projectId } }
    case 'geo':
      return { name: 'geo-run', input: { projectId } }
    case 'track-ranks':
      return { name: 'track-ranks', input: { projectId } }
    case 'marketing-mix':
      return { name: 'fit-marketing-mix', input: { projectId } }
    case 'news':
      return { name: 'read-news', input: { projectId } }
    case 'trend-check':
      return { name: 'trend-check', input: { projectId } }
    case 'post-metrics':
      return { name: 'read-metrics', input: { day: today() } }
    case 'github-metrics':
      return { name: 'read-github', input: { day: today() } }
    case 'find-creators':
      return { name: 'find-creators', input: { projectId } }
    case 'reddit-replies':
      return { name: 'reddit-replies', input: { projectId } }
    case 'release-posts':
      return { name: 'release-posts', input: { projectId } }
    case 'brand':
      return { name: 'generate-brand', input: { projectId } }
    case 'x-posts':
    case 'linkedin-posts':
      return {
        name: 'draft-social',
        input: { projectId, channel: task === 'x-posts' ? 'x' : 'linkedin' },
      }
    case 'write-documents':
      return { name: 'write-documents', input: { projectId, kinds } }
  }
}

/**
 * Queues the job of one start_task task. The chat tool and an approved meeting action both start
 * work this way; the action passes an idempotency key, so a publish that runs twice queues once.
 */
export async function enqueueStartTask(
  projectId: string,
  task: StartTask,
  kinds?: readonly DocumentKind[],
  opts: { idempotencyKey?: string } = {},
  queue: TaskQueue = jobBackend(),
): Promise<{ jobId: string }> {
  const job = jobOf(projectId, task, kinds)
  return queue.enqueue(opts.idempotencyKey ? { ...job, idempotencyKey: opts.idempotencyKey } : job)
}
