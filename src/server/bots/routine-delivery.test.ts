import { describe, expect, it } from 'vitest'

import {
  deliveryRequests,
  routineDestinationSchema,
  saysNothingNew,
  slackDeliveryChannel,
  slackTargetOf,
} from './routine-delivery'

const png = async () => Buffer.from([0x89, 0x50, 0x4e, 0x47])

describe('where a routine sends its answer', () => {
  it('takes a Slack channel and a Telegram topic, and refuses anything else', () => {
    expect(
      routineDestinationSchema.parse({ platform: 'slack', teamId: 'T1', channelId: 'C1' }),
    ).toEqual({ platform: 'slack', teamId: 'T1', channelId: 'C1' })
    expect(
      routineDestinationSchema.parse({ platform: 'telegram', chatId: -1001, topicId: 6 }),
    ).toEqual({ platform: 'telegram', chatId: -1001, topicId: 6 })
    expect(() => routineDestinationSchema.parse({ platform: 'discord', id: 'x' })).toThrow()
  })

  it('keeps the Slack workspace inside the channel id, and reads it back', () => {
    const channel = slackDeliveryChannel('T1', 'C1')
    expect(slackTargetOf(channel.id)).toEqual({ teamId: 'T1', channelId: 'C1' })
  })
})

describe('an answer that says nothing is new', () => {
  it('is the marker alone, with or without spaces and a full stop', () => {
    expect(saysNothingNew('NOTHING_NEW')).toBe(true)
    expect(saysNothingNew('  NOTHING_NEW.\n')).toBe(true)
    expect(saysNothingNew('Two new stories today.')).toBe(false)
    expect(saysNothingNew('NOTHING_NEW but here is a story anyway')).toBe(false)
  })
})

describe('the messages of one delivery', () => {
  const answer = {
    botName: 'Gauge',
    text: 'Visits grew 12% this week.',
    link: 'https://gtm.example/answers?project=p&message=m',
    language: 'en',
  }

  it('puts the answer and the panel link first, then each chart and table as an image', async () => {
    const requests = await deliveryRequests({
      ...answer,
      destination: { platform: 'telegram', chatId: -1001, topicId: 6 },
      pieces: [
        { ref: 'c1', title: 'Visits over 8 weeks' },
        { ref: 't1', title: 'Signups by source' },
      ],
      png,
    })
    expect(requests).toHaveLength(3)
    expect(requests[0]).toMatchObject({
      platform: 'telegram',
      channel: { id: '-1001', type: 'thread', topicId: '6' },
      format: 'markdown',
    })
    expect(requests[0]!.text).toContain('Gauge')
    expect(requests[0]!.text).toContain('Visits grew 12% this week.')
    expect(requests[0]!.text).toContain(answer.link)
    expect(requests.slice(1).map((r) => r.text)).toEqual([
      'Visits over 8 weeks',
      'Signups by source',
    ])
    expect(requests[1]!.attachments).toEqual([
      expect.objectContaining({ kind: 'image', mediaType: 'image/png', filename: 'c1.png' }),
    ])
  })

  it('sends to a Slack channel of the workspace named', async () => {
    const [first] = await deliveryRequests({
      ...answer,
      destination: { platform: 'slack', teamId: 'T1', channelId: 'C1' },
      pieces: [],
      png,
    })
    expect(first).toMatchObject({ platform: 'slack', channel: slackDeliveryChannel('T1', 'C1') })
  })

  it('shows the charts and tables in Slack as one message of blocks, since the app uploads no files', async () => {
    const blocks = [
      {
        type: 'image' as const,
        image_url: 'https://gtm.example/api/chart-images/m/c1?sig=s',
        alt_text: 'Visits',
        title: { type: 'plain_text' as const, text: 'Visits over 8 weeks' },
      },
    ]
    const requests = await deliveryRequests({
      ...answer,
      destination: { platform: 'slack', teamId: 'T1', channelId: 'C1' },
      pieces: [{ ref: 'c1', title: 'Visits over 8 weeks' }],
      png,
      slackBlocks: blocks,
    })
    expect(requests).toHaveLength(2)
    expect(requests[1]).toMatchObject({ text: 'Visits over 8 weeks', slackBlocks: blocks })
    expect(requests[1]!.attachments).toBeUndefined()
  })

  it('answers in a Slack thread when the destination names one', async () => {
    const [first] = await deliveryRequests({
      ...answer,
      destination: { platform: 'slack', teamId: 'T1', channelId: 'C1', threadTs: '1796.01' },
      pieces: [],
      png,
    })
    expect(first!.channel).toEqual({ id: 'T1/C1', type: 'thread', topicId: '1796.01' })
  })

  it('sends to a Telegram group without a topic as a group message', async () => {
    const [first] = await deliveryRequests({
      ...answer,
      destination: { platform: 'telegram', chatId: -1001 },
      pieces: [],
      png,
    })
    expect(first!.channel).toEqual({ id: '-1001', type: 'group' })
  })
})
