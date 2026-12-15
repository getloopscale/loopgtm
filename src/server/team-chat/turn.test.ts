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

describe('an analyst answer in a chat', () => {
  async function analystReply() {
    const { evalWorld } = await import('../analysis/eval/fixture')
    const { metricQuery, runMetric } = await import('../analysis/catalog')
    const { Workbench } = await import('../analysis/citations')
    const { analystAnswer } = await import('../analysis/turn')
    const world = evalWorld(new Date('2026-12-09T10:00:00Z'))
    const bench = new Workbench()
    const query = metricQuery.parse({ metric: 'traffic', weeks: 4 })
    bench.addResult(query, await runMetric(world.sources, query))
    bench.addChart({ result: 'q1', kind: 'line', title: 'Visits', y: ['visits'] })
    return analystAnswer({
      question: 'Visits?',
      language: 'en',
      bench,
      run: async () => 'Visits: [[q1.last.visits]]\n\n[[c1]]',
    })
  }

  it('ends with the link to its numbers in the panel', async () => {
    const answer = await analystReply()
    const { deps, said } = world({
      ask: async () => ({ reply: answer.text, replyId: 'r1', bot: team[0]!, answer }),
      answerLink: (projectId, replyId) =>
        `https://gtm.example/answers/${replyId}?project=${projectId}`,
    })
    await answerInChat(turn('@gauge visits?'), deps)
    expect(said[0]!.text).toBe(
      'Visits: 905\n\nWhere each number comes from: https://gtm.example/answers/r1?project=p1',
    )
  })

  it('shows its charts after the text, in the teammate name', async () => {
    const answer = await analystReply()
    const shown: { as: string; refs: string[]; language: string }[] = []
    const { deps } = world({
      ask: async () => ({ reply: answer.text, replyId: 'r1', bot: team[0]!, answer }),
      show: async ({ bot, pieces, language }) =>
        void shown.push({ as: bot.handle, refs: pieces.map((p) => p.ref), language }),
    })
    await answerInChat(turn('@gauge visits?'), deps)
    expect(shown).toEqual([{ as: 'gauge', refs: ['c1'], language: 'en' }])
  })

  it('keeps the answer when a chart cannot be shown, and writes down why', async () => {
    const answer = await analystReply()
    const { deps, said, warnings } = world({
      ask: async () => ({ reply: answer.text, replyId: 'r1', bot: team[0]!, answer }),
      show: async () => {
        throw new Error('upload refused')
      },
    })
    expect(await answerInChat(turn('@gauge visits?'), deps)).toBe('answered')
    expect(said).toHaveLength(1)
    expect(warnings.join('\n')).toContain('upload refused')
  })

  it('adds nothing to an answer that cites no numbers', async () => {
    const { deps, said } = world({
      answerLink: () => 'https://gtm.example/answers/x',
      show: async () => {
        throw new Error('must not be called')
      },
    })
    await answerInChat(turn('@quill a post?'), deps)
    expect(said[0]!.text).toBe('quill answer')
  })
})

describe('a request that starts with a teammate name', () => {
  const noRouter = {
    choose: async (): Promise<string> => {
      throw new Error('the router must not be called')
    },
  }

  it('goes to the teammate named before a comma, without a router call', async () => {
    const asked: { handle: string; text: string }[] = []
    const w = world({
      ...noRouter,
      ask: async (input) => {
        asked.push({ handle: input.handle, text: input.text })
        return { reply: 'ok', replyId: 'r1', bot: team[0]! }
      },
    })
    await answerInChat(turn('Gauge, call Atlas and Quill about the traffic drop'), w.deps)
    expect(asked).toEqual([
      { handle: 'gauge', text: 'call Atlas and Quill about the traffic drop' },
    ])
  })

  it('goes to the teammate whose handle comes before a colon', async () => {
    const w = world(noRouter)
    await answerInChat(turn('quill: a post on the launch'), w.deps)
    expect(w.said[0]!.as).toBe('quill')
  })

  it('wins over the teammate whose answer it replies to', async () => {
    const w = world(noRouter)
    await answerInChat(turn('Gauge, what do you make of this?', '1712345678.000100'), w.deps)
    expect(w.said[0]!.as).toBe('gauge')
  })

  it('goes to the router when the name before the comma is no teammate', async () => {
    let routed = ''
    const w = world({ choose: async (_p, text) => ((routed = text), 'quill') })
    await answerInChat(turn('Ana, can you check the numbers?'), w.deps)
    expect(routed).toBe('Ana, can you check the numbers?')
  })
})
