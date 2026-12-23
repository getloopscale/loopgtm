import { describe, expect, it } from 'vitest'

import {
  botSystemPrompt,
  botTaskGuard,
  DEFAULT_TEAM_RULES,
  botTools,
  turnMessage,
  turnTools,
} from './agent'
import { BROWSER_TOOL_NAMES, type BrowserToolDeps } from './browser-tools'
import { PRESET_BOTS, TURN_BUILT_TOOLS } from './presets'
import type { Bot } from './store'

function bot(handle: string, change: Partial<Bot> = {}): Bot {
  const preset = PRESET_BOTS.find((p) => p.handle === handle)!
  return {
    id: '00000000-0000-0000-0000-000000000001',
    projectId: '00000000-0000-0000-0000-000000000002',
    handle: preset.handle,
    name: preset.name,
    stage: preset.stage,
    role: preset.role,
    voice: preset.voice,
    instructions: preset.instructions,
    tools: [...preset.tools],
    tasks: [...preset.tasks],
    preset: true,
    enabled: true,
    look: null,
    browserProfile: null,
    postsWithXConnection: false,
    lastReadAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...change,
  }
}

const project = { id: '00000000-0000-0000-0000-000000000002', name: 'LoopScale', language: 'en' }

describe('the prompt of a bot', () => {
  it('names every project the team serves, with the id to pass for each', () => {
    const served = [
      { id: project.id, name: 'LoopScale', siteUrl: 'https://www.getloopscale.com/' },
      {
        id: '00000000-0000-0000-0000-000000000003',
        name: 'LoopZero',
        siteUrl: 'https://www.getloopscale.com/loopzero/',
      },
    ]
    const prompt = botSystemPrompt(bot('quill'), { ...project, served })
    expect(prompt).toContain('## The projects this team serves')
    expect(prompt).toContain(
      'LoopZero (id 00000000-0000-0000-0000-000000000003, https://www.getloopscale.com/loopzero/)',
    )
    expect(prompt).toMatch(
      /cards, routines, hand-offs and meetings you create belong to the team project/i,
    )
    expect(botSystemPrompt(bot('quill'), { ...project, served }, [], 'group')).not.toContain(
      'Only this project is yours',
    )
  })

  it('keeps one project as its only one when the install has a single project', () => {
    const prompt = botSystemPrompt(bot('quill'), project, [], 'group')
    expect(prompt).not.toContain('## The projects this team serves')
    expect(prompt).toContain('Only this project is yours')
  })

  it('carries its name, role, voice and instructions', () => {
    const quill = bot('quill', { voice: 'Dry, no exclamation marks.' })
    const prompt = botSystemPrompt(quill, project)
    expect(prompt).toContain('You are Quill')
    expect(prompt).toContain(quill.role)
    expect(prompt).toContain('Dry, no exclamation marks.')
    expect(prompt).toContain(quill.instructions)
  })

  it('names the language of LinkedIn posts when it is not the one of the project', () => {
    const prompt = botSystemPrompt(bot('quill'), { ...project, linkedinLanguage: 'pt-BR' })
    expect(prompt).toContain('LinkedIn posts are written in Brazilian Portuguese')
    expect(botSystemPrompt(bot('quill'), project)).not.toContain('LinkedIn posts are written in')
  })

  it('teaches a bot that writes for readers to tell a story, whoever made it', () => {
    expect(botSystemPrompt(bot('quill'), project)).toContain('## The story')
    const own = bot('scout', { handle: 'talon', preset: false, tools: ['queue_x_post'] })
    expect(botSystemPrompt(own, project)).toContain('## The story')
  })

  it('keeps the story method out of a bot that writes nothing for readers', () => {
    expect(botSystemPrompt(bot('gauge'), project)).not.toContain('## The story')
  })

  it('names the project it works for, so no tool call needs to guess the id', () => {
    expect(botSystemPrompt(bot('scout'), project)).toContain(project.id)
  })

  it('keeps the rule that nothing is published from a chat', () => {
    expect(botSystemPrompt(bot('quill'), project)).toMatch(/Nothing is published/)
  })

  it('tells the bot to save what the owner asks on a schedule as a routine', () => {
    expect(botSystemPrompt(bot('scout'), project)).toContain('schedule_routine')
  })

  it('tells the bot to hand work that belongs to a teammate with hand_off', () => {
    expect(botSystemPrompt(bot('scout'), project, ['scout', 'quill'])).toContain('hand_off')
  })

  it('tells the bot which teammates it has', () => {
    expect(botSystemPrompt(bot('quill'), project, ['scout', 'atlas'])).toContain('@scout')
  })

  it('shows the bot how to offer answers the owner can click, in the app', () => {
    expect(botSystemPrompt(bot('scout'), project, [], 'app')).toContain('```choices')
  })

  it('keeps the answers to click out of Telegram and of routines, where they cannot be clicked', () => {
    expect(botSystemPrompt(bot('scout'), project, [], 'telegram')).not.toContain('```choices')
    expect(botSystemPrompt(bot('scout'), project, [], 'routine')).not.toContain('```choices')
  })

  it('tells the bot to keep its profile with update_my_profile as it learns its job', () => {
    expect(botSystemPrompt(bot('scout'), project, [], 'app')).toContain('update_my_profile')
  })

  it("carries the owner's standing instructions and the notes that match the question", () => {
    const prompt = botSystemPrompt(bot('gauge'), project, [], 'routine', {
      instructions: ['Report weekly visits as a line chart.'],
      notes: ['The main competitor is Render.'],
      reported: [],
    })
    expect(prompt).toContain('- Report weekly visits as a line chart.')
    expect(prompt).toContain('- The main competitor is Render.')
  })

  it('tells a routine to answer NOTHING_NEW when it has nothing new, and only a routine', () => {
    expect(botSystemPrompt(bot('scout'), project, [], 'routine')).toContain('NOTHING_NEW')
    expect(botSystemPrompt(bot('scout'), project, [], 'app')).not.toContain('NOTHING_NEW')
  })

  it('tells a routine to say NOT_DONE when it could not do its job', () => {
    expect(botSystemPrompt(bot('scout'), project, [], 'routine')).toContain('NOT_DONE:')
    expect(botSystemPrompt(bot('scout'), project, [], 'app')).not.toContain('NOT_DONE:')
  })

  it('says nothing about memory when the bot remembers nothing', () => {
    const empty = botSystemPrompt(bot('gauge'), project, [], 'app', {
      instructions: [],
      notes: [],
      reported: [],
    })
    expect(empty).toBe(botSystemPrompt(bot('gauge'), project, [], 'app'))
  })
})

