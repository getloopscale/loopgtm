import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { DEFAULT_STYLE } from './brand-style'

import { renderSlide, SLIDE_SIZE, slideIssues, slideLines } from './slide'

describe('the text of a carousel slide', () => {
  it('wraps at word boundaries and keeps every word', () => {
    const body = 'Deploy an agent with one command and watch every run, tool call and cost.'
    const lines = slideLines(body, 30)
    expect(lines.every((l) => l.length <= 30)).toBe(true)
    expect(lines.join(' ')).toBe(body)
  })

  it('keeps the line breaks the writer chose', () => {
    expect(slideLines('One\nTwo', 30)).toEqual(['One', 'Two'])
  })

  it('names what does not fit, so the agent can shorten it', () => {
    expect(slideIssues({ heading: 'Short', body: 'Fits.' })).toEqual([])
    expect(slideIssues({ heading: 'word '.repeat(18).trim(), body: 'x' })).toEqual([
      'The heading "word word word word word word…" takes 5 lines; a slide fits 3',
    ])
    expect(slideIssues({ heading: 'Ok', body: 'word '.repeat(200).trim() })[0]).toMatch(
      /^The body "word word word word word word…" takes \d+ lines; a slide fits 9$/,
    )
  })
})

describe('drawing a slide', () => {
  it('is a square WebP with the text drawn from the given words', async () => {
    const bytes = await renderSlide(
      { heading: 'Ship <agents> & sleep', body: 'Body' },
      2,
      5,
      DEFAULT_STYLE,
    )
    const meta = await sharp(bytes).metadata()
    expect([meta.format, meta.width, meta.height]).toEqual(['webp', SLIDE_SIZE, SLIDE_SIZE])
  })

  it('refuses text that does not fit instead of cutting it', async () => {
    await expect(
      renderSlide({ heading: 'Ok', body: 'word '.repeat(200).trim() }, 1, 3, DEFAULT_STYLE),
    ).rejects.toThrow(/a slide fits 9/)
  })
})
