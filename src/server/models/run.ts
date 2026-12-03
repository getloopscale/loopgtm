import {
  AgentBuilder,
  AgentRunner,
  compileAgentDefinition,
  createResultCapture,
} from 'loopzero-agents'
import { Provider } from 'loopzero-sdk'
import { resolveProvider } from 'loopzero/server/agent'
import { z } from 'zod'

import { agentModel } from './model'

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
  const run = await runner.run(input.message, {
    apiKey,
    budget: input.budgetUsd ?? 2,
    signal: input.signal,
    sdkTools: [capture.tool],
  })
  return {
    result: capture.result(),
    model,
    cost: run.cost,
    costUnknown: (run as { costUnknown?: boolean }).costUnknown === true,
  }
}

/**
 * One turn of the CMO chat agent outside the browser (Telegram), with its tools, on the owner's
 * subscription. `sessionId` keeps a channel's turns in one conversation.
 */
export async function runChatTurn(input: {
  message: string
  sessionId: string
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
  return run.response
}
