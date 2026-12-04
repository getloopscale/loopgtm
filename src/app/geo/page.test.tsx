// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { BRAVE_SUBMIT_URL } from '../../shared/brave'
import type { GeoAnswerView, GeoPromptView, GeoView } from '../../shared/panel'
import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'
import { en } from '../lib/copy/en'
import { ACCOUNTS_DOC } from '../lib/docs'

import GeoPage, { citationRate, lastRound, roundProgress } from './page'

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const PROJECT = { id: 'p1', name: 'LoopScale', siteUrl: 'https://x.test/', createdAt: '' }
const PATH = '/api/projects/p1/geo'
const CHATGPT = { name: 'chatgpt', label: 'ChatGPT' }
const GEMINI = { name: 'gemini', label: 'Gemini' }

const answer = (id: string, over: Partial<GeoAnswerView> = {}): GeoAnswerView => ({
  id,
  promptId: 'q1',
  engine: 'chatgpt',
  askedAt: '2026-12-03T11:35:00Z',
  answer: 'Try **Render** or [Fly](https://fly.io).',
  citations: ['https://render.com/docs', 'https://fly.io/'],
  domainCited: false,
  brandMentioned: false,
  competitorsCited: [],
  competitorsMentioned: [],
  otherDomains: ['render.com', 'fly.io'],
  fix: 'Publish a guide at /docs/deploy-python-agent.',
  pullRequestUrl: null,
  error: null,
  ...over,
})

const prompt = (id: string, answers: GeoAnswerView[], over: Partial<GeoPromptView> = {}) => ({
  id,
  projectId: 'p1',
  prompt: `Question ${id}?`,
  enabled: true,
  createdAt: '2026-12-03T11:00:00Z',
  answers,
  ...over,
})

const PROFILE = {
  brandTerms: ['LoopScale', 'getloopscale'],
  competitors: [{ name: 'Render', domain: 'render.com' }],
  updatedAt: '2026-12-03T11:42:12Z',
}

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

const withGeo = (view: GeoView) => ({
  'GET /api/projects': { body: [PROJECT] },
  [`GET ${PATH}`]: { body: view },
})

const mount = () =>
  render(
    <MemoryRouter initialEntries={['/geo']}>
      <CopyProvider>
        <GeoPage />
      </CopyProvider>
    </MemoryRouter>,
  )

describe('the citation rate', () => {
  it('counts the newest answer of each assistant to each question asked every round', () => {
    const view: GeoView = {
      engines: [CHATGPT, GEMINI],
      profile: null,
      prompts: [
        prompt('q1', [
          answer('a3', { domainCited: true, askedAt: '2026-12-04T10:00:00Z' }),
          answer('a2', { engine: 'gemini', error: 'Gemini answered 429', domainCited: null }),
          answer('a1', { askedAt: '2026-12-03T10:00:00Z' }),
        ]),
        prompt('q2', [answer('b1', { promptId: 'q2' })]),
        prompt('q3', [answer('c1', { promptId: 'q3', domainCited: true })], { enabled: false }),
      ],
    }
    expect(citationRate(view)).toEqual({ cited: 1, total: 2 })
    expect(lastRound(view)).toBe('2026-12-04T10:00:00Z')
  })

  it('follows a round from the moment it was asked', () => {
    const view: GeoView = {
      engines: [CHATGPT],
      profile: null,
      prompts: [
        prompt('q1', [answer('a2', { askedAt: '2026-12-03T12:01:00Z' }), answer('a1')]),
        prompt('q2', [answer('b1')]),
      ],
    }
    expect(roundProgress(view, Date.parse('2026-12-03T12:00:00Z'))).toEqual({
      answered: 1,
      expected: 2,
    })
  })
})