describe('the news a routine reads', () => {
  it('leaves out what the routine already reported, and says so', () => {
    const news = turnTools(bot('scout'), 'routine', 0, [], {
      reported: ['https://a.example/'],
    }).find((t) => t.name === 'read_news')
    expect(news?.description).toMatch(/already reported are left out/)
  })

  it('is the plain list when the owner asks', () => {
    const news = turnTools(bot('scout'), 'app', 0).find((t) => t.name === 'read_news')
    expect(news?.description).not.toMatch(/already reported/)
  })
})

describe('the tool that sets a reminder', () => {
  const reminders = {
    place: { projectId: 'p', handle: 'scout', channel: 'app' as const, chatKey: null },
    enqueue: async () => ({ jobId: 'j' }),
  }

  it('is there where people talk to the bot: the app, Telegram and a group', () => {
    for (const channel of ['app', 'telegram', 'group'] as const) {
      expect(turnTools(bot('scout'), channel, 0, [], { reminders }).map((t) => t.name)).toContain(
        'remind_me',
      )
    }
  })

  it('is not there in a routine or a hand-off', () => {
    for (const channel of ['routine', 'handoff'] as const) {
      expect(
        turnTools(bot('scout'), channel, 0, [], { reminders }).map((t) => t.name),
      ).not.toContain('remind_me')
    }
  })
})

