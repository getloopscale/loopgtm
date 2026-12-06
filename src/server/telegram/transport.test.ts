import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { fakeBotApi } from './fake-bot-api'
import { telegramTransport, TelegramSendError, type TelegramTransport } from './transport'

let api: Awaited<ReturnType<typeof fakeBotApi>>
let transport: TelegramTransport

beforeEach(async () => {
  api = await fakeBotApi()
  transport = telegramTransport('123:token', { apiBase: api.apiBase })
})

afterEach(async () => {
  await api.close()
})

describe('the Telegram transport', () => {
  it('knows the bot it speaks for, from one getMe', async () => {
    expect(await transport.me()).toEqual({ id: 900, username: 'loopgtm_test_bot' })
    await transport.me()
    expect(api.of('getMe')).toHaveLength(1)
  })

  it('sends into a forum topic, as a reply, with buttons, and returns the message id', async () => {
    const id = await transport.send({ chatId: -100, topicId: 7 }, 'On it', {
      replyTo: 55,
      buttons: [[{ label: 'Stop', action: { kind: 'callback', data: 'stop:1' } }]],
    })
    expect(id).toBe(101)
    expect(api.of('sendMessage')[0]).toMatchObject({
      chat_id: -100,
      text: 'On it',
      message_thread_id: 7,
      reply_parameters: { message_id: 55 },
      reply_markup: { inline_keyboard: [[{ text: 'Stop', callback_data: 'stop:1' }]] },
    })
  })

  it('sends Markdown when asked', async () => {
    await transport.send({ chatId: 42 }, '*Done*', { markdown: true })
    expect(api.of('sendMessage')[0]).toMatchObject({ parse_mode: 'Markdown' })
  })

  it('takes the buttons off a card and leaves its text', async () => {
    await transport.clearButtons(42, 9)
    expect(api.of('editMessageReplyMarkup')[0]).toEqual({
      chat_id: 42,
      message_id: 9,
      reply_markup: { inline_keyboard: [] },
    })
  })

  it('reacts to a message and answers a button press', async () => {
    await transport.react(-100, 55, '👀')
    await transport.answerPress('press-1', 'Stopped')
    expect(api.of('setMessageReaction')[0]).toMatchObject({
      chat_id: -100,
      message_id: 55,
      reaction: [{ type: 'emoji', emoji: '👀' }],
    })
    expect(api.of('answerCallbackQuery')[0]).toMatchObject({
      callback_query_id: 'press-1',
      text: 'Stopped',
    })
  })

  it("fails loudly with Telegram's reason when a send is refused", async () => {
    api.refuse('sendMessage', 403, 'Forbidden: bot was kicked from the group chat')
    const sending = transport.send({ chatId: -100 }, 'hello')
    await expect(sending).rejects.toBeInstanceOf(TelegramSendError)
    await expect(transport.send({ chatId: -100 }, 'again')).resolves.toBe(101)
  })
})
