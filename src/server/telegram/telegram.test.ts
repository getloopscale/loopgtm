import { describe, expect, it, vi } from 'vitest'

import { answerTelegram, ownerIdFrom } from './bot'
import { telegramWebhook } from './webhook'

const update = (from: number, text: string) => ({
  update_id: 7,
  message: {
    message_id: 1,
    date: 0,
    from: { id: from, is_bot: false, first_name: 'Paulo' },
    chat: { id: from, type: 'private' },
    text,
  },
})

describe('the owner of the bot', () => {
  it('reads TELEGRAM_OWNER_ID as a number', () => {
    expect(ownerIdFrom({ TELEGRAM_OWNER_ID: '123' })).toBe(123)
  })

  it('has no owner when the variable is missing or not a number, so nobody gets an answer', () => {
    expect(ownerIdFrom({})).toBeNull()
    expect(ownerIdFrom({ TELEGRAM_OWNER_ID: 'me' })).toBeNull()
  })
})

describe('answering a message', () => {
  it("asks the CMO and sends its answer back to the owner's chat", async () => {
    const sent: [number, string][] = []
    const result = await answerTelegram(
      { updateId: 1, chatId: 42, chatType: 'private', messageId: 1, fromId: 42, text: 'hi' },
      {
        ownerId: 42,
        askBot: async () => '',
        ask: async (text, sessionId) => `answer to ${text} in ${sessionId}`,
        send: async (chatId, text) => void sent.push([chatId, text]),
      },
    )
    expect(result).toBe('answered')
    expect(sent).toEqual([[42, 'answer to hi in telegram:42']])
  })

  it('answers nobody else and does not run the model for them', async () => {
    let asked = false
    const sent: unknown[] = []
    const result = await answerTelegram(
      { updateId: 1, chatId: 7, chatType: 'private', messageId: 1, fromId: 7, text: 'hi' },
      {
        ownerId: 42,
        askBot: async () => '',
        ask: async () => ((asked = true), ''),
        send: async (...args) => void sent.push(args),
      },
    )
    expect(result).toBe('ignored')
    expect(asked).toBe(false)
    expect(sent).toEqual([])
  })

  it('tells the owner when the CMO fails, instead of staying silent', async () => {
    const sent: string[] = []
    await expect(
      answerTelegram(
        { updateId: 1, chatId: 42, chatType: 'private', messageId: 1, fromId: 42, text: 'hi' },
        {
          ownerId: 42,
          askBot: async () => '',
          ask: async () => {
            throw new Error('usage limit reached')
          },
          send: async (_chat, text) => void sent.push(text),
        },
      ),
    ).rejects.toThrow(/usage limit/)
    expect(sent).toEqual(['The CMO could not answer: usage limit reached'])
  })
})

/** A delivery the way Telegram posts one, with the `secret_token` given to `setWebhook`. */
const post = (secret: string, body: unknown) =>
  new Request('https://gtm.example/api/channels/telegram', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret },
    body: JSON.stringify(body),
  })

describe('the webhook', () => {
  it('refuses a delivery without the secret set on setWebhook', async () => {
    const queued: unknown[] = []
    const res = await telegramWebhook(post('wrong', update(42, 'hi')), {
      secret: 'right',
      enqueue: async (m) => void queued.push(m),
      enqueueButton: async () => undefined,
      enqueueMigration: async () => undefined,
    })
    expect(res.status).toBe(401)
    expect(queued).toEqual([])
  })

  it('queues the reply to a text message and answers Telegram at once', async () => {
    const queued: unknown[] = []
    const res = await telegramWebhook(post('right', update(42, 'hi')), {
      secret: 'right',
      enqueue: async (m) => void queued.push(m),
      enqueueButton: async () => undefined,
      enqueueMigration: async () => undefined,
    })
    expect(res.status).toBe(200)
    expect(queued).toEqual([
      {
        updateId: 7,
        chatId: 42,
        chatType: 'private',
        messageId: 1,
        fromId: 42,
        fromName: 'Paulo',
        text: 'hi',
      },
    ])
  })

  it('accepts and drops an update that is not a text message', async () => {
    const queued: unknown[] = []
    const res = await telegramWebhook(post('right', { update_id: 3 }), {
      secret: 'right',
      enqueue: async (m) => void queued.push(m),
      enqueueButton: async () => undefined,
      enqueueMigration: async () => undefined,
    })
    expect(res.status).toBe(200)
    expect(queued).toEqual([])
  })

  it('answers 503 while no secret is configured, so nothing unauthenticated gets through', async () => {
    const res = await telegramWebhook(post('', update(42, 'hi')), {
      secret: undefined,
      enqueue: () => {
        throw new Error('must not queue')
      },
      enqueueButton: () => {
        throw new Error('must not queue')
      },
      enqueueMigration: () => {
        throw new Error('must not queue')
      },
    })
    expect(res.status).toBe(503)
  })

  it('queues the move of a linked group that became a supergroup', async () => {
    const moves: unknown[] = []
    const notice = {
      update_id: 21,
      message: {
        message_id: 1,
        date: 0,
        from: { id: 42, is_bot: false, first_name: 'Paulo' },
        chat: { id: -555, type: 'group', title: 'Growth' },
        migrate_to_chat_id: -100555,
      },
    }
    const res = await telegramWebhook(post('right', notice), {
      secret: 'right',
      enqueue: () => Promise.reject(new Error('a notice is not a message to answer')),
      enqueueButton: async () => undefined,
      enqueueMigration: async (m) => void moves.push(m),
    })
    expect(res.status).toBe(200)
    expect(moves).toEqual([{ updateId: 21, fromChatId: -555, toChatId: -100555 }])
  })
})

describe('an update queued before Telegram is acknowledged', () => {
  it('answers only once the message is stored', async () => {
    let store: () => void = () => undefined
    const stored = new Promise<void>((resolve) => (store = resolve))
    let answered = false

    const responding = telegramWebhook(post('right', update(42, 'hi')), {
      secret: 'right',
      enqueue: () => stored,
      enqueueButton: () => Promise.resolve(),
      enqueueMigration: () => Promise.resolve(),
    }).then((r) => {
      answered = true
      return r
    })
    await new Promise((r) => setTimeout(r, 20))

    expect(answered).toBe(false)
    store()
    expect((await responding).status).toBe(200)
  })

  it('answers 503 when the update cannot be stored, so Telegram delivers it again', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const res = await telegramWebhook(post('right', update(42, 'hi')), {
      secret: 'right',
      enqueue: () => Promise.reject(new Error('database is down')),
      enqueueButton: () => Promise.resolve(),
      enqueueMigration: () => Promise.resolve(),
    })

    expect(res.status).toBe(503)
    expect(error.mock.calls.flat().join(' ')).toMatch(/update 7.*database is down/)
    error.mockRestore()
  })
})
