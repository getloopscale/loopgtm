import { createResultCapture, NoResultSubmittedError } from 'loopzero-agents'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { NoResultError, settleRun, stoppingCapture } from './settle'

const schema = z.object({ answer: z.string().min(2) })

describe('a structured model call', () => {
  // Observed on 2026-12-04: told to stop, gpt-6.2-sol still called submit_result 8 more times.
  it('ends the run on the first valid result, and lets a refused one be fixed', async () => {
    const capture = createResultCapture(schema)
    const stops: string[] = []
    const tool = stoppingCapture(capture, () => stops.push('stop'))
    await expect(Promise.resolve(tool.handler({ answer: 'x' }))).rejects.toThrow()
    expect(stops).toEqual([])
    await tool.handler({ answer: 'hi' })
    expect(stops).toEqual(['stop'])
    expect(capture.result()).toEqual({ answer: 'hi' })
  })

  it('hands each refusal to the caller with the reasons the model read', async () => {
    const capture = createResultCapture(schema)
    const refusals: string[] = []
    const tool = stoppingCapture(
      capture,
      () => {},
      (error) => refusals.push(error.message),
    )
    await expect(Promise.resolve(tool.handler({ answer: 'x' }))).rejects.toThrow()
    expect(refusals).toHaveLength(1)
    expect(refusals[0]).toContain('answer:')
  })

  // Seen in production on 2026-12-04: gpt-6.2-sol kept calling submit_result after "ok" until the
  // iteration limit, or until the stream failed, and every agent run failed with a valid answer.
  it('keeps a valid result when the run then fails', async () => {
    const capture = createResultCapture(schema)
    await stoppingCapture(capture, () => {}).handler({ answer: 'hi' })
    const settled = await settleRun(
      capture,
      async () => {
        throw new Error('responses stream failed')
      },
      () => 0,
    )
    expect(settled).toEqual({ result: { answer: 'hi' }, run: undefined })
  })

  it('fails with the run error when no valid result came in', async () => {
    const capture = createResultCapture(schema)
    await expect(
      settleRun(
        capture,
        async () => {
          throw new Error('responses stream failed')
        },
        () => 0,
      ),
    ).rejects.toThrow('responses stream failed')
  })

  it('returns the run when it ends normally', async () => {
    const capture = createResultCapture(schema)
    await stoppingCapture(capture, () => {}).handler({ answer: 'hi' })
    const run = { cost: 0, tokens: 5 }
    expect(
      await settleRun(
        capture,
        async () => run,
        () => 0,
      ),
    ).toEqual({ result: { answer: 'hi' }, run })
  })

  // Seen in production on 2026-12-11 (#66): a code fix run ended with no submit_result call at all.
  it('raises NoResultError with the stop reason and tokens when the run ended with no submission', async () => {
    const capture = createResultCapture(schema)
    const run = { cost: 0, tokens: 0, tokensInput: 0, tokensOutput: 0, finishReason: 'stop' }
    const settling = settleRun(
      capture,
      async () => run,
      () => 0,
    )
    await expect(settling).rejects.toBeInstanceOf(NoResultError)
    await expect(settling).rejects.toMatchObject({ run })
  })

  it('keeps the refused-result error when the schema turned submissions down', async () => {
    const capture = createResultCapture(schema)
    let refused = 0
    const tool = stoppingCapture(
      capture,
      () => {},
      () => (refused += 1),
    )
    await expect(Promise.resolve(tool.handler({ answer: 'x' }))).rejects.toThrow()
    const settling = settleRun(
      capture,
      async () => ({ cost: 0, tokens: 40 }),
      () => refused,
    )
    await expect(settling).rejects.toBeInstanceOf(NoResultSubmittedError)
    expect(refused).toBe(1)
  })
})
