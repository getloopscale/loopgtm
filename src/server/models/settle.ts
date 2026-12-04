/**
 * How a structured model call ends. The model submits its answer through `submit_result`. On
 * 2026-12-04 gpt-6.2-sol on the ChatGPT subscription began calling it again after each "ok", even
 * when told to stop, until the iteration limit or a failed stream, so runs that had a valid answer
 * failed. The run is now stopped on the first valid submission, and that answer stands.
 */
import type { ResultCapture } from 'loopzero-agents'

/** The capture's tool, calling `stop` once a submission passes the schema. */
export function stoppingCapture<T>(
  capture: ResultCapture<T>,
  stop: () => void,
): ResultCapture<T>['tool'] {
  const { tool } = capture
  return {
    ...tool,
    handler: async (input, ctx) => {
      const reply = await tool.handler(input, ctx)
      if (capture.submitted()) stop()
      return reply
    },
  }
}

/**
 * Runs the call and returns the valid result. A run that ends with an error after a valid submission,
 * which includes the stop above, still returns it, with no run: the usage was not reported.
 */
export async function settleRun<T, R>(
  capture: ResultCapture<T>,
  run: () => Promise<R>,
): Promise<{ result: T; run: R | undefined }> {
  try {
    const finished = await run()
    return { result: capture.result(), run: finished }
  } catch (error) {
    if (capture.submitted()) return { result: capture.result(), run: undefined }
    throw error
  }
}
