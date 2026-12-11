import { describe, expect, it } from 'vitest'

import type { GitHubRepo } from '../publishers/github'
import { articleTopicsSchema, SiteTopicsError, siteTopics } from './topics'

/** A site repository whose `content/blog/topics.json` holds `file`, or has none when null. */
function siteWith(file: string | null): GitHubRepo {
  const fetch: typeof globalThis.fetch = (async (url: string) => {
    const path = new URL(url).pathname
    if (file !== null && path === '/repos/o/r/contents/content/blog/topics.json') {
      return new Response(JSON.stringify({ content: Buffer.from(file).toString('base64') }), {
        status: 200,
      })
    }
    return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 })
  }) as typeof globalThis.fetch
  return { owner: 'o', name: 'r', base: 'main', token: 't', fetch }
}

describe('siteTopics', () => {
  it('returns no topics when the site keeps no topics file', async () => {
    expect(await siteTopics(siteWith(null))).toEqual([])
  })

  it('returns no topics when no site repository is configured', async () => {
    expect(await siteTopics({ missing: 'Set GITHUB_TOKEN' })).toEqual([])
  })

  it('returns each topic with its English label', async () => {
    const file = JSON.stringify({
      topics: [
        { slug: 'ai-agents', en: 'AI agents', 'pt-br': 'Agentes de IA' },
        { slug: 'infrastructure', en: 'Infrastructure', 'pt-br': 'Infraestrutura' },
      ],
    })
    expect(await siteTopics(siteWith(file))).toEqual([
      { slug: 'ai-agents', label: 'AI agents' },
      { slug: 'infrastructure', label: 'Infrastructure' },
    ])
  })

  it('returns the colour of a topic that has one', async () => {
    const file = JSON.stringify({
      topics: [
        { slug: 'pricing', en: 'Pricing', 'pt-br': 'Preços', color: '#E7C8B3' },
        { slug: 'guides', en: 'Guides', 'pt-br': 'Guias' },
      ],
    })
    expect(await siteTopics(siteWith(file))).toEqual([
      { slug: 'pricing', label: 'Pricing', color: '#E7C8B3' },
      { slug: 'guides', label: 'Guides' },
    ])
  })

  it('refuses a topic colour that is not a six digit hex value', async () => {
    const file = JSON.stringify({
      topics: [{ slug: 'pricing', en: 'Pricing', 'pt-br': 'Preços', color: 'peach' }],
    })
    const error = await siteTopics(siteWith(file)).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(SiteTopicsError)
  })

  it('refuses a file that is not JSON, naming the file', async () => {
    const error = await siteTopics(siteWith('{ topics: ')).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(SiteTopicsError)
    expect(String(error)).toContain('content/blog/topics.json')
  })

  it('refuses a topic whose slug is not lowercase words joined by hyphens', async () => {
    const file = JSON.stringify({ topics: [{ slug: 'AI Agents', en: 'AI agents', 'pt-br': 'x' }] })
    const error = await siteTopics(siteWith(file)).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(SiteTopicsError)
    expect(String(error)).toContain('content/blog/topics.json')
  })
})

describe('articleTopicsSchema', () => {
  const schema = articleTopicsSchema([
    { slug: 'ai-agents', label: 'AI agents' },
    { slug: 'guides', label: 'Guides' },
    { slug: 'infrastructure', label: 'Infrastructure' },
    { slug: 'loopzero', label: 'LoopZero' },
  ])

  it('accepts 1 to 3 topics from the list', () => {
    expect(schema.safeParse(['guides']).success).toBe(true)
    expect(schema.safeParse(['guides', 'loopzero', 'ai-agents']).success).toBe(true)
  })

  it('refuses a topic the site does not list', () => {
    expect(schema.safeParse(['marketing']).success).toBe(false)
  })

  it('refuses no topic and more than 3', () => {
    expect(schema.safeParse([]).success).toBe(false)
    expect(schema.safeParse(['guides', 'loopzero', 'ai-agents', 'infrastructure']).success).toBe(
      false,
    )
  })

  it('refuses the same topic twice', () => {
    expect(schema.safeParse(['guides', 'guides']).success).toBe(false)
  })
})
