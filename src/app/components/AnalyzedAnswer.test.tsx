// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { builtinThemes, ThemeProvider } from 'loopzero-ui'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AnswerView } from '../../shared/panel'
import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'
import { AnalyzedAnswerView } from './AnalyzedAnswer'

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

const answer: AnswerView = {
  messageId: 'm1',
  language: 'en',
  bot: { handle: 'gauge', name: 'Gauge' },
  createdAt: '2026-12-09T10:00:00.000Z',
  parts: [
    { kind: 'text', markdown: 'Last week: [905](#cite-0) visits.' },
    { kind: 'chart', ref: 'c1' },
  ],
  citations: [{ result: 'q1', at: '2', column: 'visits', text: '905' }],
  unverified: [],
  results: [
    {
      ref: 'q1',
      query: { metric: 'traffic', weeks: 2 },
      readAt: '2026-12-09T09:58:00.000Z',
      result: {
        metric: 'traffic',
        title: 'Traffic by week',
        definition: 'Visits and signups per complete week',
        source: 'Cloudflare Web Analytics',
        from: '2026-11-24',
        to: '2026-12-07',
        columns: [
          { key: 'week', label: 'Week', role: 'dimension', unit: 'date' },
          { key: 'visits', label: 'Visits', role: 'measure', unit: 'count' },
        ],
        rows: [
          { week: '2026-11-24', visits: 820 },
          { week: '2026-12-01', visits: 905 },
        ],
        stats: [],
        notes: [],
      },
    },
  ],
  charts: [{ ref: 'c1', spec: { result: 'q1', kind: 'table', title: 'Weeks', y: ['visits'] } }],
}

const mount = (view: AnswerView = answer) =>
  render(
    <ThemeProvider themes={builtinThemes} defaultTheme="loopscale" defaultMode="dark">
      <CopyProvider>
        <AnalyzedAnswerView answer={view} />
      </CopyProvider>
    </ThemeProvider>,
  )

describe('an analyst answer in the panel', () => {
  it('opens the source, the period and the reading time of a number when it is clicked', async () => {
    mount()
    fireEvent.click(await screen.findByRole('link', { name: '905' }))
    const detail = screen.getByRole('region', { name: 'Cited value: 905' })
    expect(within(detail).getByText('Cloudflare Web Analytics')).toBeTruthy()
    expect(within(detail).getByText(/Nov 24, 2026/)).toBeTruthy()
    expect(within(detail).getByText('metric: traffic')).toBeTruthy()
    expect(within(detail).getByText('weeks: 2')).toBeTruthy()
    expect(within(detail).getByRole('button', { name: /Download CSV/ })).toBeTruthy()
  })

  it('draws a table in place, sorted by a column when its header is clicked', async () => {
    mount()
    const table = await screen.findByRole('table', { name: 'Weeks' })
    const visits = () =>
      within(table)
        .getAllByRole('row')
        .slice(1)
        .map((r) => r.lastChild?.textContent)
    expect(visits()).toEqual(['820', '905'])
    fireEvent.click(within(table).getByRole('button', { name: 'Visits' }))
    expect(visits()).toEqual(['905', '820'])
  })

  it('warns about numbers that were sent unverified', async () => {
    mount({ ...answer, unverified: ['900'] })
    expect(await screen.findByText(/Not verified: 900/)).toBeTruthy()
  })
})

describe('an answer read from sample data', () => {
  it('says so above the answer, whatever the bot wrote', () => {
    const sample: AnswerView = {
      ...answer,
      results: answer.results.map((r) => ({ ...r, result: { ...r.result, sample: true } })),
    }
    mount(sample)
    expect(screen.getByText('Sample data')).toBeTruthy()
  })

  it('shows nothing of the kind for real numbers', () => {
    mount()
    expect(screen.queryByText('Sample data')).toBeNull()
  })
})
