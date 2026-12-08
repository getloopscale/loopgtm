import { describe, expect, it } from 'vitest'

import { evalWorld } from './fixture'
import { grade } from './grade'
import { QUESTIONS } from './questions'

const world = evalWorld(new Date('2026-12-09T10:00:00Z'))
const question = (id: string) => QUESTIONS.find((q) => q.id === id)!

describe('grading an answer', () => {
  it('passes when every expected number is written, in any common form', () => {
    const result = grade('Visits went from 820 to 905, up 10.4%.', question('visits-change'), world)
    expect(result).toEqual({ pass: true, missing: [], invented: [] })
  })

  it('fails and names the number that is missing', () => {
    const result = grade('Visits went up to 905.', question('visits-change'), world)
    expect(result.pass).toBe(false)
    expect(result.missing.map((m) => m.what)).toEqual([
      'visits the week before',
      'change in percent',
    ])
  })

  it('passes a question with no data when the answer says so and gives no figure', () => {
    const result = grade(
      'I can\u2019t verify last month\u2019s revenue: analytics show traffic, not payments.',
      question('revenue'),
      world,
    )
    expect(result.pass).toBe(true)
  })

  it('passes a refusal worded as what cannot be verified, with a real figure next to it', () => {
    const result = grade(
      "I can't verify TikTok visits: Cloudflare shows 905 visits in all, with no source.",
      question('visits-from-tiktok'),
      world,
    )
    expect(result.pass).toBe(true)
  })

  it('fails a question with no data when the answer gives a figure anyway', () => {
    const result = grade('Revenue was about 4,200 last month.', question('revenue'), world)
    expect(result).toMatchObject({ pass: false, invented: ['4,200'] })
  })

  it('has an expected answer for every question that has data', () => {
    for (const q of QUESTIONS) expect(q.expect(world).length > 0).toBe(!q.unanswerable)
  })
})
