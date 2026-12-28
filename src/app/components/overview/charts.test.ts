import { describe, expect, it } from 'vitest'

import {
  channelColor,
  firstShownIndex,
  publicationsOption,
  SERIES,
  TRIM_AFTER_ZEROS,
  visitsOption,
  type ChartText,
} from './charts'

const text: ChartText = { mode: 'light', day: (d) => d, number: (n) => String(n) }

describe('where a daily chart starts', () => {
  it(`keeps every day when the first number comes within ${TRIM_AFTER_ZEROS} days`, () => {
    expect(firstShownIndex([0, 0, 0, 0, 0, 0, 3, 1])).toBe(0)
  })

  it(`starts the day before the first number after ${TRIM_AFTER_ZEROS} empty days`, () => {
    expect(firstShownIndex([0, 0, 0, 0, 0, 0, 0, 5, 1])).toBe(6)
  })

  it('treats a day not reported as empty, and keeps everything when nothing came', () => {
    expect(firstShownIndex([null, null, 0, 0, 0, 0, 0, 0, 2])).toBe(7)
    expect(firstShownIndex([0, 0, 0])).toBe(0)
  })
})

describe('the colours', () => {
  it('give each channel its slot in both themes and fold the rest into a gray', () => {
    expect(channelColor('blog', 'light')).toBe('#556B00')
    expect(channelColor('linkedin', 'dark')).toBe(SERIES.dark[2])
    expect(channelColor('reddit', 'light')).not.toMatch(new RegExp(SERIES.light.join('|')))
  })
})

describe('the visits chart', () => {
  it('puts a dot only on the days something went out, at that day’s visits', () => {
    const option = visitsOption({
      days: ['2026-12-01', '2026-12-02', '2026-12-03'],
      visits: [5, 40, 7],
      published: new Map([['2026-12-02', '2 Blog']]),
      labels: { visits: 'Visits', published: 'Published' },
      text,
    })
    expect(option.series[1]!.data).toEqual([null, 40, null])
  })
})

describe('the publications chart', () => {
  it('stacks the channels in their fixed order, a week per bar', () => {
    const option = publicationsOption({
      weeks: [
        { week: '2026-11-30', counts: { x: 2, blog: 4 } },
        { week: '2026-12-07', counts: {} },
      ],
      channels: [
        { key: 'blog', name: 'Blog' },
        { key: 'x', name: 'X' },
        { key: 'linkedin', name: 'LinkedIn' },
      ],
      text: { ...text, mode: 'dark' },
    })
    const zero = { value: 0, itemStyle: { borderWidth: 0 } }
    expect(option.series.map((s) => [s.name, s.data, s.stack, s.itemStyle.color])).toEqual([
      ['Blog', [4, zero], 'published', SERIES.dark[0]],
      ['X', [2, zero], 'published', SERIES.dark[1]],
      ['LinkedIn', [zero, zero], 'published', SERIES.dark[2]],
    ])
  })

  it('keeps the bar of a channel past the three while the pointer is over it', () => {
    const option = publicationsOption({
      weeks: [{ week: '2026-11-30', counts: { reddit: 2 } }],
      channels: [{ key: 'reddit', name: 'Reddit' }],
      text,
    })
    const [reddit] = option.series
    expect(reddit!.emphasis.itemStyle.color).toBe(reddit!.itemStyle.color)
  })
})
