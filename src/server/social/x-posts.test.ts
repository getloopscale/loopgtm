import { describe, expect, it } from 'vitest'

import { ownPosts, XReadError } from './x-posts'

type Call = { url: URL }

function x(answers: ((url: URL) => Response)[]) {
  const calls: Call[] = []
  let n = 0
  const fetch = async (address: string) => {
    const url = new URL(address)
    calls.push({ url })
    return answers[Math.min(n++, answers.length - 1)]!(url)
  }
  return { calls, fetch }
}
const from = new Date('2026-12-01T00:00:00Z')

describe("reading the account's own posts", () => {
  it('asks for the fields with tweet.fields, from the given time, 100 at a time', async () => {
    const api = x([() => Response.json({ data: [{ id: '1', text: 'a' }] })])
    const posts = await ownPosts({
      token: 't',
      accountId: '42',
      from,
      fields: ['created_at'],
      fetch: api.fetch,
    })
    expect(posts).toEqual([{ id: '1', text: 'a' }])
    const url = api.calls[0]!.url
    expect(url.pathname).toBe('/2/users/42/tweets')
    expect(url.searchParams.get('tweet.fields')).toBe('created_at')
    expect(url.searchParams.get('start_time')).toBe(from.toISOString())
    expect(url.searchParams.get('max_results')).toBe('100')
  })

  it('asks again with post.fields once when X refuses the parameter name, since its docs use both', async () => {
    const api = x([
      () =>
        Response.json(
          {
            errors: [{ message: 'The query parameter [tweet.fields] is not one of [post.fields]' }],
          },
          { status: 400 },
        ),
      () => Response.json({ data: [{ id: '1', text: 'a' }] }),
    ])
    expect(
      await ownPosts({
        token: 't',
        accountId: '42',
        from,
        fields: ['public_metrics'],
        fetch: api.fetch,
      }),
    ).toHaveLength(1)
    expect(api.calls[1]!.url.searchParams.get('post.fields')).toBe('public_metrics')
    expect(api.calls[1]!.url.searchParams.has('tweet.fields')).toBe(false)
  })

  it('follows the next pages up to the limit', async () => {
    const api = x([
      () => Response.json({ data: [{ id: '2', text: 'b' }], meta: { next_token: 'p2' } }),
      (url) =>
        Response.json({
          data: [{ id: '1', text: url.searchParams.get('pagination_token') }],
          meta: { next_token: 'p3' },
        }),
    ])
    const posts = await ownPosts({
      token: 't',
      accountId: '42',
      from,
      fields: [],
      fetch: api.fetch,
      pages: 2,
    })
    expect(posts.map((p) => [p.id, p.text])).toEqual([
      ['2', 'b'],
      ['1', 'p2'],
    ])
    expect(api.calls).toHaveLength(2)
  })

  it('fails with the status when X refuses the read for another reason', async () => {
    const api = x([() => new Response('down', { status: 503 })])
    const error = await ownPosts({
      token: 't',
      accountId: '42',
      from,
      fields: [],
      fetch: api.fetch,
    }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(XReadError)
    expect(error).toMatchObject({ status: 503 })
  })
})
