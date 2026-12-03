// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AutomationView, AutomationsView } from '../../shared/panel'
import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'
import { en } from '../lib/copy/en'

import AutomationsPage, { describeSchedule, slotsOf } from './page'

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

const PROJECT = { id: 'p1', name: 'LoopScale', siteUrl: 'https://x.test/', createdAt: '' }
const PATH = '/api/projects/p1/automations'
const AGENTS = [
  { name: 'crawler', label: 'Site crawl', channels: [] },
  { name: 'geo', label: 'GEO tracking', channels: [] },
]

const automation = (over: Partial<AutomationView> = {}): AutomationView => ({
  id: 'r1',
  projectId: 'p1',
  agent: 'crawler',
  channel: 'none',
  schedule: '0 * * * *',
  timezone: 'America/Sao_Paulo',
  publishWithoutApproval: false,
  enabled: false,
  lastFiredAt: null,
  createdAt: '2026-12-03T11:00:00Z',
  label: 'Site crawl',
  runs: [],
  ...over,
})

type Call = { url: string; method: string; body?: string; csrf?: string }
type Answer = { status?: number; body: unknown }

function serve(routes: Record<string, Answer | (() => Answer)>) {
  const calls: Call[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET'
      calls.push({
        url,
        method,
        body: init.body as string | undefined,
        csrf: (init.headers as Record<string, string> | undefined)?.['x-loopzero-action'],
      })
      const route = routes[`${method} ${url}`]
      const answer = typeof route === 'function' ? route() : route
      return answer
        ? new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 })
        : new Response(JSON.stringify({ message: 'no route' }), { status: 404 })
    }),
  )
  return calls
}

const view = (automations: AutomationView[]): AutomationsView => ({ agents: AGENTS, automations })

const mount = () =>
  render(
    <MemoryRouter initialEntries={['/automations']}>
      <CopyProvider>
        <AutomationsPage />
      </CopyProvider>
    </MemoryRouter>,
  )

const card = (name: string) => screen.findByRole('region', { name })

describe('the places an automation can be', () => {
  it('are each agent with no channel, with the automation saved for it', () => {
    const slots = slotsOf({
      agents: [...AGENTS, { name: 'x-posts', label: 'X', channels: ['x', 'linkedin'] }],
      automations: [automation()],
    })
    expect(slots.map((s) => `${s.agent.name}:${s.channel}:${s.automation?.id ?? '-'}`)).toEqual([
      'crawler:none:r1',
      'geo:none:-',
      'x-posts:x:-',
      'x-posts:linkedin:-',
    ])
  })

  it('say a schedule in words, and a schedule they cannot say as its cron', () => {
    expect(describeSchedule(null, en, 'en')).toBe('Only when you ask')
    expect(describeSchedule('0 9 * * *', en, 'en')).toBe('Every day at 09:00')
    expect(describeSchedule('30 8 * * 1-5', en, 'en')).toBe('Monday to Friday at 08:30')
    expect(describeSchedule('0 7 * * 1', en, 'en')).toBe('Every Monday at 07:00')
    expect(describeSchedule('0 * * * *', en, 'en')).toBe('Every hour, on the hour')
    expect(describeSchedule('15 * * * *', en, 'en')).toBe('Every hour, at minute 15')
    expect(describeSchedule('0 */2 * * *', en, 'en')).toBe('Cron 0 */2 * * *')
  })
})

