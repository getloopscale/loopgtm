import { describe, expect, it } from 'vitest'

import type { Bot } from '../bots/store'
import { handleGroupMessage, SEEN_REACTION, type GroupTurnDeps } from './group-turn'
import type { TelegramPlace } from './transport'
import type { TelegramMessage } from './updates'

function teammate(handle: string, role: string): Bot {
  return {
    id: `id-${handle}`,
    projectId: 'p1',
    handle,
    name: handle.charAt(0).toUpperCase() + handle.slice(1),
    stage: 'measurement',
    role,
    voice: '',
    instructions: '',
    tools: [],
    tasks: [],
    preset: true,
    enabled: true,
    look: null,
    browserProfile: null,
    postsWithXConnection: false,
    lastReadAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
  }
}

const team = [
  teammate('gauge', 'Measures what each channel brought'),
  teammate('quill', 'Writes the posts, replies and articles'),
]

function message(text: string, change: Partial<TelegramMessage> = {}): TelegramMessage {
  return {
    updateId: 1,
    chatId: -100,
    chatType: 'supergroup',
    chatTitle: 'Growth',
    messageId: 60,
    fromId: 5,
    fromName: 'Ana',
    text,
    ...change,
  }
}

type Sent = { place: TelegramPlace; text: string; replyTo?: number }

function world(change: Partial<GroupTurnDeps> = {}) {
  const sent: Sent[] = []
  const reactions: [number, number, string][] = []
  const asked: Parameters<GroupTurnDeps['ask']>[0][] = []
  const noted: [string, string][] = []
  const chosen: string[] = []
  const warnings: string[] = []
  const deps: GroupTurnDeps = {
    me: async () => ({ id: 900, username: 'loopgtm_bot' }),
    linked: async (chatId) => (chatId === -100 ? { projectId: 'p1', linkedBy: 42 } : null),
    link: async () => ({ kind: 'linked', projectId: 'p1', projectName: 'LoopScale' }),
    team: async () => team,
    botOfMessage: async (_p, _key, id) => (id === '55' ? 'quill' : null),
    choose: async (_p, text) => {
      chosen.push(text)
      return 'gauge'
    },
    ask: async (input) => {
      asked.push(input)
      return {
        reply: `**${input.handle}** answer`,
        replyId: 'r1',
        bot: team.find((b) => b.handle === input.handle)!,
      }
    },
    noteSent: async (replyId, id) => void noted.push([replyId, id]),
    send: async (place, text, opts) => {
      sent.push({ place, text, ...(opts?.replyTo !== undefined ? { replyTo: opts.replyTo } : {}) })
      return 700 + sent.length
    },
    react: async (chatId, id, emoji) => void reactions.push([chatId, id, emoji]),
    warn: (m) => void warnings.push(m),
    ...change,
  }
  return { deps, sent, reactions, asked, noted, chosen, warnings }
}

describe('a message in a Telegram group', () => {
  it('runs nothing and sends nothing when it is not for the bot', async () => {
    const w = world()
    expect(await handleGroupMessage(message('lunch at noon?'), w.deps)).toBe('ignored')
    expect(w.sent).toEqual([])
    expect(w.asked).toEqual([])
  })

  it('links the group with a code and says who is on the team', async () => {
    let linkedWith: Parameters<GroupTurnDeps['link']>[0] | undefined
    const w = world({
      link: async (input) => {
        linkedWith = input
        return { kind: 'linked', projectId: 'p1', projectName: 'LoopScale' }
      },
    })
    expect(await handleGroupMessage(message('/start abc123'), w.deps)).toBe('linked')
    expect(linkedWith).toEqual({ code: 'abc123', chatId: -100, title: 'Growth', linkedBy: 5 })
    expect(w.sent[0]!.text).toContain('Linked to LoopScale.')
    expect(w.sent[0]!.text).toContain('@gauge (measures what each channel brought)')
  })

  it('says a used or expired code links nothing', async () => {
    const w = world({ link: async () => ({ kind: 'expired' }) })
    expect(await handleGroupMessage(message('/start old'), w.deps)).toBe('expired')
    expect(w.sent[0]!.text).toContain('expired or was used')
  })

  it('tells a group nobody linked how to link it, and runs no model', async () => {
    const w = world()
    const outcome = await handleGroupMessage(message('@loopgtm_bot hi', { chatId: -999 }), w.deps)
    expect(outcome).toBe('not_linked')
    expect(w.sent[0]!.text).toContain('not linked to a LoopGTM project')
    expect(w.asked).toEqual([])
  })

  it('answers the teammate named, in its name, as a reply in the same topic', async () => {
    const w = world()
    const outcome = await handleGroupMessage(
      message('@loopgtm_bot @quill a post on the launch', { topicId: 7 }),
      w.deps,
    )
    expect(outcome).toBe('answered')
    expect(w.reactions).toEqual([[-100, 60, SEEN_REACTION]])
    expect(w.asked).toEqual([
      {
        projectId: 'p1',
        handle: 'quill',
        text: 'a post on the launch',
        chat: { key: 'telegram:-100:7', author: 'Ana' },
      },
    ])
    expect(w.sent).toEqual([
      {
        place: { chatId: -100, topicId: 7 },
        text: '💚 Quill · @quill\n\nquill answer',
        replyTo: 60,
      },
    ])
    expect(w.noted).toEqual([['r1', '701']])
    expect(w.chosen).toEqual([])
  })

  it('keeps going with the teammate whose answer the message replies to', async () => {
    const w = world()
    await handleGroupMessage(
      message('make it shorter', { replyToFromId: 900, replyToMessageId: 55 }),
      w.deps,
    )
    expect(w.asked[0]!.handle).toBe('quill')
    expect(w.chosen).toEqual([])
  })

  it('lets the router pick when nobody is named', async () => {
    const w = world()
    await handleGroupMessage(message('@loopgtm_bot how many visits last week?'), w.deps)
    expect(w.chosen).toEqual(['how many visits last week?'])
    expect(w.asked[0]!.handle).toBe('gauge')
  })

  it('takes a name that is not a teammate for a person, and routes the whole request', async () => {
    const w = world()
    await handleGroupMessage(message('@loopgtm_bot @ana asked for the numbers'), w.deps)
    expect(w.chosen).toEqual(['@ana asked for the numbers'])
    expect(w.asked[0]!.text).toBe('@ana asked for the numbers')
  })

  it('still answers when the group does not allow reactions, and says why it could not react', async () => {
    const w = world({
      react: async () => {
        throw new Error('REACTION_INVALID')
      },
    })
    expect(await handleGroupMessage(message('@loopgtm_bot hi there'), w.deps)).toBe('answered')
    expect(w.warnings[0]).toContain('REACTION_INVALID')
  })

  it('says in the group when the teammate fails, and lets the failure through', async () => {
    const w = world({
      ask: async () => {
        throw new Error('model unavailable')
      },
    })
    await expect(
      handleGroupMessage(message('@loopgtm_bot @gauge numbers'), w.deps),
    ).rejects.toThrow('model unavailable')
    expect(w.sent.at(-1)!.text).toBe('@gauge could not answer: model unavailable')
  })

  it('shows how to use the bot on a bare mention', async () => {
    const w = world()
    expect(await handleGroupMessage(message('@loopgtm_bot'), w.deps)).toBe('help')
    expect(w.sent[0]!.text).toContain('Mention me and ask')
  })
})
