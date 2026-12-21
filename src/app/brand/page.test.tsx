// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { contrast, type BrandKit, type BrandVersionView, type BrandView } from '../../shared/brand'
import type { ProjectView } from '../../shared/panel'
import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'
import { en } from '../lib/copy/en'

import BrandPage from './page'

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const PROJECT: ProjectView = {
  id: 'p1',
  name: 'LoopScale',
  siteUrl: 'https://www.getloopscale.com/',
  language: 'en',
  linkedinLanguage: null,
  linkedinPage: null,
  linkedinArticleSummaries: true,
  role: 'owner',
  team: true,
  createdAt: '2026-12-02T00:00:00Z',
}
const BRAND = '/api/projects/p1/brand'
const SANS = '11111111-1111-4111-8111-111111111111'
const MONO = '22222222-2222-4222-8222-222222222222'
const LOGO_LIGHT = '33333333-3333-4333-8333-333333333333'
const LOGO_DARK = '44444444-4444-4444-8444-444444444444'

const KIT: BrandKit = {
  schemaVersion: 1,
  colors: {
    light: {
      background: '#F4F3EF',
      surface: '#FBFAF7',
      line: '#DCDAD3',
      text: '#16191A',
      textMuted: '#5A615F',
      accent: '#556B00',
      accentFill: '#C4E34F',
      onAccent: '#111415',
      accentMark: '#688508',
    },
    dark: {
      background: '#111415',
      surface: '#181C1D',
      line: '#2A3032',
      text: '#E7E6E0',
      textMuted: '#9BA29F',
      accent: '#C4E34F',
      accentFill: '#C4E34F',
      onAccent: '#111415',
      accentMark: '#C4E34F',
    },
  },
  fonts: {
    sans: {
      family: 'Hanken Grotesk',
      files: [{ assetId: SANS, format: 'woff2', weight: '100 900', style: 'normal' }],
      licence: 'OFL-1.1',
      fallback: 'ui-sans-serif, system-ui, sans-serif',
    },
    mono: {
      family: 'Mystery Mono',
      files: [{ assetId: MONO, format: 'woff2', weight: '400', style: 'normal' }],
      licence: 'unknown',
      fallback: 'ui-monospace, monospace',
    },
  },
  logos: { onLight: LOGO_LIGHT, onDark: LOGO_DARK },
  cover: { background: '#E4E1D8', topicColors: { security: '#D9D6CD' } },
  symbols: [
    {
      name: 'deploy',
      meaning: 'shipping, deploys, going online',
      alt: 'A hand-drawn arrow rising out of an open box',
      seed: 1,
      shapes: [{ kind: 'line', x1: 200, y1: 275, x2: 200, y2: 85 }],
    },
  ],
  imagery: {
    banned: ['robots', 'padlocks on shields'],
    rules: ['The accent is the only colour inside a symbol.'],
  },
  motion: { rules: ['Motion is CSS only and stays still under reduced motion.'] },
}

const version = (over: Partial<BrandVersionView>): BrandVersionView => ({
  id: 'v1',
  number: 1,
  state: 'superseded',
  origin: 'import',
  summary: 'Imported from ../website',
  author: 'import',
  baseVersionId: null,
  restoredFromId: null,
  createdAt: '2026-12-10T10:00:00Z',
  activatedAt: '2026-12-10T10:00:00Z',
  ...over,
})
const V1 = version({})
const V2 = version({
  id: 'v2',
  number: 2,
  state: 'active',
  origin: 'proposal',
  summary: 'Banned brains',
  author: 'bot:pixel',
})
const TWO_VERSIONS: BrandView = { active: { ...V2, kit: KIT }, versions: [V2, V1] }
const RESTORED: BrandView = {
  active: {
    ...version({
      id: 'v3',
      number: 3,
      state: 'active',
      origin: 'restore',
      summary: 'Restored version 1',
    }),
    restoredFromId: 'v1',
    kit: KIT,
  },
  versions: [
    version({
      id: 'v3',
      number: 3,
      state: 'active',
      origin: 'restore',
      summary: 'Restored version 1',
    }),
    { ...V2, state: 'superseded' },
    V1,
  ],
}

type Call = { url: string; method: string; body?: unknown }
type Answer = { status?: number; body: unknown }

