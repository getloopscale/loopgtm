import { describe, expect, it } from 'vitest'

import { DecisionError } from '../queue/store'
import { fakeBotApi } from './fake-bot-api'
import { telegramTransport } from './transport'
import { cardMessage, parseButton, pressButton, type ButtonPress } from './cards'
import { telegramWebhook } from './webhook'

const card = {
  id: '6f1c2a4e-0b7d-4c55-9d43-3a1f8e2b9c10',
  agent: 'x',
  channel: 'x',
  title: null,
  body: 'Deploy an agent with one command.',
  rationale: 'Answers the top question of the week',
  projectName: 'LoopScale',
}

describe('a queue card on Telegram', () => {
  it('shows the channel, the project, the text and why the agent wrote it', () => {
    const { text } = cardMessage(card)
    expect(text).toContain('LoopScale')
    expect(text).toContain('x')
    expect(text).toContain('Deploy an agent with one command.')
    expect(text).toContain('Answers the top question of the week')
  })

  it('names a brand kit change as one and points to its previews in the queue', () => {
    const { text } = cardMessage(
      {
        ...card,
        channel: 'brand',
        title: 'Brand kit version 2',
        body: 'Video palette: light → dark',
      },
      { queueUrl: 'https://gtm.example/queue' },
    )
    expect(text).toMatch(/^Brand kit change · LoopScale\nBrand kit version 2\n/)
    expect(text).toContain('Video palette: light → dark')
    expect(text).toContain('Previews: https://gtm.example/queue')
  })

  it('has an Approve and a Skip button that name the card', () => {
    const { buttons } = cardMessage(card)
    expect(buttons).toEqual([
      [
        { label: 'Approve', action: { kind: 'callback', data: `approve:${card.id}` } },
        { label: 'Skip', action: { kind: 'callback', data: `skip:${card.id}` } },
      ],
    ])
  })

  it('fits a long article in one Telegram message', () => {
    const { text } = cardMessage({
      ...card,
      channel: 'blog',
      title: 'A guide',
      body: 'a'.repeat(9000),
    })
    expect(text.length).toBeLessThanOrEqual(4096)
    expect(text).toContain('A guide')
  })
})

describe('the data of a card button', () => {
  it('knows the two buttons and nothing else', () => {
    expect(parseButton(`approve:${card.id}`)).toEqual({ action: 'approve', cardId: card.id })
    expect(parseButton(`skip:${card.id}`)).toEqual({ action: 'skip', cardId: card.id })
    expect(parseButton(`publish:${card.id}`)).toBeNull()
    expect(parseButton('approve:not-a-card')).toBeNull()
  })
})

describe('pressing a button', () => {
  const press = (fromId: number, data: string): ButtonPress => ({
    updateId: 1,
    callbackId: 'cb',
    fromId,
    chatId: fromId,
    messageId: 9,
    data,
  })

  function deps(decide: (cardId: string, action: 'approve' | 'skip') => Promise<unknown>) {
    const answers: string[] = []
    const cleared: [number, number][] = []
    return {
      answers,
      cleared,
      deps: {
        ownerId: 42,
        decide,
        answer: async (_id: string, text: string) => void answers.push(text),
        clearButtons: async (chatId: number, messageId: number) =>
          void cleared.push([chatId, messageId]),
      },
    }
  }

  it('approves the card for the owner and takes the buttons off the message', async () => {
    const decided: [string, string][] = []
    const d = deps(async (id, action) => (decided.push([id, action]), { status: 'approved' }))
    expect(await pressButton(press(42, `approve:${card.id}`), d.deps)).toBe('approve')
    expect(decided).toEqual([[card.id, 'approve']])
    expect(d.answers).toEqual(['Approved'])
    expect(d.cleared).toEqual([[42, 9]])
  })

  it('skips the card for the owner', async () => {
    const decided: string[] = []
    const d = deps(async (_id, action) => (decided.push(action), { status: 'skipped' }))
    expect(await pressButton(press(42, `skip:${card.id}`), d.deps)).toBe('skip')
    expect(decided).toEqual(['skip'])
    expect(d.answers).toEqual(['Skipped'])
  })

  it('decides nothing when anyone else presses, and tells them only the owner decides', async () => {
    let decided = false
    const d = deps(async () => ((decided = true), {}))
    expect(await pressButton(press(7, `approve:${card.id}`), d.deps)).toBe('refused')
    expect(decided).toBe(false)
    expect(d.answers).toEqual(['Only the owner can approve or skip cards'])
    expect(d.cleared).toEqual([])
  })

  it('says why when the card was already decided in the app, and takes the buttons off', async () => {
    const d = deps(async () => {
      throw new DecisionError('The card is already approved')
    })
    expect(await pressButton(press(42, `approve:${card.id}`), d.deps)).toBe('conflict')
    expect(d.answers).toEqual(['The card is already approved'])
    expect(d.cleared).toEqual([[42, 9]])
  })

  it('says so when the card no longer exists', async () => {
    const d = deps(async () => undefined)
    expect(await pressButton(press(42, `approve:${card.id}`), d.deps)).toBe('conflict')
    expect(d.answers).toEqual(['This card is no longer in the queue'])
  })
})

describe('a card sent to Telegram', () => {
  it('goes out with its two buttons under it, each within the 64 bytes of callback data', async () => {
    const api = await fakeBotApi()
    try {
      const transport = telegramTransport('1:t', { apiBase: api.apiBase })
      const { text, buttons } = cardMessage(card)
      await transport.send({ chatId: 42 }, text, { buttons })
      expect(api.of('sendMessage')[0]?.reply_markup).toEqual({
        inline_keyboard: [
          [
            { text: 'Approve', callback_data: `approve:${card.id}` },
            { text: 'Skip', callback_data: `skip:${card.id}` },
          ],
        ],
      })
    } finally {
      await api.close()
    }
  })
})

describe('the webhook with buttons', () => {
  it('queues a button press apart from messages', async () => {
    const messages: unknown[] = []
    const presses: unknown[] = []
    const res = await telegramWebhook(
      new Request('https://gtm.example/api/channels/telegram', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 's' },
        body: JSON.stringify({
          update_id: 12,
          callback_query: {
            id: 'cb',
            chat_instance: 'c',
            from: { id: 42, is_bot: false, first_name: 'Paulo' },
            message: { message_id: 3, date: 0, chat: { id: 42, type: 'private' } },
            data: 'skip:x',
          },
        }),
      }),
      {
        secret: 's',
        enqueue: async (m) => void messages.push(m),
        enqueueButton: async (p) => void presses.push(p),
        enqueueMigration: async () => undefined,
      },
    )
    expect(res.status).toBe(200)
    expect(messages).toEqual([])
    expect(presses).toEqual([
      { updateId: 12, callbackId: 'cb', fromId: 42, chatId: 42, messageId: 3, data: 'skip:x' },
    ])
  })
})
