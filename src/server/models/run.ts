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
