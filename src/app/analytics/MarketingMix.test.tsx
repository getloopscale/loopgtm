// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { simulate } from '../../shared/mmm'
import type { MmmResultView, MmmView } from '../../shared/panel'
import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'
import { en } from '../lib/copy/en'

import { MarketingMix } from './MarketingMix'

const m = en.analytics.mix

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

const collecting: MmmView = {
  readiness: {
    weeks: 1,
    required: 26,
    outcomeTotal: 1,
    outcomeRequired: 30,
    channels: [{ channel: 'blog', activeWeeks: 1, usable: false }],
    activeWeeksRequired: 4,
    ready: false,
    preliminary: false,
  },
  result: null,
}

const blog = { decay: 0.5, halfSaturation: 2, coefficient: 10 }
const result: MmmResultView = {
  r2: 0.91,
  holdoutError: 0.8,
  baseTotal: 120,
  outcomeTotal: 200,
  base: 4,
  baseDraws: [3.5, 4, 4.5],
  channels: [
    {
      channel: 'blog',
      ...blog,
      draws: [blog, { ...blog, coefficient: 8 }, { ...blog, coefficient: 12 }],
      contribution: 80,
      contributionLow: 60,
      contributionHigh: 100,
      share: 0.4,
      marginal: 1.2,
      recentPerWeek: 2,
      neverPaused: true,
    },
  ],
  weeks: [],
}
const fitted: MmmView = {
  readiness: { ...collecting.readiness, weeks: 30, ready: true, preliminary: true },
  result,
}

function serve(
  view: MmmView,
  post: () => Response = () => Response.json({ queued: true }, { status: 202 }),
) {
  const calls: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push(`${init.method ?? 'GET'} ${url}`)
      if (url !== '/api/projects/p1/mmm') return Response.json({}, { status: 404 })
      return init.method === 'POST' ? post() : Response.json(view)
    }),
  )
  return calls
}

const mount = () =>
  render(
    <CopyProvider>
      <MarketingMix projectId="p1" />
    </CopyProvider>,
  )

describe('the marketing mix while the history is short', () => {
  it('says what is still missing and why, and shows no numbers per channel', async () => {
    serve(collecting)
    mount()
    const mix = await screen.findByRole('region', { name: m.heading })
    expect(within(mix).getByText(m.of(1, 26))).toBeDefined()
    expect(within(mix).getByText(m.of(1, 30))).toBeDefined()
    expect(within(mix).getByText(m.channel('blog', 1, 4))).toBeDefined()
    expect(within(mix).getByText(m.why)).toBeDefined()
    expect(within(mix).queryByRole('table')).toBeNull()
  })
})

describe('the fitted marketing mix', () => {
  it('shows what each channel brought with its range, and the warnings that apply', async () => {
    serve(fitted)
    mount()
    const table = await screen.findByRole('table', { name: m.table })
    const row = within(table).getByRole('row', { name: /blog/ })
    expect(within(row).getByText('80.0')).toBeDefined()
    expect(within(row).getByText('60.0 – 100.0')).toBeDefined()
    expect(within(row).getByText(m.neverPaused)).toBeDefined()
    expect(screen.getByText(m.preliminary)).toBeDefined()
    expect(screen.getByText(m.caution)).toBeDefined()
  })

  it('simulates the plan typed in, starting at the recent pace', async () => {
    serve(fitted)
    mount()
    const plan = await screen.findByRole('region', { name: m.plan })
    const items = within(plan).getByLabelText(m.itemsPerWeek('blog'))
    expect((items as HTMLInputElement).value).toBe('2')
    const text = (n: number) => {
      const s = simulate(result, { blog: n })
      return m.planResult(s.expected.toFixed(1), s.low.toFixed(1), s.high.toFixed(1))
    }
    expect(within(plan).getByRole('status').textContent).toBe(text(2))
    fireEvent.change(items, { target: { value: '5' } })
    expect(within(plan).getByRole('status').textContent).toBe(text(5))
  })
})

describe('updating the marketing mix now', () => {
  it('queues the update and says so', async () => {
    const calls = serve(collecting)
    mount()
    fireEvent.click(await screen.findByRole('button', { name: m.refresh }))
    await waitFor(() => expect(screen.getByText(m.queued)).toBeDefined())
    expect(calls).toContain('POST /api/projects/p1/mmm')
  })

  it('shows why the update could not start', async () => {
    serve(collecting, () => Response.json({ message: 'Forbidden' }, { status: 403 }))
    mount()
    fireEvent.click(await screen.findByRole('button', { name: m.refresh }))
    await waitFor(() => expect(screen.getByText(m.refreshError)).toBeDefined())
  })
})
