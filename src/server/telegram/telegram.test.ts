import { describe, expect, it } from 'vitest'

import { answerTelegram, ownerIdFrom, readTelegramMessage, sendTelegram } from './bot'
import { telegramWebhook } from './webhook'

const update = (from: number, text: string) => ({
  update_id: 7,
  message: { message_id: 1, from: { id: from }, chat: { id: from, type: 'private' }, text },
})

describe('reading a Telegram update', () => {
  it('reads the chat, the sender and the text of a text message', () => {
    expect(readTelegramMessage(update(42, 'How is the site doing?'))).toEqual({
      updateId: 7,
      chatId: 42,
      fromId: 42,
      text: 'How is the site doing?',
    })
  })

  it('ignores an update without text, such as a photo or an edited message', () => {
    expect(
      readTelegramMessage({ update_id: 8, message: { chat: { id: 1 }, from: { id: 1 } } }),
    ).toBeNull()
    expect(readTelegramMessage({ update_id: 9, edited_message: update(1, 'x').message })).toBeNull()
    expect(readTelegramMessage('not json')).toBeNull()
  })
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
      { updateId: 1, chatId: 42, fromId: 42, text: 'hi' },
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
      { updateId: 1, chatId: 7, fromId: 7, text: 'hi' },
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
        { updateId: 1, chatId: 42, fromId: 42, text: 'hi' },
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

describe('sending through the Bot API', () => {
  it('splits a long answer into messages Telegram accepts', async () => {
    const bodies: { chat_id: number; text: string }[] = []
    await sendTelegram({
      token: 't',
      chatId: 42,
      text: 'a'.repeat(5000),
      fetch: async (url, init) => {
        expect(String(url)).toBe('https://api.telegram.org/bott/sendMessage')
        bodies.push(JSON.parse(String(init?.body)))
        return Response.json({ ok: true })
      },
    })
    expect(bodies.map((b) => b.text.length)).toEqual([4096, 904])
    expect(bodies.every((b) => b.chat_id === 42)).toBe(true)
  })

  it('fails with the description Telegram returns', async () => {
    await expect(
      sendTelegram({
        token: 't',
        chatId: 42,
        text: 'x',
        fetch: async () =>
          Response.json({ ok: false, description: 'Forbidden: bot was blocked' }, { status: 403 }),
      }),
    ).rejects.toThrow(/Telegram sendMessage failed \(403\): Forbidden: bot was blocked/)
  })
})

describe('the webhook', () => {
  const post = (secret: string, body: unknown) =>
    new Request('https://gtm.example/api/channels/telegram', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret },
      body: JSON.stringify(body),
    })

  it('refuses a delivery without the secret set on setWebhook', async () => {
    const queued: unknown[] = []
    const res = await telegramWebhook(post('wrong', update(42, 'hi')), {
      secret: 'right',
      enqueue: (m) => void queued.push(m),
      enqueueButton: () => {},
    })
    expect(res.status).toBe(401)
    expect(queued).toEqual([])
  })

  it('queues the reply to a text message and answers Telegram at once', async () => {
    const queued: unknown[] = []
    const res = await telegramWebhook(post('right', update(42, 'hi')), {
      secret: 'right',
      enqueue: (m) => void queued.push(m),
      enqueueButton: () => {},
    })
    expect(res.status).toBe(200)
    expect(queued).toEqual([{ updateId: 7, chatId: 42, fromId: 42, text: 'hi' }])
  })

  it('accepts and drops an update that is not a text message', async () => {
    const queued: unknown[] = []
    const res = await telegramWebhook(post('right', { update_id: 3 }), {
      secret: 'right',
      enqueue: (m) => void queued.push(m),
      enqueueButton: () => {},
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
    })
    expect(res.status).toBe(503)
  })
})
