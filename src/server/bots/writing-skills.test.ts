import { startScriptedModelServer, type ScriptedStep } from 'loopzero-sdk/testing'
import { describe, expect, it } from 'vitest'

import { runBotTurn } from './agent'
import { PRESET_BOTS } from './presets'
import type { Bot } from './store'

function presetBot(handle: string): Bot {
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
  }
}

/** Runs one bot turn against a scripted model and returns every request the model received. */
async function turnOn(handle: string, steps: ScriptedStep[]) {
  const server = await startScriptedModelServer({ steps })
  const host = process.env.LMSTUDIO_HOST
  process.env.LMSTUDIO_HOST = server.url
  try {
    const answer = await runBotTurn({
      bot: presetBot(handle),
      project: { id: '00000000-0000-0000-0000-000000000002', name: 'LoopScale', language: 'en' },
      teammates: [],
      message: 'Write a post about our launch.',
      history: [],
      channel: 'app',
      depth: 0,
      ledger: { agent: 'bot:writing-skills-test', projectId: null },
      choices: [{ model: server.model.id, apiKey: 'local' }],
      record: async () => {},
    })
    server.assertConsumed()
    return { answer, requests: server.requests.map((r) => JSON.stringify(r)) }
  } finally {
    if (host === undefined) delete process.env.LMSTUDIO_HOST
    else process.env.LMSTUDIO_HOST = host
    await server.close()
  }
}

describe('the writing skills of every bot', () => {
  it('lists both skills to the model and tells it to read them before writing', async () => {
    const { requests } = await turnOn('quill', [{ text: 'Done.' }])
    expect(requests[0]).toContain('humanize-writing')
    expect(requests[0]).toContain('anti-ai-slop-writing')
    expect(requests[0]).toContain(
      'read the humanize-writing skill and then the anti-ai-slop-writing',
    )
  })

  it('returns the skill body when the bot reads it', async () => {
    const { answer, requests } = await turnOn('scout', [
      { toolCalls: [{ name: 'skill_read', input: { name: 'anti-ai-slop-writing' } }] },
      { text: 'Read it.' },
    ])
    expect(answer.text).toBe('Read it.')
    expect(requests[1]).toContain('Anti AI slop: the second pass')
    expect(requests[1]).toContain('Engagement bait (forbidden)')
  })
})
