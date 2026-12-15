import { describe, expect, it, vi } from 'vitest'

import type { Bot } from '../bots/store'
import { handleSlackMessage, slackChatKey, type SlackPost, type SlackTurnDeps } from './team-turn'
import type { SlackMessage } from './webhook'

function bot(handle: string, name: string): Bot {
  return {
    id: `id-${handle}`,
    projectId: 'p1',
    handle,
    name,
    stage: 'content',
    role: 'Writes the posts',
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

const QUILL = bot('quill', 'Quill')
const GAUGE = bot('gauge', 'Gauge')

const message = (change: Partial<SlackMessage> = {}): SlackMessage => ({
  eventId: 'Ev1',
  teamId: 'T1',
  botUserId: 'UBOT',
  channelId: 'C1',
  channelType: 'group',
  userId: 'U1',
  ts: '1712345678.000100',
  threadTs: null,
  text: '<@UBOT> how did the launch post do?',
  ...change,
})

function fakeDeps(change: Partial<SlackTurnDeps> = {}) {
  const posts: SlackPost[] = []
  const reactions: string[] = []
  const asked: { handle: string; text: string; chat: { key: string; author: string } }[] = []
  const noted: [string, string][] = []
  const deps: SlackTurnDeps = {
    workspace: async (teamId) => ({
      teamId,
      projectId: 'p1',
      name: 'Acme',
      botUserId: 'UBOT',
      answerChannelId: null,
    }),
    team: async () => [QUILL, GAUGE],
    lastBotInChat: async () => null,
    choose: async () => 'gauge',
    ask: async ({ handle, text, chat }) => {
      asked.push({ handle, text, chat })
      return { reply: `**Up** 12%`, replyId: 'r1', bot: handle === 'quill' ? QUILL : GAUGE }
    },
    noteSent: async (replyId, messageId) => void noted.push([replyId, messageId]),
    authorName: async () => 'Ana',
    avatarUrl: (b) => `https://gtm.example/api/avatars/${b.handle}.png`,
    post: async (_team, post) => {
      posts.push(post)
      return `1712345678.00090${posts.length}`
    },
    react: async (_team, _channel, ts, emoji) => void reactions.push(`${ts} ${emoji}`),
    warn: vi.fn(),
    ...change,
  }
  return { deps, posts, reactions, asked, noted }
}

describe('a mention of the app in a channel', () => {
  it('is answered in a thread on that message, under the teammate the router picked', async () => {
    const f = fakeDeps()

    const outcome = await handleSlackMessage(message(), f.deps)

    expect(outcome).toBe('answered')
    expect(f.reactions).toEqual(['1712345678.000100 👀'])
    expect(f.asked).toEqual([
      {
        handle: 'gauge',
        text: 'how did the launch post do?',
        chat: { key: 'slack:T1:C1:1712345678.000100', author: 'Ana' },
      },
    ])
    expect(f.posts).toEqual([
      {
        channelId: 'C1',
        threadTs: '1712345678.000100',
        text: '*Up* 12%',
        persona: { username: 'Gauge', iconUrl: 'https://gtm.example/api/avatars/gauge.png' },
      },
    ])
    expect(f.noted).toEqual([['r1', '1712345678.000901']])
  })

  it('goes to the teammate named first', async () => {
    const f = fakeDeps()

    await handleSlackMessage(message({ text: '<@UBOT> @quill draft the launch post' }), f.deps)

    expect(f.asked.map((a) => [a.handle, a.text])).toEqual([['quill', 'draft the launch post']])
    expect(f.posts[0]?.persona?.username).toBe('Quill')
  })

  it('gets the help text, as the app, when nothing is asked', async () => {
    const f = fakeDeps()

    expect(await handleSlackMessage(message({ text: '<@UBOT>' }), f.deps)).toBe('help')
    expect(f.posts).toHaveLength(1)
    expect(f.posts[0]?.persona).toBeUndefined()
    expect(f.posts[0]?.text).toContain('@quill')
    expect(f.asked).toEqual([])
  })
})

describe('a reply in a thread', () => {
  const inThread = message({
    ts: '1712345678.000300',
    threadTs: '1712345678.000100',
    text: 'make it shorter',
  })

  it('goes on with the teammate that last answered there, without a mention', async () => {
    const f = fakeDeps({ lastBotInChat: async () => 'quill' })

    expect(await handleSlackMessage(inThread, f.deps)).toBe('answered')
    expect(f.asked.map((a) => [a.handle, a.chat.key])).toEqual([
      ['quill', 'slack:T1:C1:1712345678.000100'],
    ])
    expect(f.posts[0]?.threadTs).toBe('1712345678.000100')
  })

  it('runs no model in a thread no teammate answered in', async () => {
    const f = fakeDeps()

    expect(await handleSlackMessage(inThread, f.deps)).toBe('ignored')
    expect(f.reactions).toEqual([])
    expect(f.posts).toEqual([])
  })
})

describe('a direct message to the app', () => {
  it('is answered in the conversation, with no thread, and goes on there', async () => {
    const lastBotInChat = vi.fn(async () => 'quill')
    const f = fakeDeps({ lastBotInChat })
    const direct = message({ channelId: 'D1', channelType: 'dm', text: 'and on LinkedIn?' })

    expect(await handleSlackMessage(direct, f.deps)).toBe('answered')
    expect(lastBotInChat).toHaveBeenCalledWith('p1', 'slack:T1:D1')
    expect(f.posts[0]).toMatchObject({ channelId: 'D1', threadTs: null })
  })
})

it('answers nothing for a workspace no project is linked to, and says so in the log', async () => {
  const f = fakeDeps({ workspace: async () => null })

  expect(await handleSlackMessage(message(), f.deps)).toBe('not_linked')
  expect(f.posts).toEqual([])
  expect(f.deps.warn).toHaveBeenCalledWith(expect.stringContaining('slack:T1'))
})

it('says in the thread that the teammate could not answer, and fails the turn', async () => {
  const f = fakeDeps({
    ask: async () => {
      throw new Error('the model timed out')
    },
  })

  await expect(handleSlackMessage(message(), f.deps)).rejects.toThrow('the model timed out')
  expect(f.posts.map((p) => p.text)).toEqual(['@gauge could not answer: the model timed out'])
})

describe('a workspace that answers in one channel only', () => {
  const locked = (change: Partial<SlackTurnDeps> = {}) =>
    fakeDeps({
      workspace: async (teamId) => ({
        teamId,
        projectId: 'p1',
        name: 'Acme',
        botUserId: 'UBOT',
        answerChannelId: 'CGTM',
      }),
      ...change,
    })

  it('answers a mention in that channel', async () => {
    const f = locked()

    expect(await handleSlackMessage(message({ channelId: 'CGTM' }), f.deps)).toBe('answered')
    expect(f.posts[0]?.channelId).toBe('CGTM')
  })

  it('goes on in a thread of that channel', async () => {
    const f = locked({ lastBotInChat: async () => 'quill' })
    const reply = message({ channelId: 'CGTM', threadTs: '1712345678.000100', text: 'shorter' })

    expect(await handleSlackMessage(reply, f.deps)).toBe('answered')
  })

  it('runs no model for a mention in another channel, and says why in the log', async () => {
    const f = locked()

    expect(await handleSlackMessage(message({ channelId: 'CPUBLIC' }), f.deps)).toBe('ignored')
    expect(f.asked).toEqual([])
    expect(f.posts).toEqual([])
    expect(f.reactions).toEqual([])
    expect(f.deps.warn).toHaveBeenCalledWith(expect.stringContaining('only in CGTM'))
  })

  it('runs no model for a direct message', async () => {
    const f = locked()
    const direct = message({ channelId: 'D1', channelType: 'dm', text: 'what is the plan?' })

    expect(await handleSlackMessage(direct, f.deps)).toBe('ignored')
    expect(f.asked).toEqual([])
    expect(f.posts).toEqual([])
  })
})

describe("a reply in a meeting's thread", () => {
  const inThread = message({ threadTs: '1.1', text: '@atlas which pages?' })

  it('goes to the meeting while it runs, and no teammate answers it', async () => {
    const handed: SlackMessage[] = []
    const f = fakeDeps({
      lastBotInChat: async () => 'gauge',
      meetingReply: async (m) => {
        handed.push(m)
        return 'meeting'
      },
    })

    expect(await handleSlackMessage(inThread, f.deps)).toBe('meeting')
    expect(handed).toEqual([inThread])
    expect(f.asked).toEqual([])
    expect(f.posts).toEqual([])
  })

  it('reaches the meeting even when the workspace answers in another channel only', async () => {
    const f = fakeDeps({
      workspace: async (teamId) => ({
        teamId,
        projectId: 'p1',
        name: 'Acme',
        botUserId: 'UBOT',
        answerChannelId: 'CGTM',
      }),
      meetingReply: async () => 'meeting',
    })

    expect(await handleSlackMessage(inThread, f.deps)).toBe('meeting')
  })

  it('is answered by the team as before once the meeting is over', async () => {
    const f = fakeDeps({
      lastBotInChat: async () => 'gauge',
      meetingReply: async () => 'not_meeting',
    })

    expect(await handleSlackMessage(inThread, f.deps)).toBe('answered')
    expect(f.asked.map((a) => a.handle)).toEqual(['gauge'])
  })
})

describe('the key a conversation is kept under', () => {
  it('is the thread in a channel, and the conversation in a direct message', () => {
    expect(slackChatKey(message())).toBe('slack:T1:C1:1712345678.000100')
    expect(slackChatKey(message({ threadTs: '1.1' }))).toBe('slack:T1:C1:1.1')
    expect(slackChatKey(message({ channelId: 'D1', channelType: 'dm' }))).toBe('slack:T1:D1')
  })
})
