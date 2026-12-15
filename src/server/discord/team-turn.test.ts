import { describe, expect, it, vi } from 'vitest'

import type { Bot } from '../bots/store'
import type { DiscordMessage } from './message'
import {
  type DiscordPost,
  type DiscordTurnDeps,
  discordChatKey,
  handleDiscordMessage,
  threadName,
} from './team-turn'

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

const message = (change: Partial<DiscordMessage> = {}): DiscordMessage => ({
  messageId: 'M1',
  guildId: 'G1',
  channelId: 'C1',
  channelType: 'group',
  parentChannelId: null,
  userId: 'U1',
  authorName: 'Ana',
  botUserId: 'BOT',
  addressed: true,
  text: '<@BOT> how did the launch post do?',
  ...change,
})

function fakeDeps(change: Partial<DiscordTurnDeps> = {}) {
  const posts: DiscordPost[] = []
  const threads: [string, string, string][] = []
  const reactions: string[] = []
  const asked: { handle: string; text: string; chat: { key: string; author: string } }[] = []
  const noted: [string, string][] = []
  const deps: DiscordTurnDeps = {
    guild: async (guildId) => ({ guildId, projectId: 'p1', name: 'Acme', answerChannelId: null }),
    directProject: async () => 'p1',
    team: async () => [QUILL, GAUGE],
    lastBotInChat: async () => null,
    choose: async () => 'gauge',
    ask: async ({ handle, text, chat }) => {
      asked.push({ handle, text, chat })
      return { reply: '**Up** 12%', replyId: 'r1', bot: handle === 'quill' ? QUILL : GAUGE }
    },
    noteSent: async (replyId, messageId) => void noted.push([replyId, messageId]),
    avatarUrl: (b) => `https://gtm.example/api/avatars/${b.handle}.png`,
    post: async (post) => {
      posts.push(post)
      return `S${posts.length}`
    },
    startThread: async (channelId, messageId, name) => {
      threads.push([channelId, messageId, name])
      return messageId
    },
    react: async (channelId, messageId, emoji) =>
      void reactions.push(`${channelId}/${messageId} ${emoji}`),
    warn: vi.fn(),
    ...change,
  }
  return { deps, posts, threads, reactions, asked, noted }
}

describe('a mention of the app in a channel', () => {
  it('opens a thread on the message and answers there as the teammate the router picked', async () => {
    const f = fakeDeps()

    const outcome = await handleDiscordMessage(message(), f.deps)

    expect(outcome).toBe('answered')
    expect(f.reactions).toEqual(['C1/M1 👀'])
    expect(f.threads).toEqual([['C1', 'M1', 'how did the launch post do?']])
    expect(f.asked).toEqual([
      {
        handle: 'gauge',
        text: 'how did the launch post do?',
        chat: { key: 'discord:G1:M1', author: 'Ana' },
      },
    ])
    expect(f.posts).toEqual([
      {
        channelId: 'M1',
        text: '**Up** 12%',
        persona: { username: 'Gauge', avatarUrl: 'https://gtm.example/api/avatars/gauge.png' },
      },
    ])
    expect(f.noted).toEqual([['r1', 'S1']])
  })

  it('goes to the teammate named first', async () => {
    const f = fakeDeps()

    await handleDiscordMessage(message({ text: '<@BOT> @quill draft the launch post' }), f.deps)

    expect(f.asked.map((a) => [a.handle, a.text])).toEqual([['quill', 'draft the launch post']])
    expect(f.posts[0]?.persona?.username).toBe('Quill')
  })

  it('reads the nickname form of the mention as well', async () => {
    const f = fakeDeps()

    await handleDiscordMessage(message({ text: '<@!BOT> hi there' }), f.deps)

    expect(f.asked[0]?.text).toBe('hi there')
  })

  it('gets the help text, as the app, when nothing is asked', async () => {
    const f = fakeDeps()

    expect(await handleDiscordMessage(message({ text: '<@BOT>' }), f.deps)).toBe('help')
    expect(f.posts).toHaveLength(1)
    expect(f.posts[0]?.persona).toBeUndefined()
    expect(f.posts[0]?.text).toContain('@quill')
    expect(f.threads).toEqual([['C1', 'M1', 'LoopGTM']])
  })

  it('answers in the channel, and says why in the log, when the thread cannot be opened', async () => {
    const f = fakeDeps({
      startThread: async () => {
        throw new Error('Missing Permissions')
      },
    })

    expect(await handleDiscordMessage(message(), f.deps)).toBe('answered')
    expect(f.posts[0]?.channelId).toBe('C1')
    expect(f.deps.warn).toHaveBeenCalledWith(expect.stringContaining('Missing Permissions'))
  })
})

it('runs no model for a channel message that does not mention the app', async () => {
  const guild = vi.fn(async () => null)
  const f = fakeDeps({ guild })

  expect(await handleDiscordMessage(message({ addressed: false, text: 'lunch?' }), f.deps)).toBe(
    'ignored',
  )
  expect(guild).not.toHaveBeenCalled()
  expect(f.posts).toEqual([])
})

