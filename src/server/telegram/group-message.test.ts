import { describe, expect, it } from 'vitest'

import { chatKeyOf, readGroupMessage } from './group-message'

const me = { id: 900, username: 'loopgtm_bot' }
const read = (text: string, extra: { replyToFromId?: number; replyToMessageId?: number } = {}) =>
  readGroupMessage({ text, ...extra }, me)

describe('a group message the bot reads', () => {
  it('is left alone when people talk to each other', () => {
    expect(read('did anyone see the numbers?')).toEqual({ kind: 'ignore' })
    expect(read('ask @loopgtm_botter about it')).toEqual({ kind: 'ignore' })
    expect(read('mail me at ana@loopgtm_bot')).toEqual({ kind: 'ignore' })
  })

  it('is a request when it mentions the bot, in any case and anywhere', () => {
    expect(read('@LoopGTM_bot how did the launch post do?')).toEqual({
      kind: 'ask',
      text: 'how did the launch post do?',
      handle: null,
      whole: 'how did the launch post do?',
      replyTo: null,
    })
    expect(read('how did it do, @loopgtm_bot?')).toMatchObject({
      kind: 'ask',
      text: 'how did it do, ?',
    })
  })

  it('goes to the teammate named right after the mention', () => {
    expect(read('@loopgtm_bot @Gauge numbers for last week')).toEqual({
      kind: 'ask',
      text: 'numbers for last week',
      handle: 'gauge',
      whole: '@Gauge numbers for last week',
      replyTo: null,
    })
  })

  it("is a request when it replies to one of the bot's messages, and says which one", () => {
    expect(read('make it shorter', { replyToFromId: 900, replyToMessageId: 55 })).toEqual({
      kind: 'ask',
      text: 'make it shorter',
      handle: null,
      whole: 'make it shorter',
      replyTo: 55,
    })
  })

  it("is left alone when it replies to someone else's message", () => {
    expect(read('agreed', { replyToFromId: 7, replyToMessageId: 55 })).toEqual({ kind: 'ignore' })
  })

  it('links the group with /start and a code, also addressed to the bot', () => {
    expect(read('/start abc_DEF-123')).toEqual({ kind: 'link', code: 'abc_DEF-123' })
    expect(read('/start@loopgtm_bot abc')).toEqual({ kind: 'link', code: 'abc' })
  })

  it("leaves another bot's /start and other commands alone", () => {
    expect(read('/start@other_bot abc')).toEqual({ kind: 'ignore' })
    expect(read('/poll lunch?')).toEqual({ kind: 'ignore' })
  })

  it('asks for help on a bare /start or a mention with nothing to do', () => {
    expect(read('/start')).toEqual({ kind: 'help' })
    expect(read('@loopgtm_bot')).toEqual({ kind: 'help' })
  })
})

describe("a group's thread key", () => {
  it('is the chat, and the forum topic when there is one', () => {
    expect(chatKeyOf(-100)).toBe('telegram:-100')
    expect(chatKeyOf(-100, 7)).toBe('telegram:-100:7')
  })
})