describe('the automations page', () => {
  it('shows every agent, whether it runs, when, and what its runs did', async () => {
    serve({
      'GET /api/projects': { body: [PROJECT] },
      [`GET ${PATH}`]: {
        body: view([
          automation({
            runs: [
              {
                id: 'u1',
                ruleId: 'r1',
                scheduledFor: '2026-12-03T11:00:00Z',
                state: 'done',
                result: 'Crawled 22 pages: 0 new, 0 changed, 0 failed.',
                error: null,
                startedAt: '2026-12-03T11:00:01Z',
                finishedAt: '2026-12-03T11:00:31Z',
              },
              {
                id: 'u2',
                ruleId: 'r1',
                scheduledFor: '2026-12-03T10:00:00Z',
                state: 'failed',
                result: null,
                error: 'The site answered 503',
                startedAt: null,
                finishedAt: null,
              },
            ],
          }),
        ]),
      },
    })
    mount()
    const crawler = within(await card(en.agents.crawler!.label))
    expect(crawler.getByText(en.automations.off)).toBeDefined()
    expect(crawler.getByText(/Every hour, on the hour/)).toBeDefined()
    expect(crawler.getByText(en.automations.inZone('America/Sao_Paulo'))).toBeDefined()
    expect(crawler.getByText('Crawled 22 pages: 0 new, 0 changed, 0 failed.')).toBeDefined()
    expect(crawler.getByText(/· 30s/)).toBeDefined()
    expect(crawler.getByText('The site answered 503')).toBeDefined()
    expect(crawler.getByText(en.automations.runState.failed)).toBeDefined()
    const geo = within(await card(en.agents.geo!.label))
    expect(geo.getByText(en.automations.notSet)).toBeDefined()
    expect(geo.getByText(en.automations.noRuns)).toBeDefined()
    expect(geo.queryByRole('button', { name: en.automations.turnOn })).toBeNull()
  })

  it('turns an automation on with everything else as it was', async () => {
    const calls = serve({
      'GET /api/projects': { body: [PROJECT] },
      [`GET ${PATH}`]: { body: view([automation()]) },
      [`PUT ${PATH}`]: { body: automation({ enabled: true }) },
    })
    mount()
    const crawler = within(await card(en.agents.crawler!.label))
    fireEvent.click(crawler.getByRole('button', { name: en.automations.turnOn }))
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PUT')).toEqual({
        url: PATH,
        method: 'PUT',
        body: JSON.stringify({
          agent: 'crawler',
          channel: 'none',
          schedule: '0 * * * *',
          timezone: 'America/Sao_Paulo',
          publishWithoutApproval: false,
          enabled: true,
        }),
        csrf: '1',
      }),
    )
  })

  it('schedules an agent on weekdays from the presets, in the zone of the browser', async () => {
    const calls = serve({
      'GET /api/projects': { body: [PROJECT] },
      [`GET ${PATH}`]: { body: view([]) },
      [`PUT ${PATH}`]: { body: automation({ agent: 'geo' }) },
    })
    mount()
    const geo = within(await card(en.agents.geo!.label))
    fireEvent.click(geo.getByRole('button', { name: en.automations.edit }))
    const form = within(geo.getByRole('form', { name: en.automations.form(en.agents.geo!.label) }))
    fireEvent.change(form.getByLabelText(en.automations.when), { target: { value: 'weekdays' } })
    fireEvent.change(form.getByLabelText(en.automations.time), { target: { value: '08:15' } })
    const zone = form.getByLabelText(en.automations.timezone) as HTMLInputElement
    expect(zone.value).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone)
    fireEvent.change(zone, { target: { value: 'America/Sao_Paulo' } })
    fireEvent.click(form.getByRole('button', { name: en.automations.save }))
    await waitFor(() =>
      expect(JSON.parse(calls.find((c) => c.method === 'PUT')!.body!)).toEqual({
        agent: 'geo',
        channel: 'none',
        schedule: '15 8 * * 1-5',
        timezone: 'America/Sao_Paulo',
        publishWithoutApproval: false,
        enabled: true,
      }),
    )
    await waitFor(() => expect(geo.queryByRole('form')).toBeNull())
  })

  it('keeps an advanced cron as written, and says why the server refused it', async () => {
    serve({
      'GET /api/projects': { body: [PROJECT] },
      [`GET ${PATH}`]: { body: view([automation()]) },
      [`PUT ${PATH}`]: {
        status: 422,
        body: { error: 'invalid', message: 'An automation runs at most once an hour.' },
      },
    })
    mount()
    const crawler = within(await card(en.agents.crawler!.label))
    fireEvent.click(crawler.getByRole('button', { name: en.automations.edit }))
    const cron = crawler.getByLabelText(en.automations.cron) as HTMLInputElement
    expect(cron.value).toBe('0 * * * *')
    fireEvent.change(cron, { target: { value: '*/5 * * * *' } })
    fireEvent.click(crawler.getByRole('button', { name: en.automations.save }))
    const alert = await crawler.findByRole('alert')
    expect(alert.textContent).toContain('An automation runs at most once an hour.')
    expect(crawler.getByRole('form')).toBeDefined()
  })

  it('offers to publish without approval only to an agent that posts, and says why', async () => {
    serve({
      'GET /api/projects': { body: [PROJECT] },
      [`GET ${PATH}`]: { body: view([]) },
    })
    mount()
    const crawler = within(await card(en.agents.crawler!.label))
    fireEvent.click(crawler.getByRole('button', { name: en.automations.edit }))
    const box = crawler.getByLabelText(en.automations.publish) as HTMLInputElement
    expect(box.disabled).toBe(true)
    expect(box.getAttribute('aria-describedby')).toBeTruthy()
    expect(crawler.getByText(en.automations.publishNoChannel)).toBeDefined()
  })

  it('says when there is no project to automate', async () => {
    serve({ 'GET /api/projects': { body: [] } })
    mount()
    expect(await screen.findByText(en.automations.noProject)).toBeDefined()
  })
})