describe('a message in a thread', () => {
  const inThread = message({
    messageId: 'M2',
    channelId: 'M1',
    channelType: 'thread',
    addressed: false,
    text: 'make it shorter',
  })

  it('goes on with the teammate that last answered there, without a mention', async () => {
    const f = fakeDeps({ lastBotInChat: async () => 'quill' })

    expect(await handleDiscordMessage(inThread, f.deps)).toBe('answered')
    expect(f.asked.map((a) => [a.handle, a.chat.key])).toEqual([['quill', 'discord:G1:M1']])
    expect(f.threads).toEqual([])
    expect(f.posts[0]?.channelId).toBe('M1')
  })

  it('runs no model in a thread no teammate answered in', async () => {
    const f = fakeDeps()

    expect(await handleDiscordMessage(inThread, f.deps)).toBe('ignored')
    expect(f.reactions).toEqual([])
    expect(f.posts).toEqual([])
  })
})

describe('a direct message to the app', () => {
  const direct = message({
    guildId: null,
    channelId: 'D1',
    channelType: 'dm',
    addressed: false,
    text: 'and on LinkedIn?',
  })

  it('is answered in the conversation with the teammate named in bold, since a DM has no webhooks', async () => {
    const f = fakeDeps()

    expect(await handleDiscordMessage(direct, f.deps)).toBe('answered')
    expect(f.asked[0]?.chat.key).toBe('discord:dm:D1')
    expect(f.threads).toEqual([])
    expect(f.posts).toEqual([{ channelId: 'D1', text: '**Gauge**\n**Up** 12%' }])
  })

  it('answers nothing when no single project is linked to Discord, and says so in the log', async () => {
    const f = fakeDeps({ directProject: async () => null })

    expect(await handleDiscordMessage(direct, f.deps)).toBe('not_linked')
    expect(f.posts).toEqual([])
    expect(f.deps.warn).toHaveBeenCalledWith(expect.stringContaining('discord:dm:D1'))
  })
})

describe('a server that answers in one channel only', () => {
  const locked = (change: Partial<DiscordTurnDeps> = {}) =>
    fakeDeps({
      guild: async (guildId) => ({
        guildId,
        projectId: 'p1',
        name: 'Acme',
        answerChannelId: 'CGTM',
      }),
      ...change,
    })

  it('answers a mention in that channel', async () => {
    const f = locked()

    expect(await handleDiscordMessage(message({ channelId: 'CGTM' }), f.deps)).toBe('answered')
    expect(f.threads).toEqual([['CGTM', 'M1', 'how did the launch post do?']])
  })

  it('goes on in a thread opened in that channel', async () => {
    const f = locked({ lastBotInChat: async () => 'quill' })
    const inThread = message({
      messageId: 'M2',
      channelId: 'M1',
      channelType: 'thread',
      parentChannelId: 'CGTM',
      addressed: false,
      text: 'make it shorter',
    })

    expect(await handleDiscordMessage(inThread, f.deps)).toBe('answered')
  })

  it('runs no model for a mention in another channel, and says why in the log', async () => {
    const f = locked()

    expect(await handleDiscordMessage(message({ channelId: 'CPUBLIC' }), f.deps)).toBe('ignored')
    expect(f.asked).toEqual([])
    expect(f.threads).toEqual([])
    expect(f.reactions).toEqual([])
    expect(f.deps.warn).toHaveBeenCalledWith(expect.stringContaining('only in CGTM'))
  })

  it('runs no model in a thread of another channel', async () => {
    const f = locked({ lastBotInChat: async () => 'quill' })
    const inThread = message({
      channelId: 'T9',
      channelType: 'thread',
      parentChannelId: 'CPUBLIC',
      text: '<@BOT> and now?',
    })

    expect(await handleDiscordMessage(inThread, f.deps)).toBe('ignored')
    expect(f.asked).toEqual([])
  })
})

it('answers nothing for a server no project is linked to, and says so in the log', async () => {
  const f = fakeDeps({ guild: async () => null })

  expect(await handleDiscordMessage(message(), f.deps)).toBe('not_linked')
  expect(f.posts).toEqual([])
  expect(f.deps.warn).toHaveBeenCalledWith(expect.stringContaining('discord:G1'))
})

it('says in the thread that the teammate could not answer, and fails the turn', async () => {
  const f = fakeDeps({
    ask: async () => {
      throw new Error('the model timed out')
    },
  })

  await expect(handleDiscordMessage(message(), f.deps)).rejects.toThrow('the model timed out')
  expect(f.posts).toEqual([
    { channelId: 'M1', text: '@gauge could not answer: the model timed out' },
  ])
})

describe('the key a conversation is kept under', () => {
  it('is the thread a mention opens, the thread itself, or the direct message', () => {
    expect(discordChatKey(message())).toBe('discord:G1:M1')
    expect(
      discordChatKey(message({ messageId: 'M2', channelId: 'M1', channelType: 'thread' })),
    ).toBe('discord:G1:M1')
    expect(discordChatKey(message({ guildId: null, channelId: 'D1', channelType: 'dm' }))).toBe(
      'discord:dm:D1',
    )
  })
})

describe('the name of the thread a mention opens', () => {
  it('is the question cut to the 100 characters Discord allows', () => {
    expect(threadName(`  ${'a'.repeat(120)} `)).toBe('a'.repeat(100))
  })
})
