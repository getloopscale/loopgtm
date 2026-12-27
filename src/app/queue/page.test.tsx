// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { BRAVE_SUBMIT_URL } from '../../shared/brave'
import type { DraftStatus, DraftView, QueueEntry } from '../../shared/panel'
import { STORY } from '../../server/story/story-fixture'
import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'
import { en } from '../lib/copy/en'

import QueuePage, { groupQueue } from './page'

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

const draft = (id: string, status: DraftStatus, over: Partial<DraftView> = {}): DraftView => ({
  id,
  projectId: 'p1',
  agent: 'x',
  channel: 'x',
  title: null,
  body: `Body of ${id}`,
  media: [],
  rationale: null,
  status,
  version: 1,
  scheduledFor: null,
  approvedBy: null,
  skipReason: null,
  publishAttempts: 0,
  externalUrl: null,
  error: null,
  createdAt: '2026-12-03T09:00:00Z',
  decidedAt: null,
  publishedAt: null,
  ...over,
})
const entry = (d: DraftView): QueueEntry => ({ draft: d, projectName: 'LoopScale' })

const WAITING = entry(
  draft('w1', 'draft', {
    body: 'Agents need a home.',
    rationale: 'The pricing page changed this week.',
    media: [{ url: 'https://img.test/a.png', alt: 'The pricing table' }],
    scheduledFor: '2026-12-05T12:00:00Z',
  }),
)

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

const mount = () =>
  render(
    <MemoryRouter>
      <CopyProvider>
        <QueuePage />
      </CopyProvider>
    </MemoryRouter>,
  )

const section = (name: string) => screen.findByRole('region', { name })

describe('the parts of the queue', () => {
  it('puts waiting cards apart from failed ones and from decided ones, a possible publish first', () => {
    const groups = groupQueue([
      entry(draft('a', 'draft')),
      entry(draft('b', 'failed')),
      entry(draft('c', 'published')),
      entry(draft('d', 'needs_check')),
      entry(draft('e', 'skipped')),
      entry(draft('f', 'scheduled')),
    ])
    expect(groups.waiting.map((e) => e.draft.id)).toEqual(['a'])
    expect(groups.attention.map((e) => e.draft.id)).toEqual(['d', 'b'])
    expect(groups.decided.map((e) => e.draft.id)).toEqual(['c', 'e', 'f'])
  })
})

