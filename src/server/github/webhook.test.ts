import { createHmac } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import { githubWebhook } from './webhook'

const SECRET = 'fixture-webhook-secret'
const PROJECT = '11111111-1111-4111-8111-111111111111'

/** A delivery signed the way GitHub signs one: `sha256=` and the HMAC-SHA256 of the body. */
function signed(event: string, payload: unknown, secret = SECRET): Request {
  const body = JSON.stringify(payload)
  const signature = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`
  return new Request('https://gtm.example/api/channels/github', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-github-event': event,
      'x-hub-signature-256': signature,
    },
    body,
  })
}

const released = (extra: Record<string, unknown> = {}) => ({
  action: 'released',
  release: { id: 42, tag_name: 'loopclaw@0.3.0', draft: false, prerelease: false },
  repository: { full_name: 'GetLoopScale/LoopZero' },
  ...extra,
})

function deps(projects: string[] = [PROJECT]) {
  return {
    secret: SECRET,
    projectsFollowing: vi.fn(async () => projects),
    enqueue: vi.fn(async () => ({ jobId: 'job-1' })),
  }
}

describe('the GitHub App webhook', () => {
  it('queues the release posts of every project that follows the repository of a new release', async () => {
    const d = deps([PROJECT, '22222222-2222-4222-8222-222222222222'])

    const response = await githubWebhook(signed('release', released()), d)

    expect(response.status).toBe(202)
    expect(d.projectsFollowing).toHaveBeenCalledWith('getloopscale/loopzero')
    expect(d.enqueue).toHaveBeenCalledTimes(2)
    expect(d.enqueue).toHaveBeenCalledWith({
      name: 'release-posts',
      input: { projectId: PROJECT },
      idempotencyKey: `release-posts:${PROJECT}:42`,
    })
  })

  it('refuses a delivery whose signature was made with another secret', async () => {
    const d = deps()

    const response = await githubWebhook(signed('release', released(), 'another-secret'), d)

    expect(response.status).toBe(401)
    expect(d.enqueue).not.toHaveBeenCalled()
  })

  it('answers 503 and queues nothing while the webhook secret is not set', async () => {
    const d = { ...deps(), secret: undefined }

    const response = await githubWebhook(signed('release', released()), d)

    expect(response.status).toBe(503)
    expect(d.enqueue).not.toHaveBeenCalled()
  })

  it('ignores a release that is only created or still a pre-release', async () => {
    const d = deps()

    await githubWebhook(signed('release', released({ action: 'created' })), d)
    await githubWebhook(
      signed(
        'release',
        released({ release: { id: 7, tag_name: 'v1.0.0-rc.1', draft: false, prerelease: true } }),
      ),
      d,
    )

    expect(d.enqueue).not.toHaveBeenCalled()
  })

  it('answers the ping GitHub sends when the webhook is saved, without queueing anything', async () => {
    const d = deps()

    const response = await githubWebhook(signed('ping', { zen: 'Keep it logically awesome.' }), d)

    expect(response.status).toBe(200)
    expect(d.enqueue).not.toHaveBeenCalled()
  })

  it('accepts a release of a repository no project follows and queues nothing', async () => {
    const d = deps([])

    const response = await githubWebhook(signed('release', released()), d)

    expect(response.status).toBe(202)
    expect(d.enqueue).not.toHaveBeenCalled()
  })
})