describe('the tool that keeps an instruction', () => {
  const remembers = { remember: true }

  it('is there when the owner talks and the bot has a memory', () => {
    expect(turnTools(bot('scout'), 'app', 0, [], remembers).map((t) => t.name)).toContain(
      'remember_instruction',
    )
    expect(turnTools(bot('scout'), 'telegram', 0, [], remembers).map((t) => t.name)).toContain(
      'remember_instruction',
    )
  })

  it('is not there in a routine, a hand-off, or without a memory', () => {
    expect(turnTools(bot('scout'), 'routine', 0, [], remembers).map((t) => t.name)).not.toContain(
      'remember_instruction',
    )
    expect(turnTools(bot('scout'), 'handoff', 0, [], remembers).map((t) => t.name)).not.toContain(
      'remember_instruction',
    )
    expect(turnTools(bot('scout'), 'app', 0).map((t) => t.name)).not.toContain(
      'remember_instruction',
    )
  })
})

describe('the team rules', () => {
  it('are the default ones, which ask for complete and proactive work, until the owner writes some', () => {
    for (const preset of PRESET_BOTS) {
      const prompt = botSystemPrompt(bot(preset.handle), project)
      expect(prompt).toContain('## How this team works')
      expect(prompt).toContain(DEFAULT_TEAM_RULES)
    }
  })

  it("are the owner's own when the project has them, in place of the default", () => {
    const prompt = botSystemPrompt(bot('quill'), {
      ...project,
      teamRules: 'Ask before each draft.',
    })
    expect(prompt).toContain('Ask before each draft.')
    expect(prompt).not.toContain(DEFAULT_TEAM_RULES)
  })

  it('are left out when the owner emptied them, while the rules every bot keeps stay', () => {
    const prompt = botSystemPrompt(bot('quill'), { ...project, teamRules: '' })
    expect(prompt).not.toContain('## How this team works')
    expect(prompt).toContain('Nothing is published from this chat')
  })
})

describe('the tool that queues an X post a bot wrote', () => {
  it('is in the turn of a bot that has it on its list, in every channel', () => {
    const writer = bot('quill', { tools: [...bot('quill').tools, 'queue_x_post'] })
    for (const channel of ['app', 'routine', 'handoff'] as const) {
      expect(turnTools(writer, channel, 0).map((t) => t.name)).toContain('queue_x_post')
    }
  })

  it('stays out of the turn of a bot without it', () => {
    expect(turnTools(bot('quill'), 'app', 0).map((t) => t.name)).not.toContain('queue_x_post')
  })
})

describe('the tool that queues a LinkedIn post a bot wrote', () => {
  it('is in the turn of a bot that has it on its list, in every channel', () => {
    const writer = bot('quill', { tools: [...bot('quill').tools, 'queue_linkedin_post'] })
    for (const channel of ['app', 'routine', 'handoff'] as const) {
      expect(turnTools(writer, channel, 0).map((t) => t.name)).toContain('queue_linkedin_post')
    }
  })

  it('stays out of the turn of a bot without it', () => {
    expect(turnTools(bot('quill'), 'app', 0).map((t) => t.name)).not.toContain(
      'queue_linkedin_post',
    )
  })
})

describe('the tool that lists the videos a bot may attach', () => {
  it('comes with queue_linkedin_post, so a bot can pick a ready video by its id', () => {
    const writer = bot('quill', { tools: [...bot('quill').tools, 'queue_linkedin_post'] })
    expect(turnTools(writer, 'app', 0).map((t) => t.name)).toContain('list_videos')
  })
})

describe("the tool that reads the team's last day", () => {
  it('is in the turn of a bot given team_day', () => {
    const reporter = bot('quill', { tools: [...bot('quill').tools, 'team_day'] })
    expect(turnTools(reporter, 'app', 0).map((t) => t.name)).toContain('team_day')
    expect(turnTools(bot('quill'), 'app', 0).map((t) => t.name)).not.toContain('team_day')
  })
})

