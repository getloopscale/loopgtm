// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'

import { UsageMonth } from './UsageMonth'

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

describe("the month's usage per agent", () => {
  it('lists each agent with its calls, tokens and priced cost, and says when a price is unknown', async () => {
    const fetch = vi.fn(async (url: string) =>
      url === '/api/usage?month=2026-12'
        ? Response.json({
            month: '2026-12',
            agents: [
              {
                agent: 'geo',
                calls: 3,
                inputTokens: 0,
                outputTokens: 0,
                costUsd: 0.035,
                unpriced: 2,
              },
              {
                agent: 'writer',
                calls: 4,
                inputTokens: 12000,
                outputTokens: 3400,
                costUsd: 0,
                unpriced: 4,
              },
            ],
          })
        : Response.json({ message: 'no route' }, { status: 404 }),
    )
    vi.stubGlobal('fetch', fetch)
    render(
      <CopyProvider>
        <UsageMonth month="2026-12" />
      </CopyProvider>,
    )
    const table = await screen.findByRole('table', { name: 'Usage in 2026-12' })
    const geo = within(table).getByRole('row', { name: /geo/ })
    expect(geo.textContent).toContain('$0.035')
    expect(geo.textContent).toContain('2 with no price')
    const writer = within(table).getByRole('row', { name: /writer/ })
    expect(writer.textContent).toContain('12,000')
    expect(writer.textContent).toContain('4 with no price')
    const total = within(table).getByRole('row', { name: /Total/ })
    expect(total.textContent).toContain('7')
    expect(total.textContent).toContain('$0.035')
  })
})
