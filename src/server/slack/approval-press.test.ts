import { createHmac } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { APPROVAL_JOB, type ApprovalTapJob } from '../bots/approvals'
import { slackInteraction, type CardPressJob } from './approval-press'

const SECRET = 'fixture-signing-secret'
const OWNER = 'UOWNER'

/** A button press posted the way Slack posts one: a form with `payload`, signed with the secret. */
function pressed(data: string, userId = OWNER, secret = SECRET): Request {
  const payload = {
    type: 'block_actions',
    user: { id: userId },
    team: { id: 'T1' },
    channel: { id: 'C1' },
    container: { message_ts: '1700.1' },
    response_url: 'https://hooks.slack.test/actions/1',
    actions: [{ action_id: 'button-0-0', value: data }],
  }
  const body = new URLSearchParams({ payload: JSON.stringify(payload) }).toString()
  const timestamp = String(Math.floor(Date.now() / 1000))
  const signature = `v0=${createHmac('sha256', secret).update(`v0:${timestamp}:${body}`).digest('hex')}`
  return new Request('https://app.test/api/channels/slack-interactions', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'x-slack-request-timestamp': timestamp,
      'x-slack-signature': signature,
    },
    body,
  })
}

function deps() {
  const cardPresses: CardPressJob[] = []
  const jobs: ApprovalTapJob[] = []
  const replaced: { url: string; text: string }[] = []
  return {
    jobs,
    replaced,
    cardPresses,
    deps: {
      enqueueCardPress: async (job: CardPressJob) => void cardPresses.push(job),
      signingSecret: SECRET,
      ownerId: OWNER,
      enqueue: async (job: ApprovalTapJob) => void jobs.push(job),
      replaceMessage: async (url: string, text: string) => void replaced.push({ url, text }),
    },
  }
}

describe("the owner's tap on an approval button in Slack", () => {
  it('queues the answer once per request and replaces the buttons with what was decided', async () => {
    const d = deps()
    const response = await slackInteraction(pressed('task:yes:a1'), d.deps)
    expect(response.status).toBe(200)
    expect(d.jobs).toEqual([
      {
        name: APPROVAL_JOB,
        input: { approvalId: 'a1', approved: true, by: `slack:${OWNER}` },
        idempotencyKey: 'approval-tap:a1',
      },
    ])
    expect(d.replaced).toEqual([
      { url: 'https://hooks.slack.test/actions/1', text: 'Approved. Starting it now.' },
    ])
  })

  it('takes a denial the same way', async () => {
    const d = deps()
    await slackInteraction(pressed('task:no:a1'), d.deps)
    expect(d.jobs[0]!.input.approved).toBe(false)
    expect(d.replaced[0]!.text).toBe('Denied. It will not start.')
  })

  it('decides nothing for someone else in the channel', async () => {
    const d = deps()
    const response = await slackInteraction(pressed('task:yes:a1', 'UOTHER'), d.deps)
    expect(response.status).toBe(200)
    expect(d.jobs).toEqual([])
    expect(d.replaced).toEqual([])
  })

  it('refuses a press signed with another secret', async () => {
    const d = deps()
    const response = await slackInteraction(pressed('task:yes:a1', OWNER, 'another'), d.deps)
    expect(response.status).toBe(401)
    expect(d.jobs).toEqual([])
  })

  it('answers 503 and decides nothing when Slack is not configured', async () => {
    const d = deps()
    const response = await slackInteraction(pressed('task:yes:a1'), {
      ...d.deps,
      signingSecret: undefined,
    })
    expect(response.status).toBe(503)
    expect(d.jobs).toEqual([])
  })

  it('ignores a button that is not an approval', async () => {
    const d = deps()
    const response = await slackInteraction(pressed('something:else'), d.deps)
    expect(response.status).toBe(200)
    expect(d.jobs).toEqual([])
  })
})

const CARD = '0b5c9a8e-1f00-4c1e-9d2a-3f4b5c6d7e8f'

describe("the owner's tap on a card's Publish or Skip in Slack", () => {
  it('queues the decision with the address that answers the press', async () => {
    const d = deps()

    const response = await slackInteraction(pressed(`card:publish:${CARD}`), d.deps)

    expect(response.status).toBe(200)
    expect(d.cardPresses).toEqual([
      {
        name: 'slack-card-press',
        input: {
          cardId: CARD,
          action: 'publish',
          responseUrl: 'https://hooks.slack.test/actions/1',
        },
        idempotencyKey: `slack-card-press:${CARD}:publish`,
      },
    ])
    expect(d.jobs).toEqual([])
  })

  it("decides nothing on anyone else's tap", async () => {
    const d = deps()

    await slackInteraction(pressed(`card:skip:${CARD}`, 'USOMEONE'), d.deps)

    expect(d.cardPresses).toEqual([])
  })
})