describe('the tool that queues a reply on X', () => {
  it('comes with queue_x_post for a bot that signs in to X in its browser', () => {
    const x = bot('quill', {
      tools: [...bot('quill').tools, 'queue_x_post'],
      browserProfile: 'x-luis',
    })
    expect(turnTools(x, 'app', 0).map((t) => t.name)).toContain('queue_x_reply')
  })

  it('stays out of the turn of a bot with no X browser profile, which has no way to send it', () => {
    const x = bot('quill', { tools: [...bot('quill').tools, 'queue_x_post'] })
    expect(turnTools(x, 'app', 0).map((t) => t.name)).not.toContain('queue_x_reply')
  })
})

describe('the brand tools of a bot', () => {
  it('gives @pixel read_brand, propose_brand_change and propose_symbol bound to its own project', () => {
    const tools = turnTools(bot('pixel'), 'app', 0).filter((t) =>
      ['read_brand', 'propose_brand_change', 'propose_symbol'].includes(t.name),
    )
    expect(tools.map((t) => t.name).sort()).toEqual([
      'propose_brand_change',
      'propose_symbol',
      'read_brand',
    ])
    // Bound: the model cannot name another project.
    for (const t of tools) {
      expect(JSON.stringify(t.inputSchema)).not.toContain('projectId')
    }
  })

  it('leaves them out of a bot that does not have them', () => {
    const names = turnTools(bot('quill'), 'app', 0).map((t) => t.name)
    expect(names).not.toContain('read_brand')
    expect(names).not.toContain('propose_brand_change')
    expect(names).not.toContain('propose_symbol')
  })
})

describe('the prompt of an analyst', () => {
  it('tells @gauge and @atlas to cite every number and to draw with make_chart', () => {
    for (const handle of ['gauge', 'atlas']) {
      const prompt = botSystemPrompt(bot(handle), project)
      expect(prompt).toContain('Never type a number yourself')
      expect(prompt).toContain('make_chart')
    }
  })

  it('leaves the citation rules out of a bot that reads no data', () => {
    expect(botSystemPrompt(bot('quill'), project)).not.toContain('Never type a number yourself')
  })
})

describe('the prompt of a bot in a Telegram group', () => {
  it('tells it that several people talk there and to keep answers short', () => {
    const prompt = botSystemPrompt(bot('gauge'), project, [], 'group')
    expect(prompt).toContain('## Talking in a group')
    expect(prompt).toContain('Keep answers short')
  })

  it('leaves the group rules out of every other channel', () => {
    for (const channel of ['app', 'telegram', 'routine', 'handoff'] as const) {
      expect(botSystemPrompt(bot('gauge'), project, [], channel)).not.toContain(
        'Talking in a group',
      )
    }
  })

  it('leaves out the profile rules and the answers to click, which a group cannot use', () => {
    const prompt = botSystemPrompt(bot('gauge'), project, [], 'group')
    expect(prompt).not.toContain('## Keeping your profile')
    expect(prompt).not.toContain('```choices')
  })
})

