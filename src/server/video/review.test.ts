import { describe, expect, it } from 'vitest'

import type { Timeline } from './composition'
import { reviewPrompt, reviewSchema, revisionNote, reviewWarnings, stillTimes } from './review'

const window = (id: string, start: number, end: number) => ({
  id,
  text: id,
  start,
  end,
  in: 0.3,
  out: 0.25,
})

const t: Timeline = {
  total: 14,
  hook: { ...window('hook', 0, 2.5), in: 0 },
  scenes: [
    { id: 'scene-1', start: 0, end: 5, caption: window('caption-1', 2.3, 5) },
    { id: 'scene-2', start: 5, end: 9.4, caption: window('caption-2', 4.8, 9.4) },
  ],
  close: { ...window('close', 9.4, 12), cardStart: 9.4 },
  logo: { start: 12, end: 14 },
}

describe('the stills a video is reviewed on', () => {
  it('takes one still per part, in the order the video plays them', () => {
    expect(stillTimes(t).map((s) => s.part)).toEqual(['hook', 'scene 1', 'scene 2', 'close'])
  })

  it('takes each still just before its text starts to leave, when the text is whole', () => {
    expect(stillTimes(t).map((s) => s.at)).toEqual([2.1, 4.6, 9, 11.6])
  })

  it('never takes a still before its part has started', () => {
    const short: Timeline = {
      ...t,
      scenes: [{ id: 'scene-1', start: 0, end: 0.4, caption: window('caption-1', 0.2, 0.4) }],
    }
    expect(stillTimes(short)[1]!.at).toBe(0.2)
  })
})

describe('the review of the stills', () => {
  const parts = ['hook', 'scene 1', 'close']

  it('accepts an ok verdict with no problems', () => {
    expect(reviewSchema(parts).safeParse({ verdict: 'ok', problems: [] }).success).toBe(true)
  })

  it('refuses a fix verdict that names no problem', () => {
    expect(reviewSchema(parts).safeParse({ verdict: 'fix', problems: [] }).success).toBe(false)
  })

  it('refuses an ok verdict that still lists problems', () => {
    const answer = {
      verdict: 'ok',
      problems: [{ part: 'hook', what: 'cut off', fix: 'shorten it' }],
    }
    expect(reviewSchema(parts).safeParse(answer).success).toBe(false)
  })

  it('refuses a problem in a part the video does not have', () => {
    const answer = {
      verdict: 'fix',
      problems: [{ part: 'scene 4', what: 'cut off', fix: 'shorten it' }],
    }
    expect(reviewSchema(parts).safeParse(answer).success).toBe(false)
  })

  it('lists every part with its still number, so the reviewer can tell the images apart', () => {
    const { message } = reviewPrompt(
      { hook: ['Your agent works.'], close: 'Try it', scenes: [{ caption: 'One paste.' }] },
      stillTimes({ ...t, scenes: [t.scenes[0]!] }),
    )
    expect(message).toContain('Image 1: hook')
    expect(message).toContain('Image 2: scene 1, caption "One paste."')
    expect(message).toContain('Image 3: close')
  })
})

describe('after the review', () => {
  const problems = [
    { part: 'scene 2', what: 'The caption covers the number', fix: 'Frame the row above' },
  ]

  it('hands the writer each problem with its part and its fix', () => {
    expect(revisionNote(problems)).toContain(
      '- scene 2: The caption covers the number. Fix: Frame the row above',
    )
  })

  it('keeps the problems a revision did not fix as warnings on the video', () => {
    expect(reviewWarnings({ verdict: 'fix', problems })).toEqual([
      { check: 'review', status: 'warn', detail: 'scene 2: The caption covers the number' },
    ])
  })

  it('adds no warning when the stills passed', () => {
    expect(reviewWarnings({ verdict: 'ok', problems: [] })).toEqual([])
  })
})