/** Answers the routes the page reads, and records every call. A route may answer differently each time. */
function serve(routes: Record<string, Answer | (() => Answer)>) {
  const calls: Call[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET'
      calls.push({
        url,
        method,
        ...(typeof init.body === 'string' ? { body: JSON.parse(init.body) as unknown } : {}),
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
    <MemoryRouter initialEntries={['/brand']}>
      <CopyProvider>
        <BrandPage />
      </CopyProvider>
    </MemoryRouter>,
  )

const section = async (name: string) => screen.findByRole('region', { name })

describe('the brand page', () => {
  it('shows every swatch of both palettes with its hex value', async () => {
    serve({ 'GET /api/projects': { body: [PROJECT] }, [`GET ${BRAND}`]: { body: TWO_VERSIONS } })
    mount()
    const colours = await section(en.brand.colors)
    for (const mode of ['light', 'dark'] as const) {
      const palette = within(colours).getByRole('list', { name: en.brand.modes[mode] })
      for (const [role, hex] of Object.entries(KIT.colors[mode])) {
        const label = en.brand.roles[role as keyof typeof en.brand.roles]
        const item = within(palette).getByText(label).closest('li')
        expect(item?.textContent, `${mode} ${role}`).toContain(hex)
      }
    }
  })

  it('shows the contrast ratio of each pair the kit must keep apart', async () => {
    serve({ 'GET /api/projects': { body: [PROJECT] }, [`GET ${BRAND}`]: { body: TWO_VERSIONS } })
    mount()
    const colours = await section(en.brand.colors)
    const ratio = Math.floor(contrast('#16191A', '#F4F3EF') * 10) / 10
    expect(within(colours).getAllByText(new RegExp(`^${ratio}:1`)).length).toBeGreaterThan(0)
  })

  it('declares each font file through the asset route and shows a specimen', async () => {
    serve({ 'GET /api/projects': { body: [PROJECT] }, [`GET ${BRAND}`]: { body: TWO_VERSIONS } })
    const { container } = mount()
    await section(en.brand.fonts)
    const css = Array.from(container.querySelectorAll('style'))
      .map((s) => s.textContent)
      .join('\n')
    expect(css).toContain(`url('/api/brand-assets/${SANS}') format('woff2')`)
    expect(css).toContain('font-weight: 100 900')
    expect(screen.getByText('Hanken Grotesk')).toBeDefined()
  })

  it('draws a font whose licence is unknown with its fallback, and says so', async () => {
    serve({ 'GET /api/projects': { body: [PROJECT] }, [`GET ${BRAND}`]: { body: TWO_VERSIONS } })
    const { container } = mount()
    await section(en.brand.fonts)
    const css = Array.from(container.querySelectorAll('style'))
      .map((s) => s.textContent)
      .join('\n')
    expect(css).not.toContain(MONO)
    expect(screen.getByText(en.brand.licenceUnknown)).toBeDefined()
  })

  it('shows each logo on a tile of its own mode', async () => {
    serve({ 'GET /api/projects': { body: [PROJECT] }, [`GET ${BRAND}`]: { body: TWO_VERSIONS } })
    mount()
    const logos = await section(en.brand.logos)
    expect(within(logos).getByAltText(en.brand.logoOn.light).getAttribute('src')).toBe(
      `/api/brand-assets/${LOGO_LIGHT}`,
    )
    expect(within(logos).getByAltText(en.brand.logoOn.dark).getAttribute('src')).toBe(
      `/api/brand-assets/${LOGO_DARK}`,
    )
  })

  it('shows the symbols as images from the symbol route', async () => {
    serve({ 'GET /api/projects': { body: [PROJECT] }, [`GET ${BRAND}`]: { body: TWO_VERSIONS } })
    mount()
    const symbols = await section(en.brand.symbols)
    const img = within(symbols).getByAltText(KIT.symbols[0]!.alt)
    expect(img.getAttribute('src')).toBe('/api/projects/p1/brand/symbols/deploy.svg')
  })

  it('lists the banned imagery and the imagery and motion rules', async () => {
    serve({ 'GET /api/projects': { body: [PROJECT] }, [`GET ${BRAND}`]: { body: TWO_VERSIONS } })
    mount()
    const imagery = await section(en.brand.imagery)
    for (const text of [...KIT.imagery.banned, ...KIT.imagery.rules, ...KIT.motion.rules]) {
      expect(within(imagery).getByText(text)).toBeDefined()
    }
  })

  it('says videos use the light palette when the kit does not choose', async () => {
    serve({ 'GET /api/projects': { body: [PROJECT] }, [`GET ${BRAND}`]: { body: TWO_VERSIONS } })
    mount()
    const imagery = await section(en.brand.imagery)
    expect(within(imagery).getByText(en.brand.videoLight)).toBeDefined()
  })

  it('says previews come with proposals instead of showing any', async () => {
    serve({ 'GET /api/projects': { body: [PROJECT] }, [`GET ${BRAND}`]: { body: TWO_VERSIONS } })
    mount()
    expect(await screen.findByText(en.brand.previewsLater)).toBeDefined()
  })

  it('says how the kit will come when the project has none, with no button', async () => {
    serve({
      'GET /api/projects': { body: [PROJECT] },
      [`GET ${BRAND}`]: { body: { active: null, versions: [] } },
    })
    mount()
    expect(await screen.findByText(en.brand.empty)).toBeDefined()
    expect(screen.queryByRole('button', { name: en.brand.restore })).toBeNull()
  })

  it('restores an old version as N+1 and shows it as the active one', async () => {
    let restored = false
    const calls = serve({
      'GET /api/projects': { body: [PROJECT] },
      [`GET ${BRAND}`]: () => ({ body: restored ? RESTORED : TWO_VERSIONS }),
      [`POST ${BRAND}/versions/v1/restore`]: () => {
        restored = true
        return { body: RESTORED }
      },
    })
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    mount()
    const history = await section(en.brand.history)
    await within(history).findByText(en.brand.version(2))
    const buttons = within(history).getAllByRole('button', { name: en.brand.restore })
    expect(buttons).toHaveLength(1)
    fireEvent.click(buttons[0]!)
    await waitFor(() =>
      expect(within(history).getByText(en.brand.version(3)).closest('li')?.textContent).toContain(
        en.brand.state.active,
      ),
    )
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.url)).toEqual([
      `${BRAND}/versions/v1/restore`,
    ])
    expect(within(history).getByText(en.brand.version(2)).closest('li')?.textContent).toContain(
      en.brand.state.superseded,
    )
  })

  it('offers no restore to someone who may only view the project', async () => {
    serve({
      'GET /api/projects': { body: [{ ...PROJECT, role: 'viewer' }] },
      [`GET ${BRAND}`]: { body: TWO_VERSIONS },
    })
    mount()
    const history = await section(en.brand.history)
    await within(history).findByText(en.brand.version(2))
    expect(within(history).queryByRole('button', { name: en.brand.restore })).toBeNull()
  })

  it('generates the kit from the site when an editor presses the button, and says so', async () => {
    const calls = serve({
      'GET /api/projects': { body: [PROJECT] },
      [`GET ${BRAND}`]: { body: { active: null, versions: [] } },
      [`POST ${BRAND}/generate`]: { status: 202, body: { queued: true } },
    })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: en.brand.generate }))
    expect(await screen.findByText(en.brand.generateQueued)).toBeDefined()
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.url)).toEqual([
      `${BRAND}/generate`,
    ])
  })

  it('offers no generate button to someone who may only view the project', async () => {
    serve({
      'GET /api/projects': { body: [{ ...PROJECT, role: 'viewer' }] },
      [`GET ${BRAND}`]: { body: { active: null, versions: [] } },
    })
    mount()
    await screen.findByText(en.brand.empty)
    expect(screen.queryByRole('button', { name: en.brand.generate })).toBeNull()
  })

  it('lists a proposed version in the history with its state', async () => {
    const proposed = version({ id: 'v3', number: 3, state: 'proposed', origin: 'site' })
    serve({
      'GET /api/projects': { body: [PROJECT] },
      [`GET ${BRAND}`]: {
        body: { ...TWO_VERSIONS, versions: [proposed, ...TWO_VERSIONS.versions] },
      },
    })
    mount()
    const history = await section(en.brand.history)
    const row = (await within(history).findByText(en.brand.version(3))).closest('li')
    expect(row?.textContent).toContain(en.brand.state.proposed)
    expect(row?.textContent).toContain(en.brand.origin.site)
  })

  it('offers an upload in the type and logo sections to an editor', async () => {
    serve({
      'GET /api/projects': { body: [{ ...PROJECT, role: 'editor' }] },
      [`GET ${BRAND}`]: { body: TWO_VERSIONS },
    })
    mount()
    for (const name of [en.brand.fonts, en.brand.logos]) {
      const region = await section(name)
      expect(within(region).getByRole('button', { name: en.brand.upload }), name).toBeDefined()
      expect(within(region).getByLabelText(en.brand.file), name).toBeDefined()
    }
  })

  it('offers no upload to someone who may only view the project', async () => {
    serve({
      'GET /api/projects': { body: [{ ...PROJECT, role: 'viewer' }] },
      [`GET ${BRAND}`]: { body: TWO_VERSIONS },
    })
    mount()
    for (const name of [en.brand.fonts, en.brand.logos]) {
      const region = await section(name)
      expect(within(region).queryByRole('button', { name: en.brand.upload }), name).toBeNull()
      expect(within(region).queryByLabelText(en.brand.file), name).toBeNull()
    }
  })

  it('uploads a logo for the chosen mode and shows the new version in the history', async () => {
    const uploaded = version({ id: 'v3', number: 3, state: 'active', origin: 'upload' })
    const AFTER: BrandView = {
      active: { ...uploaded, kit: KIT },
      versions: [uploaded, { ...V2, state: 'superseded' }, V1],
    }
    let done = false
    const calls = serve({
      'GET /api/projects': { body: [{ ...PROJECT, role: 'editor' }] },
      [`GET ${BRAND}`]: () => ({ body: done ? AFTER : TWO_VERSIONS }),
      [`POST ${BRAND}/uploads`]: () => {
        done = true
        return { status: 201, body: AFTER }
      },
    })
    mount()
    const logos = await section(en.brand.logos)
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>'
    fireEvent.change(within(logos).getByLabelText(en.brand.logoMode), {
      target: { value: 'onDark' },
    })
    fireEvent.change(within(logos).getByLabelText(en.brand.file), {
      target: { files: [new File([svg], 'logo.svg', { type: 'image/svg+xml' })] },
    })
    fireEvent.click(within(logos).getByRole('button', { name: en.brand.upload }))
    const history = await section(en.brand.history)
    await waitFor(() =>
      expect(within(history).getByText(en.brand.version(3)).closest('li')?.textContent).toContain(
        en.brand.state.active,
      ),
    )
    expect(calls.filter((c) => c.method === 'POST')).toEqual([
      {
        url: `${BRAND}/uploads`,
        method: 'POST',
        body: { kind: 'logo', mode: 'onDark', data: Buffer.from(svg).toString('base64') },
      },
    ])
  })

  it('sends a font with its family, weight, style, licence and format', async () => {
    const calls = serve({
      'GET /api/projects': { body: [PROJECT] },
      [`GET ${BRAND}`]: { body: TWO_VERSIONS },
      [`POST ${BRAND}/uploads`]: { status: 201, body: TWO_VERSIONS },
    })
    mount()
    const fonts = await section(en.brand.fonts)
    fireEvent.change(within(fonts).getByLabelText(en.brand.weight), { target: { value: '700' } })
    fireEvent.change(within(fonts).getByLabelText(en.brand.fontStyle), {
      target: { value: 'italic' },
    })
    fireEvent.change(within(fonts).getByLabelText(en.brand.licence), {
      target: { value: 'owner-confirmed' },
    })
    fireEvent.change(within(fonts).getByLabelText(en.brand.file), {
      target: { files: [new File(['wOF2abcd'], 'Hanken-Bold.woff2')] },
    })
    fireEvent.click(within(fonts).getByRole('button', { name: en.brand.upload }))
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1))
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      kind: 'font',
      family: 'Hanken Grotesk',
      weight: '700',
      style: 'italic',
      licence: 'owner-confirmed',
      format: 'woff2',
      data: Buffer.from('wOF2abcd').toString('base64'),
    })
  })

  it('shows why the server refused an upload, inside the section', async () => {
    serve({
      'GET /api/projects': { body: [PROJECT] },
      [`GET ${BRAND}`]: { body: TWO_VERSIONS },
      [`POST ${BRAND}/uploads`]: {
        status: 413,
        body: {
          error: 'too_large',
          message: 'The font is 3145728 bytes (3.0 MB); the limit is 2 MB',
        },
      },
    })
    mount()
    const fonts = await section(en.brand.fonts)
    fireEvent.change(within(fonts).getByLabelText(en.brand.file), {
      target: { files: [new File(['wOF2'], 'big.woff2')] },
    })
    fireEvent.click(within(fonts).getByRole('button', { name: en.brand.upload }))
    expect((await within(fonts).findByRole('alert')).textContent).toContain('3145728 bytes')
  })

  it('refuses a font file whose name is not woff2, ttf or otf without sending it', async () => {
    const calls = serve({
      'GET /api/projects': { body: [PROJECT] },
      [`GET ${BRAND}`]: { body: TWO_VERSIONS },
    })
    mount()
    const fonts = await section(en.brand.fonts)
    fireEvent.change(within(fonts).getByLabelText(en.brand.file), {
      target: { files: [new File(['x'], 'font.zip')] },
    })
    fireEvent.click(within(fonts).getByRole('button', { name: en.brand.upload }))
    expect((await within(fonts).findByRole('alert')).textContent).toContain(en.brand.fontFormat)
    expect(calls.filter((c) => c.method === 'POST')).toEqual([])
  })
})
