import { createHmac } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import { readSlackMessage, slackWebhook, type SlackMessage } from './webhook'

const SECRET = 'fixture-signing-secret'

/** A delivery signed the way Slack signs one: HMAC-SHA256 of `v0:<timestamp>:<body>`. */
function signed(payload: unknown, secret = SECRET): Request {
  const body = JSON.stringify(payload)
  const timestamp = String(Math.floor(Date.now() / 1000))
  const signature = `v0=${createHmac('sha256', secret).update(`v0:${timestamp}:${body}`).digest('hex')}`
  return new Request('https://gtm.example/api/channels/slack', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-slack-request-timestamp': timestamp,
      'x-slack-signature': signature,
    },
    body,
  })
}

const delivery = (event: Record<string, unknown>) => ({
  type: 'event_callback',
  team_id: 'T1',
  event_id: 'Ev1',
  authorizations: [{ team_id: 'T1', user_id: 'UBOT', is_bot: true }],
  event: { type: 'message', channel: 'C1', channel_type: 'channel', user: 'U1', ...event },
})

describe('reading a delivery', () => {
  it('reads a mention of the app in a channel', () => {
    expect(readSlackMessage(delivery({ text: '<@UBOT> hi', ts: '1.100' }))).toEqual({
      eventId: 'Ev1',
      teamId: 'T1',
      botUserId: 'UBOT',
      channelId: 'C1',
      channelType: 'group',
      userId: 'U1',
      ts: '1.100',
      threadTs: null,
      text: '<@UBOT> hi',
    })
  })

  it('keeps a thread reply without a mention, with its thread', () => {
    const read = readSlackMessage(delivery({ text: 'shorter', ts: '1.300', thread_ts: '1.100' }))

    expect(read).toMatchObject({ threadTs: '1.100', text: 'shorter' })
  })

  it('leaves what is not for the team, and a delivery with no installation', () => {
    expect(readSlackMessage(delivery({ text: 'lunch?', ts: '1.1' }))).toBeNull()
    expect(readSlackMessage(delivery({ user: 'UBOT', text: '<@UBOT> me', ts: '1.1' }))).toBeNull()
    expect(
      readSlackMessage({ ...delivery({ text: '<@UBOT> hi', ts: '1.1' }), authorizations: [] }),
    ).toBeNull()
    expect(readSlackMessage('nonsense')).toBeNull()
  })
})

describe('the events address', () => {
  it("answers Slack's url_verification check with the challenge", async () => {
    const queued: SlackMessage[] = []

    const response = await slackWebhook(
      signed({ type: 'url_verification', challenge: 'c-123', token: 'legacy' }),
      { signingSecret: SECRET, enqueue: async (m) => void queued.push(m) },
    )

    expect(response.status).toBe(200)
    expect(await response.text()).toBe('c-123')
    expect(queued).toEqual([])
  })

  it('queues a message for the team and acknowledges it at once', async () => {
    const queued: SlackMessage[] = []

    const response = await slackWebhook(signed(delivery({ text: '<@UBOT> hi', ts: '1.1' })), {
      signingSecret: SECRET,
      enqueue: async (m) => void queued.push(m),
    })

    expect(response.status).toBe(200)
    expect(queued.map((m) => m.eventId)).toEqual(['Ev1'])
  })

  it('refuses a delivery signed with another secret, queuing nothing', async () => {
    const queued: SlackMessage[] = []

    const response = await slackWebhook(
      signed(delivery({ text: '<@UBOT> hi', ts: '1.1' }), 'another-secret'),
      { signingSecret: SECRET, enqueue: async (m) => void queued.push(m) },
    )

    expect(response.status).toBe(401)
    expect(queued).toEqual([])
  })

  it('answers 503 while SLACK_SIGNING_SECRET is not set', async () => {
    const response = await slackWebhook(signed({}), {
      signingSecret: undefined,
      enqueue: async () => undefined,
    })

    expect(response.status).toBe(503)
  })
})

describe('a message queued before Slack is acknowledged', () => {
  it('answers only once the message is stored', async () => {
    let store: () => void = () => undefined
    const stored = new Promise<void>((resolve) => (store = resolve))
    let answered = false

    const responding = slackWebhook(signed(delivery({ text: '<@UBOT> hi', ts: '1.1' })), {
      signingSecret: SECRET,
      enqueue: () => stored,
    }).then((r) => {
      answered = true
      return r
    })
    await new Promise((r) => setTimeout(r, 20))

    expect(answered).toBe(false)
    store()
    expect((await responding).status).toBe(200)
  })

  it('answers 503 when the message cannot be stored, so Slack delivers it again', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const response = await slackWebhook(signed(delivery({ text: '<@UBOT> hi', ts: '1.1' })), {
      signingSecret: SECRET,
      enqueue: () => Promise.reject(new Error('database is down')),
    })

    expect(response.status).toBe(503)
    expect(error.mock.calls.flat().join(' ')).toMatch(/Ev1.*database is down/)
    error.mockRestore()
  })
})
