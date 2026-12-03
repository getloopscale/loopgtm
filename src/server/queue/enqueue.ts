import { jobBackend } from '../db/job-backend'
import { delayUntil, publishKey, type EnqueuePublish } from './store'

/** Queues a card's publish from code that runs outside a request, such as an agent's job. */
export const backendEnqueuePublish: EnqueuePublish = async (draftId, version, at) => {
  await jobBackend().enqueue({
    name: 'publish-draft',
    input: { draftId, version },
    idempotencyKey: publishKey(draftId, version),
    delaySeconds: delayUntil(at),
  })
}