describe('the tools of a bot', () => {
  it('are exactly the ones on its list', () => {
    const relay = bot('relay')
    expect(
      botTools(relay)
        .map((t) => t.name)
        .sort(),
    ).toEqual(relay.tools.filter((name) => !new Set<string>(TURN_BUILT_TOOLS).has(name)).sort())
  })

  it('read analytics and rankings through the metric catalog for an analyst like @gauge', () => {
    const names = botTools(bot('gauge')).map((t) => t.name)
    expect(names).not.toContain('analytics')
    expect(names).not.toContain('rankings')
    expect(names).toContain('geo_visibility')
  })

  it('leave out a tool the owner took away', () => {
    const atlas = bot('atlas', { tools: ['list_projects', 'search_pages'] })
    expect(botTools(atlas).map((t) => t.name)).not.toContain('start_task')
  })

  it('let any bot give itself a routine from a conversation', () => {
    const names = turnTools(bot('relay'), 'app', 0).map((t) => t.name)
    expect(names).toEqual(expect.arrayContaining(['schedule_routine', 'list_routines']))
  })

  it('let a bot hand work to a teammate until the chain reaches its limit', () => {
    expect(turnTools(bot('scout'), 'app', 0).map((t) => t.name)).toContain('hand_off')
    expect(turnTools(bot('scout'), 'handoff', 2).map((t) => t.name)).toContain('hand_off')
    expect(turnTools(bot('scout'), 'handoff', 3).map((t) => t.name)).not.toContain('hand_off')
  })

  it('do not let a teammate create routines for the owner', () => {
    expect(turnTools(bot('quill'), 'handoff', 1).map((t) => t.name)).not.toContain(
      'schedule_routine',
    )
  })

  it('let a bot change its own role, voice and instructions while the owner talks to it', () => {
    expect(turnTools(bot('scout'), 'app', 0).map((t) => t.name)).toContain('update_my_profile')
    expect(turnTools(bot('scout'), 'telegram', 0).map((t) => t.name)).toContain('update_my_profile')
  })

  it('do not let a teammate or a routine change a bot profile', () => {
    expect(turnTools(bot('scout'), 'handoff', 1).map((t) => t.name)).not.toContain(
      'update_my_profile',
    )
    expect(turnTools(bot('scout'), 'routine', 0).map((t) => t.name)).not.toContain(
      'update_my_profile',
    )
  })

  it('do not let a routine that is running create more routines', () => {
    const names = turnTools(bot('relay'), 'routine', 0).map((t) => t.name)
    expect(names).not.toContain('schedule_routine')
    expect(names).not.toContain('list_routines')
  })
})

describe('the tools of a bot in a Telegram group', () => {
  it('leave out routines and the profile, which only the owner changes, in the app', () => {
    const names = turnTools(bot('gauge'), 'group', 0).map((t) => t.name)
    expect(names).not.toContain('schedule_routine')
    expect(names).not.toContain('update_my_profile')
    expect(names).toContain('hand_off')
  })
})

describe('the task guard', () => {
  it('lets a bot start a task of its own', async () => {
    const guard = botTaskGuard(bot('scout'))
    expect(
      await guard({ name: 'start_task', args: { task: 'news' }, agentId: 'a', runId: 'r' }),
    ).toBeUndefined()
  })

  it('refuses a task that belongs to another bot, and says whose it is', async () => {
    const guard = botTaskGuard(bot('scout'))
    const decision = await guard({
      name: 'start_task',
      args: { task: 'x-posts' },
      agentId: 'a',
      runId: 'r',
    })
    expect(decision).toMatchObject({ block: true })
    expect(decision && 'message' in decision ? decision.message : '').toMatch(/x-posts/)
  })

  it('leaves the other tools alone', async () => {
    const guard = botTaskGuard(bot('scout'))
    expect(
      await guard({ name: 'read_document', args: {}, agentId: 'a', runId: 'r' }),
    ).toBeUndefined()
  })
})

describe('the message of one turn', () => {
  it('is the new message alone when the conversation is new', () => {
    expect(turnMessage([], 'What is new?')).toBe('What is new?')
  })

  it('puts the conversation so far before the new message, saying who said what and where', () => {
    const text = turnMessage(
      [
        { role: 'owner', channel: 'app', fromHandle: null, text: 'Remember: pineapple' },
        { role: 'bot', channel: 'app', fromHandle: null, text: 'Noted.' },
        { role: 'owner', channel: 'handoff', fromHandle: 'scout', text: 'Draft on story 1' },
      ],
      'Which word?',
    )
    expect(text).toContain('Owner (app): Remember: pineapple')
    expect(text).toContain('You: Noted.')
    expect(text).toContain('@scout (hand-off): Draft on story 1')
    expect(text.trimEnd().endsWith('Which word?')).toBe(true)
    expect(text.indexOf('pineapple')).toBeLessThan(text.indexOf('Which word?'))
  })

  it('cuts a very long earlier message so the turn stays small', () => {
    const text = turnMessage(
      [{ role: 'bot', channel: 'app', fromHandle: null, text: 'a'.repeat(10_000) }],
      'next',
    )
    expect(text.length).toBeLessThan(3_000)
  })

  it('names who wrote each message in a group, and who asks now', () => {
    const text = turnMessage(
      [
        {
          role: 'owner',
          channel: 'group',
          fromHandle: null,
          author: 'Ana',
          text: 'Numbers for X?',
        },
        { role: 'bot', channel: 'group', fromHandle: null, author: null, text: '120 visits.' },
      ],
      'And LinkedIn?',
      'Bruno',
    )
    expect(text).toContain('Ana (group): Numbers for X?')
    expect(text).toContain('You: 120 visits.')
    expect(text.endsWith('New message:\nBruno (group): And LinkedIn?')).toBe(true)
  })
})

