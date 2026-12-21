import { describe, expect, it } from 'vitest'

import {
  cardTargetLine,
  readCardPress,
  slackCardMessage,
  slackDecidedMessage,
  type SlackCard,
} from './cards'

const CARD = '0b5c9a8e-1f00-4c1e-9d2a-3f4b5c6d7e8f'
const card: SlackCard = {
  agent: 'talon',
  id: CARD,
  channel: 'x',
  title: null,
  body: 'Agents fail in production for boring reasons.\n---\nhttps://www.getloopscale.com/blog/a/',
  rationale: 'Sums up the article of the day',
  projectName: 'LoopScale',
  article: 'https://www.getloopscale.com/blog/a/',
}

describe('a social card sent to the owner in Slack', () => {
  it('is signed by the lead bot and carries Publish, Skip and Adjust', () => {
    const message = slackCardMessage(card, {
      sender: 'Luis',
      queueUrl: 'https://gtm.example/queue',
    })

    expect(message.text).toContain('*Luis*')
    expect(JSON.stringify(message.blocks)).toContain('https://www.getloopscale.com/blog/a/')
    const actions = message.blocks.find((b) => b.type === 'actions')
    expect(actions).toMatchObject({
      elements: [
        { value: `card:publish:${CARD}`, style: 'primary' },
        { value: `card:skip:${CARD}` },
        { url: 'https://gtm.example/queue' },
      ],
    })
  })

  it('shows the first comment a LinkedIn post will get', () => {
    const message = slackCardMessage(
      {
        ...card,
        channel: 'linkedin',
        article: null,
        payload: { comment: 'https://www.getloopscale.com/pt-br/blog/a/' },
      },
      { sender: 'Luis', queueUrl: 'https://gtm.example/queue' },
    )
    expect(message.blocks).toContainEqual({
      type: 'context',
      elements: [
        {
          type: 'mrkdwn',
          text: 'First comment, posted right after the post: https://www.getloopscale.com/pt-br/blog/a/',
        },
      ],
    })
  })

  it('shows the post on X a reply answers, so it is approved with what it answers', () => {
    const message = slackCardMessage(
      {
        ...card,
        channel: 'x-reply',
        title: 'Reply to @someone',
        article: null,
        payload: { replyTo: 'https://x.com/someone/status/100' },
      },
      { sender: 'Luis', queueUrl: 'https://gtm.example/queue' },
    )
    expect(message.text).toContain('ready to go out on X')
    expect(message.blocks).toContainEqual({
      type: 'context',
      elements: [{ type: 'mrkdwn', text: 'Replies to: https://x.com/someone/status/100' }],
    })
  })

  it('says a brand card changes the kit on Publish, and links its previews', () => {
    const brand: SlackCard = {
      ...card,
      channel: 'brand',
      title: 'Brand kit version 2',
      body: 'Accent (light): #556B00 → #2C5E99',
      article: null,
    }
    const message = slackCardMessage(brand, {
      sender: 'Luis',
      queueUrl: 'https://gtm.example/queue',
    })

    expect(message.text).toBe(
      '*Luis*: *Brand kit version 2* for LoopScale. The kit changes only when you tap Publish; the previews are in the queue.',
    )
    const actions = message.blocks.find((b) => b.type === 'actions')
    expect(actions).toMatchObject({
      elements: [
        { value: `card:publish:${CARD}` },
        { value: `card:skip:${CARD}` },
        { text: { text: 'See previews' }, url: 'https://gtm.example/queue' },
      ],
    })
  })

  it('says it is a reminder when the card still waits', () => {
    const message = slackCardMessage(card, {
      sender: 'Luis',
      queueUrl: 'https://gtm.example/queue',
      reminder: true,
    })

    expect(message.text).toMatch(/still waiting/i)
  })

  it('names the video that goes out with the post and links it, so it is seen before Publish', () => {
    const url = `/api/projects/${CARD}/videos/${CARD}?ratio=1:1`
    const message = slackCardMessage(
      { ...card, channel: 'linkedin', media: [{ url, alt: 'Follow a refund run' }] },
      { sender: 'Luis', queueUrl: 'https://gtm.example/queue' },
    )
    expect(message.blocks).toContainEqual({
      type: 'context',
      elements: [
        {
          type: 'mrkdwn',
          text: `Video (1:1) that goes out with it: <https://gtm.example${url}|Follow a refund run>`,
        },
      ],
    })
  })

  it('names the owner in a channel, so Slack notifies them', () => {
    const message = slackCardMessage(card, {
      sender: 'Luis',
      queueUrl: 'https://gtm.example/queue',
      mention: 'UOWNER',
    })
    expect(message.text.startsWith('<@UOWNER> ')).toBe(true)
  })

  it.each([
    ['skipped', /Skipped.*not go out.*Off topic/],
    ['failed', /Not published.*Rate limited/],
    ['needs_check', /may or may not be there/],
    ['approved', /goes out now/],
    ['scheduled', /<!date\^1797343200\^\{time\}\|14:00 UTC>/],
  ])('says what became of a card that is %s', (status, words) => {
    const message = slackDecidedMessage(
      card,
      {
        status,
        externalUrl: null,
        skipReason: 'Off topic',
        scheduledFor: new Date('2026-12-15T14:00:00Z'),
        error: 'Rate limited',
      },
      { queueUrl: 'https://gtm.example/queue' },
    )
    expect(message.text).toMatch(words)
    expect(message.blocks.some((b) => b.type === 'actions')).toBe(false)
  })

  it('cuts a text longer than a Slack section can show', () => {
    const long = { ...card, body: 'a'.repeat(5000) }
    const message = slackCardMessage(long, { sender: 'Luis', queueUrl: 'https://gtm.example/q' })

    for (const block of message.blocks) {
      if (block.type === 'section') expect(block.text.text.length).toBeLessThanOrEqual(3000)
    }
  })
})

describe('reading a press on a card button', () => {
  it('reads Publish and Skip', () => {
    expect(readCardPress(`card:publish:${CARD}`)).toEqual({ action: 'publish', cardId: CARD })
    expect(readCardPress(`card:skip:${CARD}`)).toEqual({ action: 'skip', cardId: CARD })
  })

  it('ignores any other button', () => {
    expect(readCardPress(`task:yes:${CARD}`)).toBeNull()
    expect(readCardPress('card:publish:not-a-card')).toBeNull()
    expect(readCardPress(`card:adjust:${CARD}`)).toBeNull()
  })
})

describe('the line that says which post on X a card acts on', () => {
  it('names the post a repost reposts', () => {
    expect(
      cardTargetLine({ channel: 'x-repost', payload: { repostOf: 'https://x.com/a/status/1' } }),
    ).toBe('Reposts: https://x.com/a/status/1')
  })

  it('names the card a reply waits for when its post has no address yet', () => {
    expect(cardTargetLine({ channel: 'x-reply', payload: { afterCard: 'c1' } })).toBe(
      'Replies to the X post of card c1, once that card goes out',
    )
  })

  it('says nothing for a post of its own', () => {
    expect(cardTargetLine({ channel: 'x', payload: { afterCard: 'c1' } })).toBeNull()
  })
})
