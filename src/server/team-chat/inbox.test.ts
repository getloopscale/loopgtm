import { describe, expect, it } from 'vitest'

import type { SlackMessage } from '../slack/webhook'
import type { TelegramMessage } from '../telegram/updates'
import { asOneSlackMessage, asOneTelegramMessage } from './inbox'

/** Several messages sent in a row are answered as one turn: their texts in order, replying to the last. */

const slack = (ts: string, text: string): SlackMessage => ({
  eventId: `E${ts}`,
  teamId: 'T1',
  botUserId: 'UBOT',
  channelId: 'D1',
  channelType: 'dm',
  userId: 'U1',
  ts,
  threadTs: null,
  text,
})

const telegram = (messageId: number, text: string): TelegramMessage => ({
  updateId: messageId,
  chatId: 42,
  chatType: 'private',
  messageId,
  fromId: 42,
  text,
})

describe('messages sent in a row', () => {
  it('reach the Slack turn as the last message carrying every text in order', () => {
    const one = asOneSlackMessage([
      slack('1.1', 'hi'),
      slack('1.2', 'about the report'),
      slack('1.3', 'is it ready?'),
    ])

    expect(one.ts).toBe('1.3')
    expect(one.text).toBe('hi\n\nabout the report\n\nis it ready?')
  })

  it('reach the Telegram turn as the last message carrying every text in order', () => {
    const one = asOneTelegramMessage([telegram(1, 'hi'), telegram(2, 'is it ready?')])

    expect(one.messageId).toBe(2)
    expect(one.text).toBe('hi\n\nis it ready?')
  })

  it('leave a single message as it was', () => {
    const only = slack('1.1', 'hi')

    expect(asOneSlackMessage([only])).toEqual(only)
  })

  it('refuse an empty run, which the queue never hands over', () => {
    expect(() => asOneSlackMessage([])).toThrow(/no message/)
  })
})
