/**
 * A video's voice: narration spoken by ElevenLabs with the time of each word, and an instrumental
 * score, both under a month cap for the instance, since every project shares one key.
 */

/** List prices on elevenlabs.io/pricing/api, read on 2026-12-14. */
const DEFAULT_USD_PER_THOUSAND_CHARS = 0.08
const DEFAULT_USD_PER_MUSIC_MINUTE = 0.15
/** The default ceiling until the owner sets LOOPGTM_VOICE_MONTHLY_USD. */
const DEFAULT_MONTHLY_CAP_USD = 10
const API = 'https://api.elevenlabs.io'

export class ElevenLabsError extends Error {
  override name = 'ElevenLabsError'
}

export type VoiceConfig = {
  key: string
  model: string
  musicModel: string
  usdPerThousandChars: number
  usdPerMusicMinute: number
  monthlyCapUsd: number
}

export function voiceConfig(env: NodeJS.ProcessEnv): VoiceConfig | { off: string } {
  if (!env.ELEVENLABS_API_KEY) return { off: 'ELEVENLABS_API_KEY is not set' }
  const number = (name: string, fallback: number) => {
    const value = env[name] === undefined ? fallback : Number(env[name])
    if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a positive number`)
    return value
  }
  return {
    key: env.ELEVENLABS_API_KEY,
    model: env.ELEVENLABS_TTS_MODEL ?? 'eleven_multilingual_v2',
    musicModel: env.ELEVENLABS_MUSIC_MODEL ?? 'music_v2_5',
    usdPerThousandChars: number('ELEVENLABS_USD_PER_1K_CHARS', DEFAULT_USD_PER_THOUSAND_CHARS),
    usdPerMusicMinute: number('ELEVENLABS_USD_PER_MUSIC_MINUTE', DEFAULT_USD_PER_MUSIC_MINUTE),
    monthlyCapUsd: number('LOOPGTM_VOICE_MONTHLY_USD', DEFAULT_MONTHLY_CAP_USD),
  }
}

/** A spoken word and when it is said, in seconds from the start of its line. */
export type SpokenWord = { word: string; start: number; end: number }

type Alignment = {
  characters: string[]
  character_start_times_seconds: number[]
  character_end_times_seconds: number[]
}

/** The words of a character alignment: from a word's first letter to its last, spaces dropped. */
export function wordsFrom(alignment: Alignment): SpokenWord[] {
  const words: SpokenWord[] = []
  let current: SpokenWord | undefined
  alignment.characters.forEach((char, i) => {
    if (/\s/.test(char)) {
      current = undefined
      return
    }
    const start = alignment.character_start_times_seconds[i]!
    const end = alignment.character_end_times_seconds[i]!
    if (!current) {
      current = { word: char, start, end }
      words.push(current)
    } else {
      current.word += char
      current.end = end
    }
  })
  return words
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

export function elevenLabs({
  key,
  fetch = globalThis.fetch,
  signal,
}: {
  key: string
  fetch?: Fetch
  signal?: AbortSignal
}) {
  async function call(path: string, body: unknown): Promise<Response> {
    const response = await fetch(`${API}${path}`, {
      method: 'POST',
      headers: { 'xi-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    })
    if (!response.ok) {
      const text = await response.text()
      let reason = text.slice(0, 300)
      try {
        const parsed = JSON.parse(text) as { detail?: { message?: string } | string }
        reason =
          typeof parsed.detail === 'string' ? parsed.detail : (parsed.detail?.message ?? reason)
      } catch {
        // Not JSON: the start of the body is the reason.
      }
      throw new ElevenLabsError(`ElevenLabs ${path} answered ${response.status}: ${reason}`)
    }
    return response
  }

  return {
    /** A line spoken in a voice, with the time each word is said. */
    async speak(text: string, opts: { voiceId: string; model: string }) {
      const response = await call(
        `/v1/text-to-speech/${encodeURIComponent(opts.voiceId)}/with-timestamps`,
        { text, model_id: opts.model },
      )
      const json = (await response.json()) as { audio_base64: string; alignment: Alignment | null }
      if (!json.alignment) {
        throw new ElevenLabsError(`ElevenLabs returned no alignment for "${text.slice(0, 40)}"`)
      }
      const words = wordsFrom(json.alignment)
      const ends = json.alignment.character_end_times_seconds
      return {
        audio: Buffer.from(json.audio_base64, 'base64'),
        words,
        seconds: ends.length ? ends[ends.length - 1]! : 0,
      }
    },

    /** An instrumental score from a prompt, as long as the video. */
    async compose(prompt: string, opts: { seconds: number; model: string }) {
      const response = await call('/v1/music', {
        prompt,
        music_length_ms: Math.round(opts.seconds * 1000),
        force_instrumental: true,
        model_id: opts.model,
      })
      return Buffer.from(await response.arrayBuffer())
    },
  }
}

export type ElevenLabs = ReturnType<typeof elevenLabs>
