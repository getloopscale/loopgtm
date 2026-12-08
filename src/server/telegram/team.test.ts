import { describe, expect, it } from 'vitest'

import { addressedBot, answerTelegram } from './bot'
import { chooseTelegramProject } from './team'

describe('a message addressed to one bot', () => {
  it('reads the handle and the request after it', () => {
    expect(addressedBot('@Quill write an X post on the launch')).toEqual({
      handle: 'quill',
      text: 'write an X post on the launch',
    })
    expect(addressedBot('@scout\nwhat is trending?')).toEqual({
      handle: 'scout',
      text: 'what is trending?',
    })
  })

  it('leaves a message for the CMO alone: no handle first, or a handle with nothing to do', () => {
    expect(addressedBot('ask @quill for a post')).toBeNull()
    expect(addressedBot('@quill')).toBeNull()
    expect(addressedBot('How is the site doing?')).toBeNull()
  })
})

describe('answering a message addressed to a bot', () => {
  const message = {
    updateId: 1,
    chatId: 42,
    chatType: 'private' as const,
    messageId: 1,
    fromId: 42,
    text: '@quill draft a post',
  }

  it('asks that bot, not the CMO, and says which bot answered', async () => {
    const sent: string[] = []
    const asked: [string, string][] = []
    const result = await answerTelegram(message, {
      ownerId: 42,
      ask: async () => {
        throw new Error('the CMO must not be asked')
      },
      askBot: async (handle, text) => (asked.push([handle, text]), 'Here is the draft.'),
      send: async (_chat, text) => void sent.push(text),
    })
    expect(result).toBe('answered')
    expect(asked).toEqual([['quill', 'draft a post']])
    expect(sent).toEqual(['@quill\nHere is the draft.'])
  })

  it('sends the charts of the answer after its text, and keeps the answer when one fails', async () => {
    const sent: string[] = []
    const warnings: string[] = []
    const png = new Uint8Array([1])
    const result = await answerTelegram(
      { ...message, text: '@gauge visits?' },
      {
        ownerId: 42,
        ask: async () => '',
        askBot: async () => ({
          text: 'Visits: 905',
          images: [
            { png, caption: 'Visits' },
            { png, caption: 'Signups' },
          ],
        }),
        send: async (_chat, text) => void sent.push(text),
        sendImage: async (_chat, _png, caption) => {
          if (caption === 'Signups') throw new Error('photo refused')
          sent.push(`[image] ${caption}`)
        },
        warn: (m) => void warnings.push(m),
      },
    )
    expect(result).toBe('answered')
    expect(sent).toEqual(['@gauge\nVisits: 905', '[image] Visits'])
    expect(warnings.join('\n')).toContain('photo refused')
  })

  it('tells the owner when the bot fails, naming the bot', async () => {
    const sent: string[] = []
    await expect(
      answerTelegram(message, {
        ownerId: 42,
        ask: async () => '',
        askBot: async () => {
          throw new Error('There is no @quill. The team: @scout')
        },
        send: async (_chat, text) => void sent.push(text),
      }),
    ).rejects.toThrow(/no @quill/)
    expect(sent).toEqual(['@quill could not answer: There is no @quill. The team: @scout'])
  })

  it('does not run any bot for someone who is not the owner', async () => {
    let asked = false
    const result = await answerTelegram(
      { ...message, fromId: 7, chatId: 7 },
      {
        ownerId: 42,
        ask: async () => '',
        askBot: async () => ((asked = true), ''),
        send: async () => {},
      },
    )
    expect(result).toBe('ignored')
    expect(asked).toBe(false)
  })
})

describe('the project the Telegram bots belong to', () => {
  const one = ['p1']
  it('is TELEGRAM_PROJECT_ID when it names a project', () => {
    expect(chooseTelegramProject(['p1', 'p2'], { TELEGRAM_PROJECT_ID: 'p2' })).toBe('p2')
  })

  it('is the only project when there is one and no variable', () => {
    expect(chooseTelegramProject(one, {})).toBe('p1')
  })

  it('fails naming the variable when there are several projects and none is chosen', () => {
    expect(() => chooseTelegramProject(['p1', 'p2'], {})).toThrow(/TELEGRAM_PROJECT_ID/)
  })

  it('fails when the variable names a project that does not exist, or there is no project', () => {
    expect(() => chooseTelegramProject(one, { TELEGRAM_PROJECT_ID: 'gone' })).toThrow(/gone/)
    expect(() => chooseTelegramProject([], {})).toThrow(/no project/)
  })
})
