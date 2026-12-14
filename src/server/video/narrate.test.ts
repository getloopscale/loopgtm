import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { narrator } from './narrate'

const config = {
  model: 'eleven_multilingual_v2',
  musicModel: 'music_v2_5',
  usdPerThousandChars: 0.1,
  usdPerMusicMinute: 0.15,
  monthlyCapUsd: 10,
}
const lines = {
  hook: 'Your agent works.',
  scenes: ['It runs in one place.', 'See each step.'],
  close: 'Join the list.',
}

describe('the narrator of a video', () => {
  let dir: string
  let cacheDir: string
  let spoken: string[]
  let booked: number[]
  let released: string[]
  let room: number

  const client = {
    async speak(text: string) {
      spoken.push(text)
      const words = text.split(' ').map((word, i) => ({ word, start: i * 0.4, end: i * 0.4 + 0.3 }))
      return { audio: Buffer.from(`mp3:${text}`), words, seconds: words.at(-1)!.end }
    },
    async compose(prompt: string, opts: { seconds: number }) {
      spoken.push(`music:${prompt}:${opts.seconds}`)
      return Buffer.from('score')
    },
  }
  const make = (over: Partial<Parameters<typeof narrator>[1]> = {}) =>
    narrator(config, {
      client,
      cacheDir,
      reserve: async (usd) => {
        if (usd > room) return null
        room -= usd
        booked.push(usd)
        return `r${booked.length}`
      },
      release: async (id) => {
        released.push(id)
      },
      ...over,
    })

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'narrate-'))
    cacheDir = await mkdtemp(join(tmpdir(), 'narrate-cache-'))
    spoken = []
    booked = []
    released = []
    room = 10
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
    await rm(cacheDir, { recursive: true, force: true })
  })

  it('speaks each line into the video folder, with its length and word times', async () => {
    const result = await make().speak(lines, { voiceId: 'v1', dir })
    if (!('narration' in result)) throw new Error(result.silent)
    expect(result.narration.spoken.scenes.map((s) => Math.round(s! * 10) / 10)).toEqual([1.9, 1.1])
    expect(result.narration.scenes[1]!.map((w) => w.word)).toEqual(['See', 'each', 'step.'])
    expect(result.narration.hook!.map((w) => w.word)).toEqual(['Your', 'agent', 'works.'])
    expect(result.files).toEqual(['line-hook.mp3', 'line-1.mp3', 'line-2.mp3', 'line-close.mp3'])
    expect(await readFile(join(dir, 'line-1.mp3'), 'utf8')).toBe('mp3:It runs in one place.')
  })

  it('books the cost of every line it speaks, in one booking, before speaking', async () => {
    await make().speak(lines, { voiceId: 'v1', dir })
    const chars = [lines.hook, ...lines.scenes, lines.close].join('').length
    expect(booked).toEqual([Math.round((chars / 1000) * 0.1 * 10000) / 10000])
  })

  it('never pays twice for a line it already spoke in the same voice', async () => {
    await make().speak(lines, { voiceId: 'v1', dir })
    spoken = []
    booked = []
    const again = await make().speak(lines, {
      voiceId: 'v1',
      dir: await mkdtemp(join(tmpdir(), 'narrate-')),
    })
    expect(spoken).toEqual([])
    expect(booked).toEqual([])
    expect('narration' in again).toBe(true)
  })

  it('stays silent, and says why, when the month budget cannot hold the lines', async () => {
    room = 0
    const result = await make().speak(lines, { voiceId: 'v1', dir })
    expect(result).toEqual({ silent: expect.stringMatching(/month voice cap of US\$10/) })
    expect(spoken).toEqual([])
    expect(await readdir(dir)).toEqual([])
  })

  it('gives the booking back when the first line fails, so nothing paid is lost', async () => {
    const failing = {
      ...client,
      speak: async () => Promise.reject(new Error('ElevenLabs answered 500')),
    }
    await expect(make({ client: failing }).speak(lines, { voiceId: 'v1', dir })).rejects.toThrow(
      '500',
    )
    expect(released).toEqual(['r1'])
  })

  it('composes a score as long as the video, booked by the minute, once per prompt and length', async () => {
    const narrate = make()
    expect(await narrate.score('calm piano', { seconds: 30, dir })).toEqual({ file: 'score.mp3' })
    expect(booked).toEqual([0.075])
    await narrate.score('calm piano', { seconds: 30, dir })
    expect(spoken.filter((s) => s.startsWith('music:'))).toHaveLength(1)
  })

  it('leaves the score out, and says why, when the budget cannot hold it', async () => {
    room = 0.01
    expect(await make().score('calm piano', { seconds: 30, dir })).toEqual({
      silent: expect.stringMatching(/score/),
    })
  })
})
