import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  FalRefusedError,
  GenerationError,
  clipGenerator,
  falVideo,
  generatorConfig,
} from './generate'

const json = (body: unknown, status = 200) => Response.json(body, { status })

describe('the generation settings', () => {
  it('is off without a key, and says so', () => {
    expect(generatorConfig({})).toEqual({ off: 'FAL_KEY is not set' })
  })

  it('uses Kling 4.0 Flash at the price read on fal.ai and a US$20 month by default', () => {
    expect(generatorConfig({ FAL_KEY: 'k' })).toEqual({
      key: 'k',
      model: 'kling/v4/flash/text-to-video',
      usdPerSecond: 0.094,
      monthlyCapUsd: 20,
    })
    expect(
      generatorConfig({
        FAL_KEY: 'k',
        FAL_VIDEO_MODEL: 'other/model',
        FAL_VIDEO_USD_PER_SECOND: '0.05',
        LOOPGTM_VIDEO_MONTHLY_USD: '5',
      }),
    ).toMatchObject({ model: 'other/model', usdPerSecond: 0.05, monthlyCapUsd: 5 })
  })
})

describe('the fal queue client', () => {
  it('submits, waits for COMPLETED and returns the video address', async () => {
    const calls: [string, RequestInit | undefined][] = []
    const answers = [
      json({ request_id: 'r1', status_url: 'https://q/status', response_url: 'https://q/result' }),
      json({ status: 'IN_PROGRESS' }),
      json({ status: 'COMPLETED' }),
      json({ video: { url: 'https://v3b.fal.media/files/a.mp4' } }),
    ]
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push([url, init])
      return answers.shift()!
    })
    const client = falVideo({
      key: 'k',
      model: 'kling/v4/flash/text-to-video',
      fetch,
      sleep: async () => {},
    })
    const url = await client.generate({
      prompt: 'a laptop at night',
      aspectRatio: '9:16',
      seconds: 5,
    })
    expect(url).toBe('https://v3b.fal.media/files/a.mp4')
    expect(calls[0]![0]).toBe('https://queue.fal.run/kling/v4/flash/text-to-video')
    expect(calls[0]![1]).toMatchObject({ method: 'POST', headers: { authorization: 'Key k' } })
    expect(JSON.parse(String(calls[0]![1]!.body))).toEqual({
      prompt: 'a laptop at night',
      duration: 5,
      aspect_ratio: '9:16',
    })
    expect(calls.slice(1).map(([u]) => u)).toEqual([
      'https://q/status',
      'https://q/status',
      'https://q/result',
    ])
  })

  it('fails with the message fal gives for a failed request', async () => {
    const answers = [
      json({ request_id: 'r1', status_url: 'https://q/status', response_url: 'https://q/result' }),
      json({ status: 'COMPLETED', error: 'Prompt was flagged', error_type: 'content_policy' }),
    ]
    const client = falVideo({
      key: 'k',
      model: 'm',
      fetch: async () => answers.shift()!,
      sleep: async () => {},
    })
    await expect(
      client.generate({ prompt: 'x'.repeat(20), aspectRatio: '9:16', seconds: 5 }),
    ).rejects.toThrow(
      new GenerationError('fal failed the clip (content_policy): Prompt was flagged'),
    )
  })

  it('fails when the submit is refused, before anything is queued', async () => {
    const client = falVideo({
      key: 'k',
      model: 'm',
      fetch: async () => json({ detail: 'Invalid key' }, 401),
      sleep: async () => {},
    })
    await expect(
      client.generate({ prompt: 'x'.repeat(20), aspectRatio: '9:16', seconds: 5 }),
    ).rejects.toThrow(/fal refused the clip with 401/)
  })
})

describe('a generated clip within the month cap', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'clips-'))
  })
  afterEach(async () => rm(dir, { recursive: true, force: true }))

  const config = {
    key: 'k',
    model: 'kling/v4/flash/text-to-video',
    usdPerSecond: 0.094,
    monthlyCapUsd: 1,
  }

  function make(spent: number, generate = vi.fn(async () => 'https://v3b.fal.media/files/a.mp4')) {
    const reserve = vi.fn(async (cost: number) =>
      spent + cost <= config.monthlyCapUsd ? 'reservation-1' : null,
    )
    const release = vi.fn(async () => {})
    const download = vi.fn(async () => new Uint8Array([1, 2, 3]))
    const gen = clipGenerator(config, {
      spentThisMonth: async () => spent,
      reserve,
      release,
      client: { generate },
      download,
      cacheDir: dir,
    })
    return { gen, reserve, release, generate, download }
  }

  it('is available while one more clip fits under the cap', async () => {
    expect(await make(0.5).gen.available()).toBe(true)
    expect(await make(0.6).gen.available()).toBe(false)
  })

  it('pays for a prompt once, reserving the cost before fal is asked, and reuses the file', async () => {
    const order: string[] = []
    const generate = vi.fn(async () => {
      order.push('generate')
      return 'https://v3b.fal.media/files/a.mp4'
    })
    const { gen, reserve } = make(0, generate)
    reserve.mockImplementation(async () => {
      order.push('reserve')
      return 'reservation-1'
    })
    const first = join(dir, 'out-1.mp4')
    const second = join(dir, 'out-2.mp4')
    await gen.make('a laptop on a desk at night', first)
    await gen.make('a laptop on a desk at night', second)
    expect(order).toEqual(['reserve', 'generate'])
    expect(reserve).toHaveBeenCalledWith(0.47)
    expect([...(await readFile(second))]).toEqual([1, 2, 3])
  })

  it('refuses a clip that would pass the cap', async () => {
    const { gen, generate } = make(0.9)
    await expect(gen.make('a laptop on a desk at night', join(dir, 'x.mp4'))).rejects.toThrow(
      /month cap of US\$1/,
    )
    expect(generate).not.toHaveBeenCalled()
  })

  it('gives the reservation back when fal refused the clip, since nothing was queued', async () => {
    const { gen, release } = make(
      0,
      vi.fn(async () => {
        throw new FalRefusedError('fal refused the clip with 401: {}')
      }),
    )
    await expect(gen.make('a prompt', join(dir, 'x.mp4'))).rejects.toThrow(FalRefusedError)
    expect(release).toHaveBeenCalledWith('reservation-1')
  })

  it('keeps the reservation when fal queued the clip and then failed, since it may be charged', async () => {
    const { gen, release } = make(
      0,
      vi.fn(async () => {
        throw new GenerationError('fal did not finish the clip in 10 minutes')
      }),
    )
    await expect(gen.make('a prompt', join(dir, 'x.mp4'))).rejects.toThrow(GenerationError)
    expect(release).not.toHaveBeenCalled()
  })
})
