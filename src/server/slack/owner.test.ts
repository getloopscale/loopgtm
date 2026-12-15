import { describe, expect, it, vi } from 'vitest'

import { postToChannelOrOwner } from './owner'

const refusal = (code: string) =>
  Object.assign(new Error(`An API error occurred: ${code}`), { data: { ok: false, error: code } })

describe('a card for the publishing channel', () => {
  const owner = vi.fn(async () => ({ channelId: 'D1', ts: '1.1' }))

  it('goes to the owner when the app was removed from the channel', async () => {
    const channel = vi.fn(async () => Promise.reject(refusal('not_in_channel')))
    expect(await postToChannelOrOwner('T1', 'C1', { text: 'Hi' }, { channel, owner })).toEqual({
      channelId: 'D1',
      ts: '1.1',
    })
  })

  it('lets any other failure rise, so the job tries again', async () => {
    const channel = vi.fn(async () => Promise.reject(refusal('ratelimited')))
    await expect(
      postToChannelOrOwner('T1', 'C1', { text: 'Hi' }, { channel, owner }),
    ).rejects.toThrow('ratelimited')
  })
})
