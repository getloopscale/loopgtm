import { describe, expect, it, vi } from 'vitest'

import { redditClient, redditConfig } from './client'

const env = { REDDIT_CLIENT_ID: 'id', REDDIT_CLIENT_SECRET: 'secret', REDDIT_USERNAME: 'founder' }

function reddit(handlers: Record<string, () => Response>) {
  const calls: { url: string; init?: RequestInit }[] = []
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    const key = Object.keys(handlers).find((k) => url.startsWith(k))
    return key ? handlers[key]!() : new Response('', { status: 404 })
  })
  return { calls, fetch }
}

const token = () => Response.json({ access_token: 'app-token', expires_in: 86400 })

describe('the Reddit client', () => {
  it('says which keys are missing', () => {
    expect(redditConfig({})).toEqual({
      missing: ['REDDIT_CLIENT_ID', 'REDDIT_CLIENT_SECRET', 'REDDIT_USERNAME'],
    })
  })

  it('reads with an app-only token and the user agent Reddit asks for', async () => {
    const { calls, fetch } = reddit({
      'https://www.reddit.com/api/v1/access_token': token,
      'https://oauth.reddit.com/search': () =>
        Response.json({
          data: {
            children: [
              {
                data: {
                  id: 'abc',
                  subreddit: 'devops',
                  title: 'Where do you host agents?',
                  selftext: 'Looking for options',
                  permalink: '/r/devops/comments/abc/where/',
                  created_utc: 1_796_000_000,
                  num_comments: 4,
                  locked: false,
                  archived: false,
                },
              },
            ],
          },
        }),
    })
    const client = redditClient({ env, fetch })
    expect(await client.search('host agents')).toEqual([
      {
        id: 'abc',
        subreddit: 'devops',
        title: 'Where do you host agents?',
        text: 'Looking for options',
        url: 'https://www.reddit.com/r/devops/comments/abc/where/',
        createdAt: new Date(1_796_000_000_000),
        comments: 4,
        open: true,
      },
    ])
    const tokenCall = calls[0]!
    expect(new Headers(tokenCall.init!.headers).get('authorization')).toBe(
      `Basic ${Buffer.from('id:secret').toString('base64')}`,
    )
    expect(String(tokenCall.init!.body)).toBe('grant_type=client_credentials')
    const search = calls[1]!
    expect(search.url).toContain('q=host+agents')
    expect(search.url).toContain('sort=new')
    const headers = new Headers(search.init!.headers)
    expect(headers.get('authorization')).toBe('Bearer app-token')
    expect(headers.get('user-agent')).toMatch(/^web:loopgtm:.+ \(by \/u\/founder\)$/)
  })

  it('reads the rules of a subreddit', async () => {
    const { fetch } = reddit({
      'https://www.reddit.com/api/v1/access_token': token,
      'https://oauth.reddit.com/r/devops/about/rules': () =>
        Response.json({
          rules: [{ short_name: 'No self promotion', description: 'Do not advertise.' }],
        }),
    })
    expect(await redditClient({ env, fetch }).rules('devops')).toEqual([
      'No self promotion: Do not advertise.',
    ])
  })

  it('fails loudly when Reddit refuses the app', async () => {
    const { fetch } = reddit({
      'https://www.reddit.com/api/v1/access_token': () =>
        Response.json({ error: 'invalid_grant' }, { status: 401 }),
    })
    await expect(redditClient({ env, fetch }).search('x')).rejects.toThrow(
      'Reddit refused the app token: HTTP 401',
    )
  })
})
