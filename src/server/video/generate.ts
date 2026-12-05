/**
 * The paid clip of a short video (docs/adr/0001-short-video-rendering.md): one generated shot for a
 * scene that no screenshot of the site can show, through fal.ai's queue, under a monthly cap.
 *
 * Each prompt is paid once per project: the file is kept and a later video with the same prompt
 * reuses it. Nothing here retries a submit, so a failure never pays twice.
 */
import { createHash } from 'node:crypto'
import { copyFile, mkdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { and, eq, gte, sql } from 'drizzle-orm'

import type { Database } from '../db'
import { usageEvents } from '../db/schema'

/** Long enough for a 4.2 second scene; Kling 4.0 Flash takes 3 to 20 seconds (read 2026-12-04). */
export const CLIP_SECONDS = 5
const DEFAULT_MODEL = 'kling/v4/flash/text-to-video'
/** The price on fal.ai's page for Kling 4.0 Flash at 720p, read on 2026-12-04. */
const DEFAULT_USD_PER_SECOND = 0.094
/** The owner's ceiling for video, approved on 2026-12-04. */
const DEFAULT_MONTHLY_CAP_USD = 20
const POLL_MS = 5_000
const MAX_WAIT_MS = 10 * 60_000

export class GenerationError extends Error {
  override name = 'GenerationError'
}

/** fal refused the clip when it was submitted, so nothing was queued and nothing is charged. */
export class FalRefusedError extends GenerationError {
  override name = 'FalRefusedError'
}

export type GeneratorConfig = {
  key: string
  model: string
  usdPerSecond: number
  monthlyCapUsd: number
}

export function generatorConfig(env: NodeJS.ProcessEnv): GeneratorConfig | { off: string } {
  if (!env.FAL_KEY) return { off: 'FAL_KEY is not set' }
  const number = (name: string, fallback: number) => {
    const value = env[name] === undefined ? fallback : Number(env[name])
    if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a positive number`)
    return value
  }
  return {
    key: env.FAL_KEY,
    model: env.FAL_VIDEO_MODEL ?? DEFAULT_MODEL,
    usdPerSecond: number('FAL_VIDEO_USD_PER_SECOND', DEFAULT_USD_PER_SECOND),
    monthlyCapUsd: number('LOOPGTM_VIDEO_MONTHLY_USD', DEFAULT_MONTHLY_CAP_USD),
  }
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

export function falVideo({
  key,
  model,
  fetch = globalThis.fetch,
  sleep = (ms: number) => new Promise((r) => setTimeout(r, ms)),
  signal,
}: {
  key: string
  model: string
  fetch?: Fetch
  sleep?: (ms: number) => Promise<unknown>
  signal?: AbortSignal
}) {
  const headers = { authorization: `Key ${key}`, 'content-type': 'application/json' }
  return {
    /** Returns the address of the finished clip on fal's storage. */
    async generate(input: { prompt: string; aspectRatio: string; seconds: number }) {
      const submit = await fetch(`https://queue.fal.run/${model}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          prompt: input.prompt,
          duration: input.seconds,
          aspect_ratio: input.aspectRatio,
        }),
        signal,
      })
      const queued = (await submit.json().catch(() => ({}))) as {
        status_url?: string
        response_url?: string
        detail?: unknown
      }
      if (!submit.ok || !queued.status_url || !queued.response_url) {
        throw new FalRefusedError(
          `fal refused the clip with ${submit.status}: ${JSON.stringify(queued.detail ?? queued)}`,
        )
      }
      const started = Date.now()
      for (;;) {
        const status = (await (await fetch(queued.status_url, { headers, signal })).json()) as {
          status?: string
          error?: string
          error_type?: string
        }
        if (status.error) {
          throw new GenerationError(
            `fal failed the clip (${status.error_type ?? 'unknown'}): ${status.error}`,
          )
        }
        if (status.status === 'COMPLETED') break
        if (Date.now() - started > MAX_WAIT_MS) {
          throw new GenerationError(
            `fal did not finish the clip in ${MAX_WAIT_MS / 60_000} minutes; it may still finish and be charged (${queued.status_url})`,
          )
        }
        await sleep(POLL_MS)
      }
      const result = (await (await fetch(queued.response_url, { headers, signal })).json()) as {
        video?: { url?: string }
      }
      if (!result.video?.url)
        throw new GenerationError('fal finished the clip without a video address')
      return result.video.url
    },
  }
}

