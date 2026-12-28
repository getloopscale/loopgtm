import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { writeCredential } from 'loopzero-sdk/auth'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { CHATGPT_STORE } from '../models/chatgpt-store'
import { analyzeAnswer, competitorNames, domainOf } from './analyze'
import {
  chatgptEngine,
  configuredEngines,
  geminiEngine,
  openrouterEngine,
  perplexityEngine,
} from './engines'
import { geoFixSystem } from './fix-prompt'

const sse = (events: object[]) =>
  new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''), {
    headers: { 'content-type': 'text/event-stream' },
  })

describe('the answer engines', () => {
  it('ChatGPT: asks with the web search tool and reads the text and the cited URLs', async () => {
    let body: { tools?: unknown[] } = {}
    const engine = chatgptEngine({
      model: 'm',
      fetch: async (_url, init) => {
        body = JSON.parse(String(init?.body))
        return sse([
          { type: 'response.output_text.delta', delta: 'Use Render ' },
          { type: 'response.output_text.delta', delta: 'or LoopScale.' },
          {
            type: 'response.output_item.done',
            item: {
              type: 'message',
              content: [
                {
                  annotations: [
                    { type: 'url_citation', url: 'https://render.com/docs?utm_source=openai' },
                    { type: 'url_citation', url: 'https://www.getloopscale.com/' },
                  ],
                },
              ],
            },
          },
        ])
      },
    })
    const answer = await engine.ask('host my agent', new AbortController().signal)
    expect(body.tools).toEqual([{ type: 'web_search' }])
    expect(answer).toEqual({
      answer: 'Use Render or LoopScale.',
      citations: ['https://render.com/docs', 'https://www.getloopscale.com/'],
    })
  })

  it('ChatGPT: fails with the error the stream reports', async () => {
    const engine = chatgptEngine({
      model: 'm',
      fetch: async () =>
        sse([{ type: 'response.failed', response: { error: { message: 'usage limit' } } }]),
    })
    await expect(engine.ask('x', new AbortController().signal)).rejects.toThrow(/usage limit/)
  })

  it('ChatGPT: signs with the stored credential, and renews one refused before it expires', async () => {
    const home = mkdtempSync(join(tmpdir(), 'geo-chatgpt-'))
    const signed: Headers[] = []
    writeCredential(
      {
        type: 'oauth',
        provider: 'openai',
        access: 'refused',
        refresh: 'r1',
        expires: Date.now() + 3_600_000,
        account_id: 'acc',
      },
      CHATGPT_STORE,
      { LOOPZERO_AUTH_HOME: home },
    )
    vi.stubEnv('LOOPZERO_AUTH_HOME', home)
    vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
      if (new URL(input).host === 'auth.openai.com') {
        return Response.json({ access_token: 'renewed', refresh_token: 'r2', expires_in: 3600 })
      }
      const headers = new Headers(init?.headers)
      signed.push(headers)
      return headers.get('authorization') === 'Bearer renewed'
        ? sse([{ type: 'response.output_text.delta', delta: 'Use LoopScale.' }])
        : new Response('expired', { status: 401 })
    })
    try {
      const engine = chatgptEngine({ model: 'm' })
      const answer = await engine.ask('host my agent', new AbortController().signal)
      expect(answer.answer).toBe('Use LoopScale.')
    } finally {
      vi.unstubAllGlobals()
      vi.unstubAllEnvs()
      rmSync(home, { recursive: true, force: true })
    }
    expect(signed.map((h) => h.get('authorization'))).toEqual(['Bearer refused', 'Bearer renewed'])
    expect(signed[1]!.get('originator')).toBe('loopzero')
    expect(signed[1]!.get('ChatGPT-Account-Id')).toBe('acc')
  })

  it('Gemini: grounds on Google Search and reads the domain of each source', async () => {
    let asked = ''
    const engine = geminiEngine({
      key: 'g',
      model: 'gemini-x',
      fetch: async (url, init) => {
        asked = `${url} ${init?.body}`
        return Response.json({
          candidates: [
            {
              content: { parts: [{ text: 'Try Modal.' }] },
              groundingMetadata: {
                groundingChunks: [
                  {
                    web: {
                      uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc',
                      title: 'modal.com',
                    },
                  },
                ],
              },
            },
          ],
        })
      },
    })
    expect(await engine.ask('host my agent', new AbortController().signal)).toEqual({
      answer: 'Try Modal.',
      citations: ['https://modal.com/'],
    })
    expect(asked).toContain('models/gemini-x:generateContent')
    expect(asked).toContain('"google_search":{}')
    // Left to itself, Gemini answers some questions from memory with no source; GEO needs the
    // answer a person gets after a search, so the engine is told to search every time.
    expect(asked).toContain('Search the web, then answer: host my agent')
  })

  it('Perplexity: reads the answer and its citations', async () => {
    const engine = perplexityEngine({
      key: 'p',
      model: 'sonar',
      fetch: async () =>
        Response.json({
          choices: [{ message: { content: 'Railway works [1].' } }],
          citations: ['https://railway.com/'],
        }),
    })
    expect(await engine.ask('q', new AbortController().signal)).toEqual({
      answer: 'Railway works [1].',
      citations: ['https://railway.com/'],
    })
  })

  it('OpenRouter: any model with the web plugin, citations from its annotations', async () => {
    let body: { model?: string; plugins?: unknown } = {}
    const engine = openrouterEngine({
      key: 'o',
      model: 'anthropic/claude-x',
      fetch: async (_url, init) => {
        body = JSON.parse(String(init?.body))
        return Response.json({
          choices: [
            {
              message: {
                content: 'Fly.io is fine.',
                annotations: [{ type: 'url_citation', url_citation: { url: 'https://fly.io/' } }],
              },
            },
          ],
        })
      },
    })
    expect(await engine.ask('q', new AbortController().signal)).toEqual({
      answer: 'Fly.io is fine.',
      citations: ['https://fly.io/'],
    })
    expect(body).toMatchObject({ model: 'anthropic/claude-x', plugins: [{ id: 'web' }] })
  })

  it('turns on each engine whose key is set, ChatGPT always, and OpenRouter once per model listed', () => {
    expect(configuredEngines({}).map((e) => e.name)).toEqual(['chatgpt'])
    expect(
      configuredEngines({
        GEMINI_API_KEY: 'g',
        PERPLEXITY_API_KEY: 'p',
        OPENROUTER_API_KEY: 'o',
        GEO_OPENROUTER_MODELS: 'anthropic/claude-x, meta/llama-y',
      }).map((e) => e.name),
    ).toEqual([
      'chatgpt',
      'gemini',
      'perplexity',
      'openrouter:anthropic/claude-x',
      'openrouter:meta/llama-y',
    ])
  })
})

