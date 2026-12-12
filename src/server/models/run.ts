import {
  AgentBuilder,
  AgentRunner,
  compileAgentDefinition,
  createResultCapture,
} from 'loopzero-agents'
import { Provider } from 'loopzero-sdk'
import { resolveProvider } from 'loopzero/server/agent'
import { z } from 'zod'

import { getDb } from '../db'
import { recordUsage, usageOfRun } from '../usage/ledger'
import { agentModel } from './model'
import { NoResultError, settleRun, stoppingCapture } from './settle'

/** Who a model call is for, so the usage ledger can add it up per agent and project. */
export type Ledger = { agent: string; projectId: string | null }

/** Books one model run in the usage ledger. */
export async function recordModelRun(
  ledger: Ledger,
  model: string,
  run: Parameters<typeof usageOfRun>[0],
) {
  const [provider = model, ...rest] = model.split('/')
  await recordUsage(getDb(), {
    ...ledger,
    kind: 'model',
    provider,
    model: rest.join('/') || model,
    ...usageOfRun(run),
  })
}

/**
 * Runs one agent turn that must end with a structured result, and returns that result. The model
 * finishes by calling `submit_result`; a submission the schema refuses goes back to it with the
 * reasons, so it can fix them, until it submits a valid one or runs out of rounds.
 */
export async function runForResult<T>(input: {
  name: string
  system: string
  message: string
  schema: z.ZodType<T>
  ledger: Ledger
  /** USD ceiling for the run. On the subscription the SDK may report no price; see `costUnknown`. */
  budgetUsd?: number
  maxIterations?: number
  signal?: AbortSignal
  env?: NodeJS.ProcessEnv
}): Promise<{ result: T; model: string; cost: number; costUnknown: boolean }> {
  const model = agentModel(input.env)
  const capture = createResultCapture(input.schema)
  const compiled = compileAgentDefinition(
    AgentBuilder.create()
      .input(z.object({ message: z.string() }))
      .model(model)
      .plugins(Provider.builtins())
      .system(input.system)
      .build(),
  )
  const runner = AgentRunner.fromSpec({
    name: input.name,
    compiled,
    maxIterations: input.maxIterations ?? 6,
  }).build()
  const { apiKey } = resolveProvider(compiled.model, { plugins: compiled.plugins })
  const done = new AbortController()
  let refused = 0
  const { result, run } = await settleRun(
    capture,
    () =>
      runner.run(input.message, {
        apiKey,
        budget: input.budgetUsd ?? 2,
        signal: input.signal ? AbortSignal.any([input.signal, done.signal]) : done.signal,
        sdkTools: [
          stoppingCapture(
            capture,
            () => done.abort(),
            () => (refused += 1),
          ),
        ],
      }),
    () => refused,
  ).catch(async (error: unknown) => {
    if (error instanceof NoResultError) {
      // The run cost what it cost even with no answer, and its stop reason is the only clue (#66).
      await recordModelRun(input.ledger, model, error.run)
      console.warn(
        JSON.stringify({
          event: 'model_no_result',
          agent: input.name,
          model,
          finishReason: error.run.finishReason ?? null,
          rounds: error.run.rounds ?? null,
          tokens: error.run.tokens,
          tokensInput: error.run.tokensInput ?? null,
          tokensOutput: error.run.tokensOutput ?? null,
          responseChars: error.run.response?.length ?? 0,
        }),
      )
    }
    throw error
  })
  // A run stopped or failed after a valid answer reports no usage: the call counts with no tokens.
  await recordModelRun(input.ledger, model, run ?? { cost: 0, costUnknown: true, tokens: 0 })
  return {
    result,
    model,
    cost: run?.cost ?? 0,
    costUnknown: !run || (run as { costUnknown?: boolean }).costUnknown === true,
  }
}

/**
 * One turn of the CMO chat agent outside the browser (Telegram), with its tools, on the owner's
 * subscription. `sessionId` keeps a channel's turns in one conversation.
 */
export async function runChatTurn(input: {
  message: string
  sessionId: string
  ledger: Ledger
  signal?: AbortSignal
}): Promise<string> {
  const { default: chatAgent } = await import('../agents/chat')
  const compiled = compileAgentDefinition(chatAgent)
  const runner = AgentRunner.fromSpec({ name: 'chat', compiled, maxIterations: 8 }).build()
  const { apiKey } = resolveProvider(compiled.model, { plugins: compiled.plugins })
  const run = await runner.run(input.message, {
    apiKey,
    budget: 2,
    sessionId: input.sessionId,
    signal: input.signal,
  })
  await recordModelRun(input.ledger, compiled.model ?? agentModel(), run)
  return run.response
}

/**
 * One tool-free model call: a prompt in, the answer's text out, booked in the usage ledger. For a
 * job that only asks the model to write, such as a bot's nightly dream.
 */
export async function runText(input: {
  name: string
  prompt: string
  ledger: Ledger
  signal?: AbortSignal
  budgetUsd?: number
  env?: NodeJS.ProcessEnv
}): Promise<string> {
  const model = agentModel(input.env)
  const compiled = compileAgentDefinition(
    AgentBuilder.create()
      .input(z.object({ message: z.string() }))
      .model(model)
      .plugins(Provider.builtins())
      .system('Answer exactly as the message asks.')
      .build(),
  )
  const runner = AgentRunner.fromSpec({ name: input.name, compiled, maxIterations: 1 }).build()
  const { apiKey } = resolveProvider(compiled.model, { plugins: compiled.plugins })
  const run = await runner.run(input.prompt, {
    apiKey,
    budget: input.budgetUsd ?? 1,
    ...(input.signal ? { signal: input.signal } : {}),
  })
  await recordModelRun(input.ledger, model, run)
  return run.response
}