type ClipDeps = {
  spentThisMonth: () => Promise<number>
  /** Books the cost of a clip under the cap before fal is asked; null when it does not fit. */
  reserve: (costUsd: number) => Promise<string | null>
  /** Gives a booking back, for a clip fal refused before queuing it. */
  release: (reservation: string) => Promise<void>
  client: { generate: ReturnType<typeof falVideo>['generate'] }
  download: (url: string) => Promise<Uint8Array>
  cacheDir: string
}

export function clipGenerator(config: GeneratorConfig, deps: ClipDeps) {
  const cost = Math.round(CLIP_SECONDS * config.usdPerSecond * 100) / 100
  const fits = async () => (await deps.spentThisMonth()) + cost <= config.monthlyCapUsd
  return {
    /** Whether one more clip fits under this month's cap. */
    available: fits,
    /** Writes the clip for a prompt to `target`, paying only the first time a prompt is seen. */
    async make(prompt: string, target: string) {
      const cached = join(
        deps.cacheDir,
        `${createHash('sha256').update(`${config.model}\n${prompt}`).digest('hex')}.mp4`,
      )
      const exists = await stat(cached).then(
        () => true,
        () => false,
      )
      if (!exists) {
        // Booked first, under a lock, so two clips asked at once cannot both pass the cap.
        const reservation = await deps.reserve(cost)
        if (!reservation) {
          throw new GenerationError(
            `A clip costs US$${cost} and would pass the video month cap of US$${config.monthlyCapUsd}`,
          )
        }
        let url: string
        try {
          url = await deps.client.generate({
            prompt,
            aspectRatio: '9:16',
            seconds: CLIP_SECONDS,
          })
        } catch (error) {
          // Only a refusal at submission proves no charge; any later failure may still be billed.
          if (error instanceof FalRefusedError) await deps.release(reservation)
          throw error
        }
        await mkdir(deps.cacheDir, { recursive: true })
        await writeFile(cached, await deps.download(url))
      }
      await copyFile(cached, target)
    },
  }
}

/** The clip generator for a project from the environment, or the reason it is off. */
export function clipGeneratorFor(
  db: Database,
  projectId: string,
  {
    env = process.env,
    cacheDir,
    signal,
  }: { env?: NodeJS.ProcessEnv; cacheDir: string; signal?: AbortSignal },
) {
  const config = generatorConfig(env)
  if ('off' in config) return config
  return clipGenerator(config, {
    cacheDir,
    client: falVideo({ key: config.key, model: config.model, signal }),
    spentThisMonth: () => falSpentThisMonth(db, new Date()),
    reserve: async (costUsd) =>
      reserveFalSpend(db, {
        projectId,
        model: config.model,
        costUsd,
        capUsd: config.monthlyCapUsd,
      }),
    release: (reservation) => releaseFalSpend(db, reservation),
    download: async (url) => {
      const res = await fetch(url, { signal })
      if (!res.ok) throw new GenerationError(`Downloading the clip from fal answered ${res.status}`)
      return new Uint8Array(await res.arrayBuffer())
    },
  })
}

export type ClipGenerator = ReturnType<typeof clipGenerator>

const monthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))

/** What fal cost this calendar month (UTC), every project together, since they share one key. */
async function falSpentThisMonth(db: Database, now: Date): Promise<number> {
  const [row] = await db
    .select({ usd: sql<number>`coalesce(sum(${usageEvents.costUsd}), 0)::float8` })
    .from(usageEvents)
    .where(and(eq(usageEvents.provider, 'fal'), gte(usageEvents.at, monthStart(now))))
  return row?.usd ?? 0
}

/**
 * Books a clip's cost in the usage ledger if it fits under the month cap, and returns the booking.
 * A transaction lock makes concurrent bookings take turns, so the sum each one reads includes the
 * others.
 */
export async function reserveFalSpend(
  db: Database,
  opts: { projectId: string; model: string; costUsd: number; capUsd: number; now?: Date },
): Promise<string | null> {
  const now = opts.now ?? new Date()
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('fal-month-cap'))`)
    const spent = await falSpentThisMonth(tx as unknown as Database, now)
    if (spent + opts.costUsd > opts.capUsd) return null
    const [row] = await tx
      .insert(usageEvents)
      .values({
        projectId: opts.projectId,
        agent: 'video',
        kind: 'api',
        provider: 'fal',
        model: opts.model,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: opts.costUsd,
        at: now,
      })
      .returning({ id: usageEvents.id })
    return row!.id
  })
}

/** Removes a booking for a clip fal never queued. */
export async function releaseFalSpend(db: Database, reservation: string) {
  await db.delete(usageEvents).where(eq(usageEvents.id, reservation))
}
