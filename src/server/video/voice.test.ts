import { describe, expect, it, vi } from 'vitest'

import { ElevenLabsError, elevenLabs, voiceConfig, wordsFrom } from './voice'

describe('the voice settings of an instance', () => {
  it('are off without an ElevenLabs key', () => {
    expect(voiceConfig({})).toEqual({ off: 'ELEVENLABS_API_KEY is not set' })
  })

  it('take the key, and defaults for the models, prices and month cap', () => {
    expect(voiceConfig({ ELEVENLABS_API_KEY: 'k' })).toMatchObject({
      key: 'k',
      model: 'eleven_multilingual_v2',
      musicModel: 'music_v2_5',
      usdPerThousandChars: 0.08,
      usdPerMusicMinute: 0.15,
    })
  })

  it('refuse a cap that is not a positive number', () => {
    expect(() => voiceConfig({ ELEVENLABS_API_KEY: 'k', LOOPGTM_VOICE_MONTHLY_USD: 'x' })).toThrow(
      /LOOPGTM_VOICE_MONTHLY_USD/,
    )
  })
})

describe('words from a character alignment', () => {
  it('start at their first letter and end at their last, without the spaces', () => {
    const words = wordsFrom({
      characters: [...'Hi there.'],
      character_start_times_seconds: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8],
      character_end_times_seconds: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9],
    })
    expect(words).toEqual([
      { word: 'Hi', start: 0, end: 0.2 },
      { word: 'there.', start: 0.3, end: 0.9 },
    ])
  })
})

describe('the ElevenLabs client', () => {
  const alignment = {
    characters: [...'Go'],
    character_start_times_seconds: [0, 0.2],
    character_end_times_seconds: [0.2, 0.5],
  }

  it('speaks a line with the key in its header and returns the audio and its words', async () => {
    const fetch = vi.fn(async () =>
      Response.json({ audio_base64: Buffer.from('mp3').toString('base64'), alignment }),
    )
    const said = await elevenLabs({ key: 'secret', fetch }).speak('Go', {
      voiceId: 'v1',
      model: 'eleven_multilingual_v2',
    })
    expect(fetch).toHaveBeenCalledWith(
      'https://api.elevenlabs.io/v1/text-to-speech/v1/with-timestamps',
      expect.objectContaining({ method: 'POST' }),
    )
    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(init.headers).toMatchObject({ 'xi-api-key': 'secret' })
    expect(JSON.parse(String(init.body))).toMatchObject({
      text: 'Go',
      model_id: 'eleven_multilingual_v2',
    })
    expect(said.audio.toString()).toBe('mp3')
    expect(said.seconds).toBe(0.5)
    expect(said.words).toEqual([{ word: 'Go', start: 0, end: 0.5 }])
  })

  it('composes an instrumental score of the asked length', async () => {
    const fetch = vi.fn(async () => new Response(Buffer.from('music')))
    const audio = await elevenLabs({ key: 'k', fetch }).compose('calm synth bed', {
      seconds: 24.3,
      model: 'music_v2_5',
    })
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.elevenlabs.io/v1/music')
    expect(JSON.parse(String(init.body))).toEqual({
      prompt: 'calm synth bed',
      music_length_ms: 24300,
      force_instrumental: true,
      model_id: 'music_v2_5',
    })
    expect(audio.toString()).toBe('music')
  })

  it('fails with the status and the reason ElevenLabs gave, never the key', async () => {
    const fetch = vi.fn(async () =>
      Response.json({ detail: { message: 'quota exceeded' } }, { status: 401 }),
    )
    const call = elevenLabs({ key: 'secret', fetch }).speak('Go', { voiceId: 'v', model: 'm' })
    await expect(call).rejects.toThrow(ElevenLabsError)
    await expect(call).rejects.toThrow(/401.*quota exceeded/)
    await expect(call).rejects.not.toThrow(/secret/)
  })
})
