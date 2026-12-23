import {
  AgentBuilder,
  AgentRunner,
  compileAgentDefinition,
  createResultCapture,
  type BudgetTracker,
} from 'loopzero-agents'
import { Provider } from 'loopzero-sdk'
import { resolveProvider } from 'loopzero/server/agent'
import { z } from 'zod'

import { getDb } from '../db'
import { recordUsage, usageOfRun } from '../usage/ledger'
import { watchChatgptSignIn } from './chatgpt-health'
import { withModelFallback, type ModelChoice } from './fallback'
import { agentModel } from './model'
import { NoResultError, settleRun, stoppingCapture, type RunReport } from './settle'

/** An image sent with a task, base64 encoded, for a model that reads pictures. */
export type ModelImage = { data: string; mimeType: 'image/jpeg' | 'image/png' }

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
 * Adds up the tokens the provider reports after each model completion of one run. A run stopped at
 * its valid answer, which is how every structured call ends, reports no usage of its own, so until
 * this meter the ledger booked those calls at 0 tokens. The tracker only reads: it never refuses a
 * round, and the run's USD ceiling stays the runner's `budget`.
 */
export function usageMeter() {
  let inputTokens = 0
  let outputTokens = 0
  let reports = 0
  const tracker: BudgetTracker = {
    track(event) {
      reports += 1
      if (event.type === 'input') inputTokens += event.tokens
      if (event.type === 'output') outputTokens += event.tokens
    },
    check: () => ({ allowed: true }),
    getTotal: () => ({ tokens: inputTokens + outputTokens }),
  }
  return {
    tracker,
    /** The run's report with the tokens the provider gave, or the run's own when it gave none. */
    report(run: RunReport | undefined): RunReport {
      if (reports === 0) return run ?? { cost: 0, costUnknown: true, tokens: 0 }
      return {
        ...(run ?? { cost: 0, costUnknown: true }),
        tokens: inputTokens + outputTokens,
        tokensInput: inputTokens,
        tokensOutput: outputTokens,
      }
    },
  }
}

/**
 * Runs one agent turn that must end with a structured result, and returns that result. The model
 * finishes by calling `submit_result`; a submission the schema refuses goes back to it with the
 * reasons, so it can fix them, until it submits a valid one or runs out of rounds. `onRefused`
 * hears each refusal, because the error a run of refusals ends with keeps only their count.
 *
 * With `choices`, a run that hit a model's usage limit runs again from the start on the next model.
 * A submission has no side effect, so running it again is safe.
 */
export async function runForResult<T>(input: {
  name: string
  system: string
  message: string
  /** Pictures sent with the message, on the first round only. */
  images?: readonly ModelImage[]
  schema: z.ZodType<T>
  ledger: Ledger
  /** USD ceiling for the run. On the subscription the SDK may report no price; see `costUnknown`. */
  budgetUsd?: number
  maxIterations?: number
  signal?: AbortSignal
  env?: NodeJS.ProcessEnv
  onRefused?: (message: string) => void
  /** The models to run on, the main one first; only the configured model unless given. */
  choices?: readonly ModelChoice[]
}): Promise<RunOutcome<T>> {
  const choices = input.choices ?? [{ model: agentModel(input.env) }]
  const { value } = await withModelFallback(choices, (choice) => runOnce(input, choice))
  return value
}

/** A structured call's answer, the model it ran on, and what it cost in USD and tokens. */
export type RunOutcome<T> = {
  result: T
  model: string
  cost: number
  costUnknown: boolean
  inputTokens: number
  outputTokens: number
}

async function runOnce<T>(
  input: Parameters<typeof runForResult<T>>[0],
  choice: ModelChoice,
): Promise<RunOutcome<T>> {
  const { model } = choice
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
  const apiKey =
    choice.apiKey ?? resolveProvider(compiled.model, { plugins: compiled.plugins }).apiKey
  const done = new AbortController()
  const meter = usageMeter()
  let refused = 0
  const { result, run } = await settleRun(
    capture,
    () =>
      runner.run(input.message, {
        apiKey,
        ...(input.images?.length ? { images: input.images } : {}),
        budget: input.budgetUsd ?? 2,
        budgetTracker: meter.tracker,
        signal: input.signal ? AbortSignal.any([input.signal, done.signal]) : done.signal,
        sdkTools: [
          stoppingCapture(
            capture,
            () => done.abort(),
            (error) => {
              refused += 1
              input.onRefused?.(error.message)
            },
          ),
        ],
      }),
    () => refused,
  ).catch(async (error: unknown) => {
    if (error instanceof NoResultError) {
      // The run cost what it cost even with no answer, and its stop reason is the only clue (#66).
      await recordModelRun(input.ledger, model, meter.report(error.run))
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
  const report = meter.report(run)
  await recordModelRun(input.ledger, model, report)
  const usage = usageOfRun(report)
  return {
    result,
    model,
    cost: run?.cost ?? 0,
    costUnknown: !run || (run as { costUnknown?: boolean }).costUnknown === true,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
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
  const model = compiled.model ?? agentModel()
  const run = await watchChatgptSignIn(model, () =>
    runner.run(input.message, {
      apiKey,
      budget: 2,
      sessionId: input.sessionId,
      signal: input.signal,
    }),
  )
  await recordModelRun(input.ledger, model, run)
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
  const run = await watchChatgptSignIn(
    model,
    () =>
      runner.run(input.prompt, {
        apiKey,
        budget: input.budgetUsd ?? 1,
        ...(input.signal ? { signal: input.signal } : {}),
      }),
    input.env,
  )
  await recordModelRun(input.ledger, model, run)
  return run.response
}
