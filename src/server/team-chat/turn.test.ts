import { describe, expect, it } from 'vitest'

import type { Bot } from '../bots/store'
import { readRequest } from './request'
import { answerInChat, SEEN_REACTION, type TeamTurn, type TeamTurnDeps } from './turn'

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
    lastReadAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
  }
}

const team = [
  teammate('gauge', 'Measures what each channel brought'),
  teammate('quill', 'Writes the posts, replies and articles'),
]

function turn(asked: string, replyTo: string | null = null): TeamTurn {
  return {
    projectId: 'p1',
    chatKey: 'slack:T1:C1',
    author: 'Ana',
    mention: '@LoopGTM',
    request: readRequest(asked, replyTo),
  }
}

function world(change: Partial<TeamTurnDeps> = {}) {
  const said: { text: string; as: string | null }[] = []
  const noted: [string, string][] = []
  const reactions: string[] = []
  const warnings: string[] = []
  const deps: TeamTurnDeps = {
    team: async () => team,
    botOfMessage: async (_p, key, id) =>
      key === 'slack:T1:C1' && id === '1712345678.000100' ? 'quill' : null,
    choose: async () => 'gauge',
    ask: async (input) => ({
      reply: `${input.handle} answer`,
      replyId: 'r1',
      bot: team.find((b) => b.handle === input.handle)!,
    }),
    noteSent: async (replyId, id) => void noted.push([replyId, id]),
    say: async (text, bot) => {
      said.push({ text, as: bot?.handle ?? null })
      return `1712345678.00020${said.length}`
    },
    react: async (emoji) => void reactions.push(emoji),
    warn: (m) => void warnings.push(m),
    ...change,
  }
  return { deps, said, noted, reactions, warnings }
}

describe('answering in a chat, whatever the app', () => {
  it('says how to mention the bot and who is on the team, as the app itself', async () => {
    const w = world()
    expect(await answerInChat(turn(''), w.deps)).toBe('help')
    expect(w.said).toHaveLength(1)
    expect(w.said[0]!.as).toBeNull()
    expect(w.said[0]!.text).toContain('Mention me and ask: @LoopGTM how did')
    expect(w.said[0]!.text).toContain('@quill (writes the posts, replies and articles)')
  })

  it("answers in the teammate's name and ties the app's message id to the stored answer", async () => {
    const w = world()
    expect(await answerInChat(turn('@quill a post'), w.deps)).toBe('answered')
    expect(w.reactions).toEqual([SEEN_REACTION])
    expect(w.said).toEqual([{ text: 'quill answer', as: 'quill' }])
    expect(w.noted).toEqual([['r1', '1712345678.000201']])
  })

  it('keeps going with the teammate whose answer is replied to, by the id the app gave it', async () => {
    const w = world()
    await answerInChat(turn('make it shorter', '1712345678.000100'), w.deps)
    expect(w.said[0]!.as).toBe('quill')
  })

  it('answers even when the chat refuses the reaction, and writes down where and why', async () => {
    const w = world({
      react: async () => {
        throw new Error('missing_scope')
      },
    })
    expect(await answerInChat(turn('how many visits?'), w.deps)).toBe('answered')
    expect(w.warnings).toEqual([
      'slack:T1:C1: could not react to the message from Ana: missing_scope',
    ])
  })

  it('says in the chat which teammate failed, as the app, and lets the failure through', async () => {
    const w = world({
      ask: async () => {
        throw new Error('model unavailable')
      },
    })
    await expect(answerInChat(turn('@gauge numbers'), w.deps)).rejects.toThrow('model unavailable')
    expect(w.said.at(-1)).toEqual({ text: '@gauge could not answer: model unavailable', as: null })
    expect(w.noted).toEqual([])
  })
})
