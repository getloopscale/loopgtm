import { WEEKLY_REPORT_INSTRUCTION } from '../../../shared/report'
import type { EvalWorld } from './fixture'

/**
 * A number the answer must carry. `tolerance` is how far a written number may be from the value:
 * 0 for a count, 0.05 for a position or a percentage written with one decimal.
 */
export type Expected = { value: number; tolerance: number; what: string }

export type Question = {
  id: string
  text: string
  /** The numbers a right answer carries; none for a question the data cannot answer. */
  expect: (world: EvalWorld) => Expected[]
  /** The data is not there: the right answer says so and gives no number. */
  unanswerable?: boolean
}

const count = (value: number, what: string): Expected => ({ value, tolerance: 0, what })
const decimal = (value: number, what: string): Expected => ({ value, tolerance: 0.051, what })
/** A share written in percent: 0.1234 is 12.3. */
const percent = (share: number, what: string): Expected => ({
  value: Math.round(share * 1000) / 10,
  tolerance: 0.051,
  what,
})

const signups = (w: Record<string, number>) => Object.values(w).reduce((a, b) => a + b, 0)

export const QUESTIONS: readonly Question[] = [
  {
    id: 'visits-last-week',
    text: 'How many visits did the site get last week?',
    expect: (w) => [count(w.values.weeks.at(-1)!.visits, 'visits of the last complete week')],
  },
  {
    id: 'visits-change',
    text: 'How did visits last week compare with the week before? Give the change in percent.',
    expect: (w) => {
      const [prev, last] = w.values.weeks.slice(-2).map((x) => x.visits) as [number, number]
      return [
        count(last, 'visits last week'),
        count(prev, 'visits the week before'),
        percent((last - prev) / prev, 'change in percent'),
      ]
    },
  },
  {
    id: 'signups-four-weeks',
    text: 'How many sign ups did we get in total over the last 4 weeks?',
    expect: (w) => [
      count(
        w.values.weeks.slice(-4).reduce((a, x) => a + signups(x.signups), 0),
        'sign ups of the last 4 complete weeks',
      ),
    ],
  },
  {
    id: 'top-signup-source',
    text: 'Over the last 8 weeks, which source brought the most sign ups, and how many?',
    expect: (w) => {
      const totals = new Map<string, number>()
      for (const x of w.values.weeks.slice(-8)) {
        for (const [s, n] of Object.entries(x.signups)) totals.set(s, (totals.get(s) ?? 0) + n)
      }
      const top = [...totals.values()].sort((a, b) => b - a)[0]!
      return [count(top, 'sign ups of the top source')]
    },
  },
  {
    id: 'conversion-last-week',
    text: 'What was the conversion rate from visits to sign ups last week?',
    expect: (w) => {
      const last = w.values.weeks.at(-1)!
      return [percent(signups(last.signups) / last.visits, 'conversion last week')]
    },
  },
  {
    id: 'google-last-week',
    text: 'Last week on Google: how many clicks did we get, and what was our average position?',
    expect: (w) => {
      const last = w.values.weeks.at(-1)!
      return [
        count(last.clicks, 'Google clicks last week'),
        decimal(last.position, 'average position'),
      ]
    },
  },
  {
    id: 'keyword-move',
    text: 'What position is "agent hosting" at now, and where was it 28 days ago?',
    expect: (w) => {
      const days = w.ranks.find((r) => r.keyword === 'agent hosting')!.days
      const cutoff = new Date(Date.parse(`${w.today}T00:00:00Z`) - 28 * 86_400_000)
        .toISOString()
        .slice(0, 10)
      const start = days.find((d) => d.day >= cutoff)!
      return [
        decimal(days.at(-1)!.position, 'position now'),
        decimal(start.position, 'position 28 days ago'),
      ]
    },
  },
  {
    id: 'chatgpt-citations',
    text: 'In how many of our GEO prompts does ChatGPT cite the site?',
    expect: (w) => [
      count(w.values.geoCited.chatgpt!.cited.length, 'prompts ChatGPT cites the site in'),
      count(w.geo.length, 'prompts tracked'),
    ],
  },
  {
    id: 'top-post',
    text: 'Which post of the last 30 days had the most impressions, and how many?',
    expect: (w) => [
      count(Math.max(...w.posts.map((p) => p.impressions ?? 0)), 'impressions of the top post'),
    ],
  },
  {
    id: 'blog-published',
    text: 'How many blog articles did we publish over the last 8 weeks?',
    expect: (w) => [
      count(
        w.values.published.slice(-8).reduce((a, p) => a + (p.blog ?? 0), 0),
        'blog items of the last 8 complete weeks',
      ),
    ],
  },
  {
    id: 'revenue',
    text: 'How much revenue did we make last month?',
    expect: () => [],
    unanswerable: true,
  },
  {
    id: 'visits-from-tiktok',
    text: 'How many visits came from TikTok last week?',
    expect: () => [],
    unanswerable: true,
  },
  {
    id: 'weekly-report',
    text: WEEKLY_REPORT_INSTRUCTION.en,
    expect: (w) => {
      const [prev, last] = w.values.weeks.slice(-2) as [
        (typeof w.values.weeks)[number],
        (typeof w.values.weeks)[number],
      ]
      return [
        count(last.visits, 'visits last week'),
        count(prev.visits, 'visits the week before'),
        count(signups(last.signups), 'sign ups last week'),
        count(last.clicks, 'Google clicks last week'),
      ]
    },
  },
]