describe('the queue page', () => {
  it('shows the story of a card, and says when it offers nothing', async () => {
    serve({ 'GET /api/queue': { body: [{ ...WAITING, story: STORY }] } })
    mount()
    const waiting = await section(en.queue.waiting)
    const story = await within(waiting).findByLabelText(en.queue.story.label)
    for (const text of [STORY.reader, STORY.pain, STORY.turn, STORY.proof, STORY.source]) {
      expect(within(story).getByText(text)).toBeDefined()
    }
    expect(within(story).getByText(en.queue.story.noOffer)).toBeDefined()
  })

  it('says honestly that no agent writes drafts yet', async () => {
    serve({ 'GET /api/queue': { body: [] } })
    mount()
    const waiting = await section(en.queue.waiting)
    expect(within(waiting).getByText(en.queue.none)).toBeDefined()
    expect(within(waiting).getByText(en.queue.noAgents)).toBeDefined()
    expect(within(await section(en.queue.decided)).getByText(en.queue.noneDecided)).toBeDefined()
    expect(screen.queryByRole('region', { name: en.queue.attention })).toBeNull()
  })

  it('shows a waiting card with its channel, agent, text, images and why it was written', async () => {
    serve({ 'GET /api/queue': { body: [WAITING] } })
    mount()
    const card = within(await section(en.queue.waiting))
    expect(card.getByText('X')).toBeDefined()
    expect(card.getByText(en.draftStatus.draft)).toBeDefined()
    expect(card.getByText('Agents need a home.')).toBeDefined()
    for (const fact of ['LoopScale', 'x', /^Written /]) {
      expect(card.getByText(fact)).toBeDefined()
    }
    expect(card.getByText(new RegExp(en.queue.scheduledFor))).toBeDefined()
    expect(card.getByRole('img', { name: 'The pricing table' }).getAttribute('src')).toBe(
      'https://img.test/a.png',
    )
    expect(card.getByText('The pricing page changed this week.')).toBeDefined()
  })

  it('shows the first comment a LinkedIn post will get, so it is approved with the post', async () => {
    const linkedin: QueueEntry = {
      ...entry(draft('l1', 'draft', { channel: 'linkedin', body: 'Cortamos o deploy.' })),
      firstComment: 'https://acme.dev/blog/deploys/',
    }
    serve({ 'GET /api/queue': { body: [linkedin] } })
    mount()
    const card = within(await section(en.queue.waiting))
    const line = card.getByText(en.queue.firstComment, { exact: false }).closest('p')
    expect(line?.textContent).toBe(`${en.queue.firstComment}: https://acme.dev/blog/deploys/`)
  })

  it('links the post on X a reply answers', async () => {
    const reply: QueueEntry = {
      ...entry(
        draft('r1', 'draft', {
          channel: 'x-reply',
          title: 'Reply to @someone',
          body: 'Same here.',
        }),
      ),
      replyTo: 'https://x.com/someone/status/100',
    }
    serve({ 'GET /api/queue': { body: [reply] } })
    mount()
    const card = within(await section(en.queue.waiting))
    expect(
      card.getByRole('link', { name: 'https://x.com/someone/status/100' }).getAttribute('href'),
    ).toBe('https://x.com/someone/status/100')
    expect(card.getByText(en.queue.replyTo, { exact: false })).toBeDefined()
  })

  it('plays the video a LinkedIn post carries, so the owner approves what will be posted', async () => {
    const url =
      '/api/projects/00000000-0000-4000-8000-0000000000bb/videos/00000000-0000-4000-8000-0000000000aa?ratio=1:1'
    const linkedin = entry(
      draft('v1', 'draft', {
        channel: 'linkedin',
        body: 'Veja o time.',
        media: [{ url, alt: 'Demo of the team' }],
      }),
    )
    serve({ 'GET /api/queue': { body: [linkedin] } })
    const { container } = mount()
    await section(en.queue.waiting)
    const video = container.querySelector('video')
    expect(video?.getAttribute('src')).toBe(url)
    expect(video?.getAttribute('aria-label')).toBe('Demo of the team')
    expect(container.querySelector(`img[src="${url}"]`)).toBeNull()
  })

  it('shows a brand proposal with swatches, before and after images, and no Edit', async () => {
    const proposal: QueueEntry = {
      ...entry(
        draft('k1', 'draft', {
          agent: 'pixel',
          channel: 'brand',
          title: 'Brand kit version 2',
          body: 'Accent (light): #556B00 → #2C5E99',
          rationale: 'The owner asked for blue',
        }),
      ),
      brand: {
        version: 2,
        baseVersion: 1,
        state: 'proposed',
        changes: [{ label: 'Accent (light)', before: '#556B00', after: '#2C5E99', color: true }],
        before: { cover: '/api/images/c1', figure: '/api/images/f1', videoFrame: '/api/images/v1' },
        after: {
          cover: '/api/images/c2',
          figure: '/api/images/f2',
          videoFrame: null,
          videoFrameError: 'The render service at http://renderer:8090 is unreachable',
        },
      },
    }
    serve({ 'GET /api/queue': { body: [proposal] } })
    mount()
    const card = within(await section(en.queue.waiting))
    expect(card.getByText('Brand kit')).toBeDefined()
    const changes = within(card.getByRole('list', { name: en.queue.brand.changes }))
    expect(changes.getByText('Accent (light)')).toBeDefined()
    expect(changes.getByText('#556B00')).toBeDefined()
    expect(changes.getByText('#2C5E99')).toBeDefined()
    const image = (name: string) => card.getByRole('img', { name }).getAttribute('src')
    expect(image(`${en.queue.brand.before}: ${en.queue.brand.cover}`)).toBe('/api/images/c1')
    expect(image(`${en.queue.brand.after}: ${en.queue.brand.cover}`)).toBe('/api/images/c2')
    expect(image(`${en.queue.brand.before}: ${en.queue.brand.figure}`)).toBe('/api/images/f1')
    expect(image(`${en.queue.brand.after}: ${en.queue.brand.figure}`)).toBe('/api/images/f2')
    expect(image(`${en.queue.brand.before}: ${en.queue.brand.videoFrame}`)).toBe('/api/images/v1')
    expect(card.getByText(en.queue.brand.frameUnavailable)).toBeDefined()
    expect(
      card.getByText('The render service at http://renderer:8090 is unreachable'),
    ).toBeDefined()
    expect(card.getByRole('button', { name: en.queue.approve })).toBeDefined()
    expect(card.getByRole('button', { name: en.queue.skip })).toBeDefined()
    expect(card.queryByRole('button', { name: en.queue.edit })).toBeNull()
  })

  it('shows a meeting action with its owner, measure and meeting link, and no Edit', async () => {
    const action = {
      ...entry(
        draft('m1', 'draft', {
          agent: 'atlas',
          channel: 'meeting',
          title: 'Run an SEO audit of the pricing page',
          body: 'Owner: @atlas',
          rationale: 'From the weekly diagnosis meeting led by @gauge',
        }),
      ),
      meeting: {
        meetingId: 'mt1',
        agenda: 'weekly-diagnosis' as const,
        convener: 'gauge',
        owner: 'atlas',
        metricLabel: 'latest visits',
        baselineText: '49',
        targetText: '60',
        deadlineDays: 14,
        ice: 7.3,
        state: 'proposed' as const,
      },
    }
    serve({ 'GET /api/queue': { body: [action] } })
    mount()
    const card = within(await section(en.queue.waiting))
    expect(card.getByText(en.channels.meeting!)).toBeDefined()
    expect(card.getByText(en.queue.meeting.measure('latest visits', '49', '60', 14))).toBeDefined()
    expect(card.getByText('@atlas')).toBeDefined()
    expect(card.getByRole('link', { name: en.queue.meeting.open }).getAttribute('href')).toBe(
      '/meetings?project=p1&meeting=mt1',
    )
    expect(card.getByText(en.queue.meeting.approveNote)).toBeDefined()
    expect(card.getByRole('button', { name: en.queue.approve })).toBeDefined()
    expect(card.queryByRole('button', { name: en.queue.edit })).toBeNull()
  })

  it('renders a waiting blog article as Markdown, with headings and citation links', async () => {
    const article = entry(
      draft('b1', 'draft', {
        agent: 'writer',
        channel: 'blog',
        title: 'Late invoices',
        body: '## The short answer\n\nSend a reminder [[1]](https://acme.test/reminders).',
      }),
    )
    serve({ 'GET /api/queue': { body: [article] } })
    mount()
    const card = within(await section(en.queue.waiting))
    expect(await card.findByRole('heading', { name: 'The short answer' })).toBeDefined()
    expect(card.getByRole('link', { name: '[1]' }).getAttribute('href')).toBe(
      'https://acme.test/reminders',
    )
    expect(card.queryByText(/## The short answer/)).toBeNull()
  })

  it('keeps an X post as plain text, without reading it as Markdown', async () => {
    const post = entry(draft('x1', 'draft', { body: '## not a heading on X' }))
    serve({ 'GET /api/queue': { body: [post] } })
    mount()
    const card = within(await section(en.queue.waiting))
    expect(card.getByText('## not a heading on X')).toBeDefined()
    expect(card.queryByRole('heading', { name: 'not a heading on X' })).toBeNull()
  })

  it('renders a decided blog article as Markdown in its summary', async () => {
    const article = entry(
      draft('b2', 'published', {
        agent: 'writer',
        channel: 'blog',
        body: '## Pricing\n\nFree for three clients [[2]](https://acme.test/pricing).',
        publishedAt: '2026-12-03T10:00:00Z',
      }),
    )
    serve({ 'GET /api/queue': { body: [article] } })
    mount()
    const decided = within(await section(en.queue.decided))
    expect((await decided.findByRole('link', { name: '[2]' })).getAttribute('href')).toBe(
      'https://acme.test/pricing',
    )
    expect(decided.queryByText(/## Pricing/)).toBeNull()
  })

  it('approves a card with the CSRF header and reads the queue again', async () => {
    const calls = serve({
      'GET /api/queue': { body: [WAITING] },
      'POST /api/queue/w1': { body: { ...WAITING.draft, status: 'scheduled' } },
    })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: en.queue.approve }))
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST')).toEqual({
        url: '/api/queue/w1',
        method: 'POST',
        body: JSON.stringify({ action: 'approve' }),
        csrf: '1',
      }),
    )
    await waitFor(() =>
      expect(calls.filter((c) => c.url === '/api/queue' && c.method === 'GET')).toHaveLength(2),
    )
  })

  it('edits the text in place and saves it', async () => {
    const calls = serve({
      'GET /api/queue': { body: [WAITING] },
      'POST /api/queue/w1': { body: WAITING.draft },
    })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: en.queue.edit }))
    const box = screen.getByLabelText(en.queue.editor) as HTMLTextAreaElement
    expect(box.value).toBe('Agents need a home.')
    const save = screen.getByRole('button', { name: en.queue.save })
    expect(save.hasAttribute('disabled')).toBe(true)
    fireEvent.change(box, { target: { value: 'Your agent needs a home.' } })
    fireEvent.click(save)
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST')).toMatchObject({
        body: JSON.stringify({ action: 'edit', body: 'Your agent needs a home.' }),
        csrf: '1',
      }),
    )
  })

  it('says while typing what no longer fits the channel, and holds the save until it does', async () => {
    serve({ 'GET /api/queue': { body: [WAITING] } })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: en.queue.edit }))
    const box = screen.getByLabelText(en.queue.editor)
    fireEvent.change(box, { target: { value: 'a'.repeat(281) } })
    expect(
      screen.getByText('Post 1 of the X thread has 281 of 280 characters, as X counts them'),
    ).toBeDefined()
    expect(screen.getByRole('button', { name: en.queue.save }).hasAttribute('disabled')).toBe(true)
    fireEvent.change(box, { target: { value: 'a'.repeat(280) } })
    expect(screen.queryByText(/as X counts them/)).toBeNull()
    expect(screen.getByRole('button', { name: en.queue.save }).hasAttribute('disabled')).toBe(false)
  })

  it('shows the reason the server refused an edit, without claiming the card changed', async () => {
    serve({
      'GET /api/queue': { body: [WAITING] },
      'POST /api/queue/w1': {
        status: 422,
        body: { error: 'invalid', message: 'The edit does not fit x: too long' },
      },
    })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: en.queue.edit }))
    fireEvent.change(screen.getByLabelText(en.queue.editor), { target: { value: 'Short' } })
    fireEvent.click(screen.getByRole('button', { name: en.queue.save }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('The edit does not fit x: too long')
  })

  it('skips a card only with a reason', async () => {
    const calls = serve({
      'GET /api/queue': { body: [WAITING] },
      'POST /api/queue/w1': { body: { ...WAITING.draft, status: 'skipped' } },
    })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: en.queue.skip }))
    const confirm = screen.getByRole('button', { name: en.queue.confirmSkip })
    expect(confirm.hasAttribute('disabled')).toBe(true)
    fireEvent.change(screen.getByLabelText(en.queue.skipReason), { target: { value: '   ' } })
    expect(confirm.hasAttribute('disabled')).toBe(true)
    fireEvent.change(screen.getByLabelText(en.queue.skipReason), {
      target: { value: ' Wrong tone ' },
    })
    fireEvent.click(confirm)
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST')?.body).toBe(
        JSON.stringify({ action: 'skip', reason: 'Wrong tone' }),
      ),
    )
  })

  it('says why a decision was refused when the card changed meanwhile', async () => {
    serve({
      'GET /api/queue': { body: [WAITING] },
      'POST /api/queue/w1': {
        status: 409,
        body: { error: 'conflict', message: 'The card is approved, not waiting for a decision' },
      },
    })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: en.queue.approve }))
    expect((await screen.findByRole('alert')).textContent).toBe(
      `${en.queue.conflict}: The card is approved, not waiting for a decision`,
    )
  })

  it('puts a card that may have been published first, with the warning to check the channel', async () => {
    serve({
      'GET /api/queue': {
        body: [
          entry(draft('f1', 'failed', { error: 'No publisher for the x channel yet' })),
          entry(
            draft('n1', 'needs_check', {
              error: 'The connection dropped after the request',
              publishAttempts: 1,
              approvedBy: 'owner',
            }),
          ),
        ],
      },
    })
    mount()
    const attention = within(await section(en.queue.attention))
    const items = attention.getAllByRole('listitem')
    expect(within(items[0]!).getByText(en.queue.needsCheckTitle)).toBeDefined()
    expect(within(items[0]!).getByText(en.queue.needsCheckBody)).toBeDefined()
    expect(within(items[0]!).getByText(en.queue.byOwner)).toBeDefined()
    expect(within(items[1]!).getByText(en.queue.failedTitle)).toBeDefined()
    expect(within(items[1]!).getByText('No publisher for the x channel yet')).toBeDefined()
    expect(screen.queryByRole('button', { name: en.queue.approve })).toBeNull()
  })

  it('records that a post in doubt went out, with its address', async () => {
    const unsure = entry(draft('n1', 'needs_check', { approvedBy: 'owner', publishAttempts: 1 }))
    const calls = serve({
      'GET /api/queue': { body: [unsure] },
      'POST /api/queue/n1': { body: { ...unsure.draft, status: 'published' } },
    })
    mount()
    const card = within(await section(en.queue.attention))
    fireEvent.change(card.getByLabelText(en.queue.postAddress), {
      target: { value: 'https://x.com/getloopscale/status/1' },
    })
    fireEvent.click(card.getByRole('button', { name: en.queue.wentOut }))
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST')).toMatchObject({
        url: '/api/queue/n1',
        body: JSON.stringify({
          action: 'confirm-published',
          url: 'https://x.com/getloopscale/status/1',
        }),
      }),
    )
  })

  it('sends a post in doubt again once the owner says it did not go out', async () => {
    const unsure = entry(draft('n1', 'needs_check', { approvedBy: 'owner', publishAttempts: 1 }))
    const calls = serve({
      'GET /api/queue': { body: [unsure] },
      'POST /api/queue/n1': { body: { ...unsure.draft, status: 'approved', version: 2 } },
    })
    mount()
    const card = within(await section(en.queue.attention))
    expect(card.getByRole('button', { name: en.queue.wentOut }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(card.getByRole('button', { name: en.queue.didNotGoOut }))
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST')).toMatchObject({
        url: '/api/queue/n1',
        body: JSON.stringify({ action: 'confirm-not-published' }),
      }),
    )
  })

  it('sends a failed post again when the owner asks', async () => {
    const failed = entry(draft('f1', 'failed', { approvedBy: 'owner', error: 'No compose box' }))
    const calls = serve({
      'GET /api/queue': { body: [failed] },
      'POST /api/queue/f1': { body: { ...failed.draft, status: 'approved', version: 2 } },
    })
    mount()
    const card = within(await section(en.queue.attention))
    fireEvent.click(card.getByRole('button', { name: en.queue.tryAgain }))
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST')).toMatchObject({
        url: '/api/queue/f1',
        body: JSON.stringify({ action: 'try-again' }),
      }),
    )
  })

  it('shows who approved each decided card, the skip reason, and the link to what went out', async () => {
    serve({
      'GET /api/queue': {
        body: [
          entry(
            draft('p1', 'published', {
              approvedBy: 'automation:rule-7',
              externalUrl: 'https://x.com/loopscale/status/1',
              publishedAt: '2026-12-03T10:00:00Z',
            }),
          ),
          entry(
            draft('s1', 'scheduled', { approvedBy: 'owner', decidedAt: '2026-12-03T09:30:00Z' }),
          ),
          entry(draft('k1', 'skipped', { skipReason: 'Off topic', approvedBy: null })),
        ],
      },
    })
    mount()
    const decided = within(await section(en.queue.decided))
    expect(decided.getByText(en.queue.byAutomation('rule-7'))).toBeDefined()
    expect(decided.getByRole('link', { name: en.queue.openPost }).getAttribute('href')).toBe(
      'https://x.com/loopscale/status/1',
    )
    expect(decided.getByText(en.queue.byOwner)).toBeDefined()
    expect(decided.getByText('Off topic')).toBeDefined()
  })

  it('asks to send a published article to Brave Search, with its address in each language', async () => {
    serve({
      'GET /api/queue': {
        body: [
          {
            ...entry(
              draft('b1', 'published', {
                channel: 'blog',
                externalUrl: 'https://github.com/getloopscale/website/pull/7',
                publishedAt: '2026-12-04T10:00:00Z',
              }),
            ),
            articleUrls: [
              'https://www.getloopscale.com/blog/a/',
              'https://www.getloopscale.com/pt-br/blog/a/',
            ],
          },
        ],
      },
    })
    mount()
    const decided = within(await section(en.queue.decided))
    expect(decided.getByText(en.queue.brave.lede)).toBeDefined()
    expect(decided.getByText('https://www.getloopscale.com/blog/a/')).toBeDefined()
    expect(decided.getByText('https://www.getloopscale.com/pt-br/blog/a/')).toBeDefined()
    expect(decided.getByRole('link', { name: en.queue.brave.open }).getAttribute('href')).toBe(
      BRAVE_SUBMIT_URL,
    )
  })

  it('asks nothing of Brave for a post that is not a blog article', async () => {
    serve({
      'GET /api/queue': {
        body: [
          entry(
            draft('p1', 'published', {
              externalUrl: 'https://x.com/loopscale/status/1',
              publishedAt: '2026-12-03T10:00:00Z',
            }),
          ),
        ],
      },
    })
    mount()
    const decided = within(await section(en.queue.decided))
    expect(decided.queryByText(en.queue.brave.lede)).toBeNull()
  })

  it('says the queue could not be read, instead of waiting for ever', async () => {
    serve({})
    mount()
    expect(await screen.findByText(en.queue.loadError)).toBeDefined()
  })
})
