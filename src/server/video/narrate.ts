/**
 * The narration of a video: each spoken line and the score, made with ElevenLabs into the video's
 * folder. A line or a score is paid for once (a cache keyed by what makes it), and its cost is
 * booked under the voice month cap before ElevenLabs is asked, so a cap that is spent leaves the
 * video unnarrated instead of passing it.
 */
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { Database } from '../db'
import type { Narration } from './composition'
import { releaseMonthSpend, reserveMonthSpend } from './month-spend'
import {
  elevenLabs,
  voiceConfig,
  type ElevenLabs,
  type SpokenWord,
  type VoiceConfig,
} from './voice'

type Pricing = Pick<
  VoiceConfig,
  'model' | 'musicModel' | 'usdPerThousandChars' | 'usdPerMusicMinute' | 'monthlyCapUsd'
>

type NarratorDeps = {
  client: Pick<ElevenLabs, 'speak' | 'compose'>
  /** Books a cost under the voice month cap; null when it does not fit. */
  reserve: (costUsd: number) => Promise<string | null>
  /** Gives a booking back, for work ElevenLabs never did. */
  release: (reservation: string) => Promise<void>
  cacheDir: string
}

/** The lines a video speaks: over the hook, over each scene, and over the close. */
export type SpokenLines = { hook: string; scenes: string[]; close: string }

const cents = (usd: number) => Math.round(usd * 10000) / 10000
const hashOf = (...parts: (string | number)[]) =>
  createHash('sha256').update(parts.join('\n')).digest('hex')
const exists = (file: string) =>
  stat(file).then(
    () => true,
    () => false,
  )

export function narrator(config: Pricing, deps: NarratorDeps) {
  const cap = `the month voice cap of US$${config.monthlyCapUsd}`
  return {
    /**
     * Speaks every line into `dir` (line-hook.mp3, line-1.mp3..., line-close.mp3), or returns why
     * the video has no voice.
     */
    async speak(
      lines: SpokenLines,
      opts: { voiceId: string; dir: string },
    ): Promise<{ narration: Narration; files: string[] } | { silent: string }> {
      const parts = [
        { name: 'hook', text: lines.hook },
        ...lines.scenes.map((text, i) => ({ name: String(i + 1), text })),
        { name: 'close', text: lines.close },
      ].map((p) => ({ ...p, key: hashOf(config.model, opts.voiceId, p.text) }))
      await mkdir(deps.cacheDir, { recursive: true })
      const cached = await Promise.all(
        parts.map((p) => exists(join(deps.cacheDir, `${p.key}.json`))),
      )
      const toSpeak = parts.filter((_, i) => !cached[i])
      const chars = toSpeak.reduce((n, p) => n + p.text.length, 0)
      if (chars > 0) {
        const cost = cents((chars / 1000) * config.usdPerThousandChars)
        const reservation = await deps.reserve(cost)
        if (!reservation) {
          return {
            silent: `The narration costs US$${cost} and would pass ${cap}, so the video has no voice`,
          }
        }
        let spokeAny = false
        try {
          for (const p of toSpeak) {
            const said = await deps.client.speak(p.text, {
              voiceId: opts.voiceId,
              model: config.model,
            })
            spokeAny = true
            await writeFile(join(deps.cacheDir, `${p.key}.mp3`), said.audio)
            await writeFile(
              join(deps.cacheDir, `${p.key}.json`),
              JSON.stringify({ words: said.words, seconds: said.seconds }),
            )
          }
        } catch (error) {
          // Lines already spoken were paid for; only a booking nothing was spent on goes back.
          if (!spokeAny) await deps.release(reservation)
          throw error
        }
      }
      const said = await Promise.all(
        parts.map(async (p) => {
          const file = `line-${p.name}.mp3`
          await copyFile(join(deps.cacheDir, `${p.key}.mp3`), join(opts.dir, file))
          const meta = JSON.parse(await readFile(join(deps.cacheDir, `${p.key}.json`), 'utf8')) as {
            words: SpokenWord[]
            seconds: number
          }
          return { file, ...meta }
        }),
      )
      const scenes = said.slice(1, -1)
      return {
        narration: {
          spoken: {
            hook: said[0]!.seconds,
            scenes: scenes.map((s) => s.seconds),
            close: said.at(-1)!.seconds,
          },
          hook: said[0]!.words,
          scenes: scenes.map((s) => s.words),
        },
        files: said.map((s) => s.file),
      }
    },

    /** Composes a score of `seconds` into `dir` as score.mp3, or returns why there is none. */
    async score(
      prompt: string,
      opts: { seconds: number; dir: string },
    ): Promise<{ file: string } | { silent: string }> {
      const key = hashOf(config.musicModel, opts.seconds, prompt)
      const cachedFile = join(deps.cacheDir, `${key}.mp3`)
      if (!(await exists(cachedFile))) {
        const cost = cents((opts.seconds / 60) * config.usdPerMusicMinute)
        const reservation = await deps.reserve(cost)
        if (!reservation) {
          return { silent: `The score costs US$${cost} and would pass ${cap}, so there is none` }
        }
        let score: Buffer
        try {
          score = await deps.client.compose(prompt, {
            seconds: opts.seconds,
            model: config.musicModel,
          })
        } catch (error) {
          await deps.release(reservation)
          throw error
        }
        await mkdir(deps.cacheDir, { recursive: true })
        await writeFile(cachedFile, score)
      }
      await copyFile(cachedFile, join(opts.dir, 'score.mp3'))
      return { file: 'score.mp3' }
    },
  }
}

export type Narrator = ReturnType<typeof narrator>

/** The narrator of a project's videos, on the instance's ElevenLabs key; `{ off }` without one. */
export function narratorFor(
  db: Database,
  projectId: string,
  {
    env = process.env,
    cacheDir,
    signal,
  }: { env?: NodeJS.ProcessEnv; cacheDir: string; signal?: AbortSignal },
): Narrator | { off: string } {
  const config = voiceConfig(env)
  if ('off' in config) return config
  return narrator(config, {
    cacheDir,
    client: elevenLabs({ key: config.key, signal }),
    reserve: (costUsd) =>
      reserveMonthSpend(db, {
        provider: 'elevenlabs',
        projectId,
        model: config.model,
        costUsd,
        capUsd: config.monthlyCapUsd,
      }),
    release: (reservation) => releaseMonthSpend(db, reservation),
  })
}
