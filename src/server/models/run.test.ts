import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

/** What the fake model does on each run: the submissions it makes, or the error it fails with. */
type Script = { submissions: unknown[] } | { error: Error }

const runs = vi.hoisted(() => ({
  byModel: new Map<string, Script>(),
  seen: [] as { model: string; apiKey: string | undefined }[],
}))

vi.mock('loopzero-agents', async (importOriginal) => {
  const actual = await importOriginal<typeof import('loopzero-agents')>()
  type Tool = { handler: (input: unknown, ctx: unknown) => unknown }
  return {
    ...actual,
    compileAgentDefinition: (definition: { model?: string }) => ({
      model: definition.model,
      plugins: [],
    }),
    AgentRunner: {
      fromSpec: (spec: { compiled: { model: string } }) => ({
        build: () => ({
          run: async (_message: string, opts: { apiKey?: string; sdkTools: Tool[] }) => {
            const model = spec.compiled.model
            runs.seen.push({ model, apiKey: opts.apiKey })
            const script = runs.byModel.get(model)
            if (!script) throw new Error(`no script for ${model}`)
            if ('error' in script) throw script.error
            for (const input of script.submissions) {
              await Promise.resolve(opts.sdkTools[0]!.handler(input, {})).catch(() => {})
            }
            return { cost: 0.01, tokens: 10 }
          },
        }),
      }),
    },
  }
})

vi.mock('loopzero/server/agent', () => ({
  resolveProvider: () => ({ apiKey: 'main-key' }),
}))

vi.mock('../usage/ledger', () => ({
  recordUsage: async () => {},
  usageOfRun: () => ({}),
}))

vi.mock('../db', () => ({ getDb: () => ({}) }))

const { runForResult } = await import('./run')

const schema = z.object({ answer: z.string().min(2) })
const base = {
  name: 'test',
  system: 'system',
  message: 'message',
  schema,
  ledger: { agent: 'test', projectId: null },
  env: { LLM_MODEL: 'main/model' },
}

beforeEach(() => {
  runs.byModel.clear()
  runs.seen.length = 0
})

describe('a structured model call', () => {
  it('tells the caller why each refused submission was refused', async () => {
    runs.byModel.set('main/model', { submissions: [{ answer: 'x' }, { answer: 'hi' }] })
    const refusals: string[] = []
    const { result } = await runForResult({ ...base, onRefused: (m) => refusals.push(m) })
    expect(result).toEqual({ answer: 'hi' })
    expect(refusals).toHaveLength(1)
    expect(refusals[0]).toMatch(/answer: /)
  })

  it('runs again on the reserve model when the first one hit its usage limit', async () => {
    runs.byModel.set('main/model', { error: new Error('429 usage limit reached') })
    runs.byModel.set('reserve/model', { submissions: [{ answer: 'from reserve' }] })
    const { result, model } = await runForResult({
      ...base,
      choices: [{ model: 'main/model' }, { model: 'reserve/model', apiKey: 'reserve-key' }],
    })
    expect(result).toEqual({ answer: 'from reserve' })
    expect(model).toBe('reserve/model')
    expect(runs.seen).toEqual([
      { model: 'main/model', apiKey: 'main-key' },
      { model: 'reserve/model', apiKey: 'reserve-key' },
    ])
  })

  it('does not fall back when the failure is not a usage limit', async () => {
    runs.byModel.set('main/model', { error: new Error('stream failed') })
    runs.byModel.set('reserve/model', { submissions: [{ answer: 'never' }] })
    await expect(
      runForResult({
        ...base,
        choices: [{ model: 'main/model' }, { model: 'reserve/model', apiKey: 'k' }],
      }),
    ).rejects.toThrow('stream failed')
    expect(runs.seen.map((r) => r.model)).toEqual(['main/model'])
  })
})