describe('the browser tools in a turn', () => {
  const browser: BrowserToolDeps = {
    service: {
      viewerUrl: '/computer/',
      current: async () => ({ state: 'off' }),
      start: async () => {
        throw new Error('not in this test')
      },
      stop: async () => undefined,
      touch: async () => undefined,
      cdpEndpoint: async () => 'http://127.0.0.1:9223',
      signedIn: async () => true,
    },
    askDestination: null,
    outbox: { send: async () => undefined },
    computerLink: 'https://gtm.example.com/bots?bot=scout&tab=computer',
  }
  const names = (b: Bot, channel: Parameters<typeof turnTools>[1]) =>
    turnTools(b, channel, 0, [], { browser })
      .map((t) => t.name)
      .filter((name) => name.startsWith('browser_'))

  it('leaves them out for a bot without browser on its list', () => {
    const scout = bot('scout')
    const without = bot('scout', { tools: scout.tools.filter((name) => name !== 'browser') })
    expect(names(without, 'app')).toEqual([])
  })

  it('gives them to a bot with browser on its list when the owner is in the chat', () => {
    const scout = bot('scout')

    expect(names(scout, 'app')).toEqual([...BROWSER_TOOL_NAMES])
    expect(names(scout, 'group')).toEqual([...BROWSER_TOOL_NAMES])
  })

  it('leaves them out of a routine and a hand-off, where nobody can sign in or approve', () => {
    const scout = bot('scout', { tools: [...bot('scout').tools, 'browser'] })

    expect(names(scout, 'routine')).toEqual([])
    expect(names(scout, 'handoff')).toEqual([])
  })
})

describe('the tool that calls a meeting', () => {
  it('is on every preset bot', () => {
    for (const preset of PRESET_BOTS) expect(preset.tools, preset.handle).toContain('call_meeting')
  })

  it('is in the turn of a bot that has it, bound to its project, wherever people or routines ask', () => {
    for (const channel of ['app', 'telegram', 'group', 'routine'] as const) {
      const meeting = turnTools(bot('gauge'), channel, 0).find((t) => t.name === 'call_meeting')
      expect(meeting, channel).toBeDefined()
      expect(JSON.stringify(meeting!.inputSchema)).not.toContain('projectId')
    }
  })

  it('stays out of a hand-off turn, so a chain of hand-offs or an action never calls one', () => {
    expect(turnTools(bot('gauge'), 'handoff', 1).map((t) => t.name)).not.toContain('call_meeting')
  })

  it('stays out of the turn of a bot without it', () => {
    const plain = bot('gauge', { tools: bot('gauge').tools.filter((t) => t !== 'call_meeting') })
    expect(turnTools(plain, 'app', 0).map((t) => t.name)).not.toContain('call_meeting')
  })

  it('tells every bot to call one when the owner asks, and on its own only for a moved number', () => {
    const prompt = botSystemPrompt(bot('gauge'), project)
    expect(prompt).toContain('call_meeting when the owner asks for one')
    expect(prompt).toContain('only when a number in your domain moved')
  })
})
