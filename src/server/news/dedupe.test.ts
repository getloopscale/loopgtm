import { describe, expect, it } from 'vitest'

import { canonicalUrl, clusterNews, hamming, simhash, titleSimilarity } from './dedupe'

describe('the canonical address of a story', () => {
  it('drops tracking, the fragment, www, a trailing slash and the case of the host', () => {
    expect(
      canonicalUrl('https://WWW.Example.com/Post/?utm_source=x&id=3&fbclid=a&gclid=b&ref=hn#top'),
    ).toBe('https://example.com/Post?id=3')
  })

  it('keeps the root and sorts what is left of the query', () => {
    expect(canonicalUrl('http://example.com/?b=2&a=1')).toBe('http://example.com/?a=1&b=2')
  })

  it('refuses what is not a web address', () => {
    expect(() => canonicalUrl('javascript:alert(1)')).toThrow('Not a web address')
  })
})

describe('how alike two titles are', () => {
  it('compares the words, not their case, order or punctuation', () => {
    expect(titleSimilarity('OpenAI ships agents SDK', 'Agents SDK ships, says OpenAI')).toBe(1)
    expect(titleSimilarity('Postgres 18 released', 'Rust 2 released')).toBeLessThan(0.6)
  })
})

describe('simhash', () => {
  it('puts a story and the same story with a sentence more a few bits apart', () => {
    const story =
      'Vercel launches a new platform for running AI agents in production. The service runs each agent in its own sandbox, keeps a log of every tool call and bills by the second, and the company says teams can move an agent from a laptop to production with one command.'
    const a = simhash(story)
    const b = simhash(`${story} It is available today.`)
    const c = simhash(
      'The best sourdough bread recipe for a cold winter morning at home starts the night before, with a starter fed twice and a long, slow rise in the fridge so the crumb turns open and the crust cracks when it cools.',
    )
    expect(hamming(a, b)).toBeLessThanOrEqual(4)
    expect(hamming(a, c)).toBeGreaterThan(10)
  })
})

describe('grouping the same story from different sources', () => {
  const at = (h: number) => new Date(Date.UTC(2026, 11, 5, h))
  const item = (id: string, title: string, url: string, hour = 0, source = id) => ({
    id,
    title,
    url,
    source,
    publishedAt: at(hour),
  })

  it('joins the same address, and titles alike within 72 hours', () => {
    const groups = clusterNews([
      item('a', 'Agents SDK ships from OpenAI', 'https://a.example/1'),
      item('b', 'OpenAI ships Agents SDK', 'https://b.example/2', 5),
      item('c', 'Something else entirely', 'https://a.example/1?utm_source=rss', 1),
      item('d', 'Postgres 18 released with async IO', 'https://d.example/3'),
    ])
    expect(groups.map((g) => g.map((i) => i.id).sort())).toEqual([['a', 'b', 'c'], ['d']])
  })

  it('joins a story reworded in its title when its summary is the same text', () => {
    const summary =
      'The service runs each agent in its own sandbox, keeps a log of every tool call and bills by the second, and the company says teams can move an agent from a laptop to production with one command and watch each run.'
    const groups = clusterNews([
      { ...item('a', 'Vercel launches agent platform', 'https://a.example/1'), summary },
      { ...item('b', 'New: run AI agents on Vercel', 'https://b.example/2', 3), summary },
    ])
    expect(groups).toHaveLength(1)
  })

  it('keeps alike titles apart when they are more than 72 hours away', () => {
    const groups = clusterNews([
      item('a', 'Agents SDK ships from OpenAI', 'https://a.example/1'),
      item('b', 'OpenAI ships Agents SDK', 'https://b.example/2', 80),
    ])
    expect(groups).toHaveLength(2)
  })
})
