import { describe, expect, it, vi } from 'vitest'

import { onceLoaded } from './loader'

describe('a code chunk loaded on first use', () => {
  it('is fetched once and shared by every later use', async () => {
    const fetchChunk = vi.fn(async () => 'echarts')
    const load = onceLoaded(fetchChunk, { retryAfterMs: 0 })
    expect(await Promise.all([load(), load(), load()])).toEqual(['echarts', 'echarts', 'echarts'])
    expect(fetchChunk).toHaveBeenCalledTimes(1)
  })

  // Seen in production: the network changed while the chart chunk loaded, and every chart of the
  // page kept failing because the failed import was kept.
  it('is fetched again after a failure, so one dropped request does not break every chart', async () => {
    const fetchChunk = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module'))
      .mockResolvedValue('echarts')
    const load = onceLoaded(fetchChunk, { retryAfterMs: 0 })
    expect(await load()).toBe('echarts')
    expect(fetchChunk).toHaveBeenCalledTimes(2)
  })

  it('reports the failure when the retry fails too, and tries again on the next use', async () => {
    const fetchChunk = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValue('echarts')
    const load = onceLoaded(fetchChunk, { retryAfterMs: 0 })
    await expect(load()).rejects.toThrow('offline')
    expect(await load()).toBe('echarts')
  })
})