describe('the GEO page', () => {
  it('shows, per question, what the newest answer says about the site and the fix in sight', async () => {
    serve(
      withGeo({
        engines: [CHATGPT],
        profile: PROFILE,
        prompts: [
          prompt('q1', [
            answer('a2', {
              askedAt: '2026-12-03T11:38:00Z',
              competitorsCited: ['Render'],
              competitorsMentioned: ['Render'],
            }),
            answer('a1', { domainCited: true, brandMentioned: true, fix: null }),
          ]),
        ],
      }),
    )
    mount()
    const card = within(await screen.findByRole('listitem', { name: 'Question q1?' }))
    expect(card.getByText(en.geo.notCited)).toBeDefined()
    expect(card.getByText(en.geo.notMentioned)).toBeDefined()
    expect(card.getByText(en.geo.competitorsCited('Render'))).toBeDefined()
    expect(card.getByText(en.geo.otherDomains(2))).toBeDefined()
    expect(card.getByText(en.geo.fixTitle)).toBeDefined()
    expect(card.getByText('Publish a guide at /docs/deploy-python-agent.')).toBeDefined()
    fireEvent.click(card.getByText(en.geo.showAnswer))
    expect(card.getByRole('link', { name: 'render.com/docs' }).getAttribute('href')).toBe(
      'https://render.com/docs',
    )
    const history = within(card.getByRole('list', { name: `${en.geo.history}: ChatGPT` }))
    const points = history.getAllByRole('listitem').map((p) => p.getAttribute('aria-label'))
    expect(points).toHaveLength(2)
    expect(points[0]).toMatch(new RegExp(`${en.geo.cited}$`))
    expect(points[1]).toMatch(new RegExp(`${en.geo.notCited}$`))
  })

  it('shows the rate, the assistants asked now, and how to add the others', async () => {
    serve(
      withGeo({
        engines: [CHATGPT],
        profile: PROFILE,
        prompts: [prompt('q1', [answer('a1')]), prompt('q2', [answer('b1', { promptId: 'q2' })])],
      }),
    )
    mount()
    const rate = within(await screen.findByRole('region', { name: en.geo.rate }))
    expect(rate.getByText('0%')).toBeDefined()
    expect(rate.getByText(en.geo.rateNote(0, 2))).toBeDefined()
    const engines = within(screen.getByRole('region', { name: en.geo.enginesTitle }))
    expect(engines.getByText('ChatGPT')).toBeDefined()
    expect(engines.getByText(en.geo.enginesMore)).toBeDefined()
    expect(engines.getByRole('link').getAttribute('href')).toBe(ACCOUNTS_DOC.geoAssistants)
  })

  it('says that Claude searches with Brave and links the form that asks Brave to read a page', async () => {
    serve(withGeo({ engines: [CHATGPT], profile: PROFILE, prompts: [] }))
    mount()
    const brave = within(await screen.findByRole('region', { name: en.geo.braveTitle }))
    expect(brave.getByText(en.geo.braveNote)).toBeDefined()
    expect(brave.getByRole('link', { name: en.geo.braveOpen }).getAttribute('href')).toBe(
      BRAVE_SUBMIT_URL,
    )
  })

  it('asks every question now, and follows the round', async () => {
    const calls = serve({
      ...withGeo({ engines: [CHATGPT], profile: PROFILE, prompts: [prompt('q1', [])] }),
      [`POST ${PATH}/run`]: { status: 202, body: { queued: true } },
    })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: en.geo.run }))
    expect(await screen.findByText(en.geo.queued)).toBeDefined()
    expect(screen.getByText(en.geo.progress(0, 1))).toBeDefined()
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({ url: `${PATH}/run`, csrf: '1' })
  })

  it('pauses a question and deletes one only after the owner confirms', async () => {
    const calls = serve({
      ...withGeo({ engines: [CHATGPT], profile: PROFILE, prompts: [prompt('q1', [])] }),
      [`PATCH ${PATH}/q1`]: { body: {} },
    })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    mount()
    const card = within(await screen.findByRole('listitem', { name: 'Question q1?' }))
    expect(card.getByText(en.geo.notAsked)).toBeDefined()
    fireEvent.click(card.getByRole('button', { name: en.geo.pause }))
    fireEvent.click(card.getByRole('button', { name: en.geo.remove }))
    fireEvent.click(card.getByRole('button', { name: en.geo.remove }))
    await waitFor(() =>
      expect(calls.filter((c) => c.method === 'PATCH').map((c) => c.body)).toEqual([
        JSON.stringify({ enabled: false }),
        JSON.stringify({ delete: true }),
      ]),
    )
    expect(confirm).toHaveBeenCalledTimes(2)
  })

  it('adds questions one per line, and the suggestions the owner chose', async () => {
    const calls = serve({
      ...withGeo({ engines: [CHATGPT], profile: PROFILE, prompts: [] }),
      [`POST ${PATH}`]: { body: [] },
      [`POST ${PATH}/suggest`]: { body: { prompts: ['Suggested one?', 'Suggested two?'] } },
    })
    mount()
    expect(await screen.findByText(en.geo.noPrompts)).toBeDefined()
    fireEvent.change(screen.getByLabelText(en.geo.addLabel), {
      target: { value: ' First question?\n\nSecond question? ' },
    })
    fireEvent.click(screen.getByRole('button', { name: en.geo.addButton }))
    await waitFor(() =>
      expect(calls.find((c) => c.url === PATH && c.method === 'POST')?.body).toBe(
        JSON.stringify({ prompts: ['First question?', 'Second question?'] }),
      ),
    )
    fireEvent.click(screen.getByRole('button', { name: en.geo.suggest }))
    const add = await screen.findByRole('button', { name: en.geo.addChosen(0) })
    expect(add.hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getByLabelText('Suggested two?'))
    fireEvent.click(screen.getByRole('button', { name: en.geo.addChosen(1) }))
    await waitFor(() =>
      expect(
        calls.filter((c) => c.url === PATH && c.method === 'POST').map((c) => c.body),
      ).toContain(JSON.stringify({ prompts: ['Suggested two?'] })),
    )
  })

  it('says why there are no suggestions', async () => {
    serve({
      ...withGeo({ engines: [CHATGPT], profile: PROFILE, prompts: [] }),
      [`POST ${PATH}/suggest`]: {
        status: 409,
        body: { error: 'unavailable', message: 'Write the strategy documents first' },
      },
    })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: en.geo.suggest }))
    expect(await screen.findByText('Write the strategy documents first')).toBeDefined()
  })

  it('edits the brand terms and the competitors with their domains', async () => {
    const calls = serve({
      ...withGeo({ engines: [CHATGPT], profile: PROFILE, prompts: [] }),
      [`PUT ${PATH}`]: { body: PROFILE },
    })
    mount()
    const brand = within(await screen.findByRole('region', { name: en.geo.profile }))
    expect(brand.getByText('render.com')).toBeDefined()
    fireEvent.click(brand.getByRole('button', { name: en.geo.editProfile }))
    fireEvent.change(brand.getByLabelText(en.geo.brandTerms), {
      target: { value: 'LoopScale\nloopscale.com\n' },
    })
    fireEvent.click(brand.getByRole('button', { name: en.geo.addCompetitor }))
    const names = brand.getAllByLabelText(en.geo.competitorName)
    const domains = brand.getAllByLabelText(en.geo.competitorDomain)
    fireEvent.change(names[1]!, { target: { value: 'Fly' } })
    fireEvent.change(domains[1]!, { target: { value: 'fly.io' } })
    fireEvent.click(brand.getByRole('button', { name: en.geo.removeCompetitor('Render') }))
    fireEvent.click(brand.getByRole('button', { name: en.geo.save }))
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PUT')?.body).toBe(
        JSON.stringify({
          brandTerms: ['LoopScale', 'loopscale.com'],
          competitors: [{ name: 'Fly', domain: 'fly.io' }],
        }),
      ),
    )
  })

  it('says when an assistant could not be asked', async () => {
    serve(
      withGeo({
        engines: [CHATGPT],
        profile: null,
        prompts: [
          prompt('q1', [answer('a1', { error: 'ChatGPT answered 401', domainCited: null })]),
        ],
      }),
    )
    mount()
    const card = within(await screen.findByRole('listitem', { name: 'Question q1?' }))
    expect(card.getByText(en.geo.failedAnswer)).toBeDefined()
    expect(card.getByText('ChatGPT answered 401')).toBeDefined()
    expect(screen.getByText(en.geo.profileNone)).toBeDefined()
    expect(screen.getByText(en.geo.noRate)).toBeDefined()
  })
})