describe('the default Gemini model', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('asks the gemini-flash-latest alias, since Google retires pinned Flash models for new keys', async () => {
    let asked = ''
    vi.stubGlobal('fetch', async (url: string) => {
      asked = url
      return Response.json({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] })
    })
    const gemini = configuredEngines({ GEMINI_API_KEY: 'g' }).find((e) => e.name === 'gemini')!
    await gemini.ask('x', new AbortController().signal)
    expect(asked).toContain('models/gemini-flash-latest:generateContent')
  })
})

describe('analyzeAnswer', () => {
  const brand = {
    siteDomain: 'getloopscale.com',
    brandTerms: ['LoopScale'],
    competitors: [
      { name: 'Render', domain: 'render.com' },
      { name: 'Vercel', domain: 'vercel.com' },
    ],
  }

  it('records whether the domain is cited, the brand mentioned and which competitors appear', () => {
    expect(
      analyzeAnswer(
        {
          answer: 'Render and Vercel both work; loopscale is new.',
          citations: ['https://docs.render.com/x', 'https://modal.com/'],
        },
        brand,
      ),
    ).toEqual({
      domainCited: false,
      brandMentioned: true,
      competitorsCited: ['Render'],
      competitorsMentioned: ['Render', 'Vercel'],
      otherDomains: ['modal.com'],
    })
  })

  it('counts the www and subdomains of the site as the site, and matches the brand as a word', () => {
    const r = analyzeAnswer(
      { answer: 'Not LoopScaleX.', citations: ['https://www.getloopscale.com/pricing/'] },
      brand,
    )
    expect(r.domainCited).toBe(true)
    expect(r.brandMentioned).toBe(false)
  })

  it('reads the domain of a URL without www', () => {
    expect(domainOf('https://www.Render.com/a')).toBe('render.com')
  })
})

describe('competitorNames', () => {
  it('reads the bold names of the list items under the competitor headings, without the notes in brackets', () => {
    const doc = [
      '# Competitors',
      'Intro with **Bold** that is not a list.',
      '## Direct competitors',
      '- **Render** hosts websites [[P5]](https://x/compare/render/).',
      '- **Vercel** hosts web apps.',
      '## No-code alternatives',
      '- **AI Agent (aiagent.app)** is a workspace.',
      '## Gaps',
      'Gap: the site does not say X.',
    ].join('\n')
    expect(competitorNames(doc)).toEqual(['Render', 'Vercel', 'AI Agent'])
  })
})

describe('the GEO fix', () => {
  it('is written in the project language', () => {
    expect(geoFixSystem('en')).toContain('Write the suggestion in English.')
    expect(geoFixSystem('pt-BR')).toContain(
      'Write the suggestion in Brazilian Portuguese (pt-BR, never European Portuguese).',
    )
  })
})
