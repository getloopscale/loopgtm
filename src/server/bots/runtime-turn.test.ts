import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { AgentBuilder, AgentRunner, compileAgentDefinition } from 'loopzero-agents'
import { startScriptedModelServer, type ScriptedStep } from 'loopzero-sdk/testing'
import { tool } from 'loopzero/server/define'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'

import { runOnRuntime, type DeferredCall } from './runtime-turn'

let baseDir: string
let started: string[]

beforeEach(() => {
  baseDir = mkdtempSync(join(tmpdir(), 'runtime-turn-'))
  started = []
})
afterEach(() => rmSync(baseDir, { recursive: true, force: true }))

const startTask = () =>
  tool('start_task')
    .describe("Start one of the project's tasks.")
    .input(z.object({ task: z.string() }))
    .execute(async ({ task }) => {
      started.push(task)
      return `Task ${task} queued.`
    })
    .build()

/** A bot as the turn builds it, on the scripted model, with `start_task` gated or not. */
function botOn(model: string, gated: boolean) {
  let builder = AgentBuilder.create()
    .input(z.object({ message: z.string() }))
    .model(model)
    .system('You are a test bot.')
    .tools([startTask()])
  if (gated) builder = builder.approval('start_task', { question: 'Start this task?' })
  return compileAgentDefinition(builder.build())
}

/**
 * Runs `use` against a scripted model. The model goes by its id and the provider reads its address
 * from `LMSTUDIO_HOST`, since the runtime takes a model id, as production does, and not an address.
 */
async function withServer<T>(steps: ScriptedStep[], use: (model: string) => Promise<T>) {
  const server = await startScriptedModelServer({ steps })
  const host = process.env.LMSTUDIO_HOST
  process.env.LMSTUDIO_HOST = server.url
  try {
    const result = await use(server.model.id)
    server.assertConsumed()
    return result
  } finally {
    if (host === undefined) delete process.env.LMSTUDIO_HOST
    else process.env.LMSTUDIO_HOST = host
    await server.close()
  }
}

const startThenAnswer: ScriptedStep[] = [
  { toolCalls: [{ name: 'start_task', input: { task: 'crawl' } }] },
  { text: 'The crawl is running.' },
]

describe('a bot turn on the runtime, against the runner it replaces', () => {
  it('gives the same answer and runs the same tool as the runner, when nothing is gated', async () => {
    const before = await withServer(startThenAnswer, async (model) => {
      const runner = AgentRunner.fromSpec({
        name: 'bot-test',
        compiled: botOn(model, false),
        maxIterations: 8,
      }).build()
      return (await runner.run('Crawl the site.', { apiKey: 'local', budget: 2 })).response
    })
    const ranBefore = [...started]
    started = []
    const after = await withServer(startThenAnswer, (model) =>
      runOnRuntime(botOn(model, false), 'local', {
        sessionId: 'parity',
        message: 'Crawl the site.',
        baseDir,
      }),
    )
    expect(after.text).toBe(before)
    expect(started).toEqual(ranBefore)
    expect(after.toolCalls).toBe(1)
    expect(after.deferred).toBeNull()
  })

  it('stops at a gated call without running it, and keeps the call', async () => {
    const kept: DeferredCall[] = []
    const turn = await withServer([startThenAnswer[0]!], (model) =>
      runOnRuntime(botOn(model, true), 'local', {
        sessionId: 'gated',
        message: 'Crawl the site.',
        baseDir,
        onDefer: async (call) => void kept.push(call),
      }),
    )
    expect(started).toEqual([])
    expect(turn.deferred).toMatchObject({
      toolName: 'start_task',
      input: { task: 'crawl' },
      question: 'Start this task?',
    })
    expect(kept).toEqual([turn.deferred])
  })

  it('runs the call once approved, in a new process, and goes on to the answer', async () => {
    const deferred = await withServer([startThenAnswer[0]!], async (model) => {
      const turn = await runOnRuntime(botOn(model, true), 'local', {
        sessionId: 'approved',
        message: 'Crawl the site.',
        baseDir,
      })
      return turn.deferred!
    })
    // The resume compiles the bot again, as the job does after a restart.
    const resumed = await withServer([startThenAnswer[1]!], (model) =>
      runOnRuntime(botOn(model, true), 'local', {
        sessionId: 'approved',
        message: '',
        baseDir,
        decisions: [{ toolUseId: deferred.toolUseId, behavior: 'allow' }],
      }),
    )
    expect(started).toEqual(['crawl'])
    expect(resumed.text).toBe('The crawl is running.')
    expect(resumed.deferred).toBeNull()
  })

  it('does not run a denied call, and the model answers without it', async () => {
    const deferred = await withServer([startThenAnswer[0]!], async (model) => {
      const turn = await runOnRuntime(botOn(model, true), 'local', {
        sessionId: 'denied',
        message: 'Crawl the site.',
        baseDir,
      })
      return turn.deferred!
    })
    const resumed = await withServer([{ text: 'Understood, I did not start it.' }], (model) =>
      runOnRuntime(botOn(model, true), 'local', {
        sessionId: 'denied',
        message: '',
        baseDir,
        decisions: [
          { toolUseId: deferred.toolUseId, behavior: 'deny', message: 'The owner said no.' },
        ],
      }),
    )
    expect(started).toEqual([])
    expect(resumed.text).toBe('Understood, I did not start it.')
  })
})
