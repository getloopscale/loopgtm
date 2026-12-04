import { createResultCapture } from 'loopzero-agents'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { settleRun, stoppingCapture } from './settle'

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

  // Seen in production on 2026-12-04: gpt-6.2-sol kept calling submit_result after "ok" until the
  // iteration limit, or until the stream failed, and every agent run failed with a valid answer.
  it('keeps a valid result when the run then fails', async () => {
    const capture = createResultCapture(schema)
    await stoppingCapture(capture, () => {}).handler({ answer: 'hi' })
    const settled = await settleRun(capture, async () => {
      throw new Error('responses stream failed')
    })
    expect(settled).toEqual({ result: { answer: 'hi' }, run: undefined })
  })

  it('fails with the run error when no valid result came in', async () => {
    const capture = createResultCapture(schema)
    await expect(
      settleRun(capture, async () => {
        throw new Error('responses stream failed')
      }),
    ).rejects.toThrow('responses stream failed')
  })

  it('returns the run when it ends normally', async () => {
    const capture = createResultCapture(schema)
    await stoppingCapture(capture, () => {}).handler({ answer: 'hi' })
    const run = { cost: 0, tokens: 5 }
    expect(await settleRun(capture, async () => run)).toEqual({ result: { answer: 'hi' }, run })
  })
})
