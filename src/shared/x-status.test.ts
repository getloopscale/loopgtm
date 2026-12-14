import { describe, expect, it } from 'vitest'

import { xStatus } from './x-status'

describe('reading the address of a post on X', () => {
  it('reads the account and the post id, on x.com and twitter.com', () => {
    expect(xStatus('https://x.com/vercel/status/2132506928249000088')).toEqual({
      user: 'vercel',
      id: '2132506928249000088',
      url: 'https://x.com/vercel/status/2132506928249000088',
    })
    expect(xStatus('https://twitter.com/Vercel/status/123?s=20')).toEqual({
      user: 'Vercel',
      id: '123',
      url: 'https://x.com/Vercel/status/123',
    })
  })

  it('refuses an address that is not one post', () => {
    expect(xStatus('https://x.com/vercel')).toBeNull()
    expect(xStatus('https://x.com/i/status/123')).toBeNull()
    expect(xStatus('https://example.com/vercel/status/123')).toBeNull()
  })
})
