import { describe, expect, it } from 'vitest'

import { botSystemPrompt, botTaskGuard, botTools, turnTools } from './agent'
import { PRESET_BOTS } from './presets'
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
    createdAt: new Date(),
    updatedAt: new Date(),
    ...change,
  }
}

const project = { id: '00000000-0000-0000-0000-000000000002', name: 'LoopScale', language: 'en' }

describe('the prompt of a bot', () => {
  it('carries its name, role, voice and instructions', () => {
    const quill = bot('quill', { voice: 'Dry, no exclamation marks.' })
    const prompt = botSystemPrompt(quill, project)
    expect(prompt).toContain('You are Quill')
    expect(prompt).toContain(quill.role)
    expect(prompt).toContain('Dry, no exclamation marks.')
    expect(prompt).toContain(quill.instructions)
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

  it('tells the bot which teammates it has', () => {
    expect(botSystemPrompt(bot('quill'), project, ['scout', 'atlas'])).toContain('@scout')
  })
})

describe('the tools of a bot', () => {
  it('are exactly the ones on its list', () => {
    const relay = bot('relay')
    expect(
      botTools(relay)
        .map((t) => t.name)
        .sort(),
    ).toEqual([...relay.tools].sort())
  })

  it('leave out a tool the owner took away', () => {
    const atlas = bot('atlas', { tools: ['list_projects', 'search_pages'] })
    expect(botTools(atlas).map((t) => t.name)).not.toContain('start_task')
  })

  it('let any bot give itself a routine from a conversation', () => {
    const names = turnTools(bot('relay'), 'app').map((t) => t.name)
    expect(names).toEqual(expect.arrayContaining(['schedule_routine', 'list_routines']))
  })

  it('do not let a routine that is running create more routines', () => {
    const names = turnTools(bot('relay'), 'routine').map((t) => t.name)
    expect(names).not.toContain('schedule_routine')
    expect(names).not.toContain('list_routines')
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
