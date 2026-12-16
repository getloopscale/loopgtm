import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { PLAN } from '../story/story-fixture'
import { narrator } from './narrate'
import { speakPlan } from './studio-film'

const config = {
  model: 'eleven_multilingual_v2',
  musicModel: 'music_v2_5',
  usdPerThousandChars: 0.1,
  usdPerMusicMinute: 0.15,
  monthlyCapUsd: 10,
}

describe('the voice-over of a studio film', () => {
  let cache: string
  let dir: string
  let room: number

  const client = {
    async speak(text: string) {
      const words = text.split(' ').map((word, i) => ({ word, start: i * 0.4, end: i * 0.4 + 0.3 }))
      return { audio: Buffer.from(`mp3:${text}`), words, seconds: words.at(-1)!.end }
    },
    async compose() {
      return Buffer.from('score')
    },
  }
  const speaker = () =>
    narrator(config, {
      client,
      cacheDir: cache,
      reserve: async (usd) => (usd > room ? null : 'r1'),
      release: async () => {},
    })

  beforeEach(async () => {
    cache = await mkdtemp(join(tmpdir(), 'voice-cache-'))
    dir = join(await mkdtemp(join(tmpdir(), 'voice-')), 'voice')
    room = 10
  })

  afterEach(async () => {
    await rm(cache, { recursive: true, force: true })
  })

  it('speaks the chosen hook first, then each line of the plan in order', async () => {
    const result = await speakPlan(PLAN, { narrator: speaker(), voiceId: 'v1' }, dir)

    expect('lines' in result && result.lines.map((l) => l.text)).toEqual([
      PLAN.hook,
      ...PLAN.concept.voiceover,
    ])
  })

  it('hands each line over with its audio and how long it is said', async () => {
    const result = await speakPlan(PLAN, { narrator: speaker(), voiceId: 'v1' }, dir)

    const first = 'lines' in result ? result.lines[0] : undefined
    expect(Buffer.from(first!.bytes).toString()).toBe(`mp3:${PLAN.hook}`)
    expect(first!.seconds).toBeGreaterThan(0)
  })

  it('says why the film has no voice when the month cap is spent', async () => {
    room = 0

    const result = await speakPlan(PLAN, { narrator: speaker(), voiceId: 'v1' }, dir)

    expect('silent' in result && result.silent).toContain('voice cap')
  })
})
