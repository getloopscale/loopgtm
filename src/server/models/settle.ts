/**
 * How a structured model call ends. The model submits its answer through `submit_result`. On
 * 2026-12-04 gpt-6.2-sol on the ChatGPT subscription began calling it again after each "ok", even
 * when told to stop, until the iteration limit or a failed stream, so runs that had a valid answer
 * failed. The run is now stopped on the first valid submission, and that answer stands.
 */
import type { ResultCapture } from 'loopzero-agents'

/** What a finished run reports about itself, as the agent runner returns it. */
export type RunReport = {
  cost: number
  costUnknown?: true
  tokens: number
  tokensInput?: number
  tokensOutput?: number
  /** The loop's terminal reason, such as `stop` or `step_limit`. */
  finishReason?: string
  rounds?: number
  response?: string
}

/**
 * The run ended without a single `submit_result` call: no result, and none refused. On 2026-12-11 a
 * code fix failed this way with no retry (#66); the provider most likely sent an empty reply. It
 * carries the run's report, so the caller can book its usage and log why it stopped.
 */
export class NoResultError extends Error {
  constructor(readonly run: RunReport) {
    super(
      `The model ended its turn without submitting a result (finish reason ${
        run.finishReason ?? 'unknown'
      }, ${run.tokens} tokens)`,
    )
    this.name = 'NoResultError'
  }
}

/** What the owner reads when every attempt ended with no result. */
export class ModelGaveNoAnswerError extends Error {
  constructor(
    readonly attempts: number,
    cause: NoResultError,
  ) {
    super(`The model gave no answer after ${attempts} attempts.`, { cause })
    this.name = 'ModelGaveNoAnswerError'
  }
}

/** The waits before the second and the third attempt of a run that ended with no result. */
export const NO_RESULT_RETRY_DELAYS_MS: readonly number[] = [2_000, 8_000]

/** Resolves after `ms`, or rejects with the signal's reason when it aborts first. */
function wait(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted()
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal?.reason)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Runs a model step again, after a wait, when it ended with no result. Only that case: a run whose
 * results the schema kept refusing, or any other failure, fails at once. Use it only around a step
 * that is safe to repeat, which is a step with no side effect of its own.
 */
export async function retryOnNoResult<T>(
  step: () => Promise<T>,
  opts: { signal?: AbortSignal; delaysMs?: readonly number[] } = {},
): Promise<T> {
  const delays = opts.delaysMs ?? NO_RESULT_RETRY_DELAYS_MS
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await step()
    } catch (error) {
      if (!(error instanceof NoResultError)) throw error
      const delay = delays[attempt - 1]
      if (delay === undefined) throw new ModelGaveNoAnswerError(attempt, error)
      await wait(delay, opts.signal)
    }
  }
}

/**
 * The capture's tool, calling `stop` once a submission passes the schema and `refused` each time
 * the schema turns one down, with the error the model reads. The capture's own error at the end
 * keeps only how many were refused, so a caller that needs the reasons keeps them from here.
 */
export function stoppingCapture<T>(
  capture: ResultCapture<T>,
  stop: () => void,
  refused: (error: Error) => void = () => {},
): ResultCapture<T>['tool'] {
  const { tool } = capture
  return {
    ...tool,
    handler: async (input, ctx) => {
      const reply = await Promise.resolve(tool.handler(input, ctx)).catch((error: unknown) => {
        refused(error instanceof Error ? error : new Error(String(error)))
        throw error
      })
      if (capture.submitted()) stop()
      return reply
    },
  }
}

/**
 * Runs the call and returns the valid result. A run that ends with an error after a valid submission,
 * which includes the stop above, still returns it, with no run: the usage was not reported. A run
 * that ends normally with no submission at all throws `NoResultError`; one whose submissions were
 * all refused throws the capture's own error, which names how many.
 */
export async function settleRun<T, R extends RunReport>(
  capture: ResultCapture<T>,
  run: () => Promise<R>,
  refusedCount: () => number,
): Promise<{ result: T; run: R | undefined }> {
  let finished: R
  try {
    finished = await run()
  } catch (error) {
    if (capture.submitted()) return { result: capture.result(), run: undefined }
    throw error
  }
  if (!capture.submitted() && refusedCount() === 0) throw new NoResultError(finished)
  return { result: capture.result(), run: finished }
}
