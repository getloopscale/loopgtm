/**
 * A video made by the studio (studio.ts): the project's kit files read from the database, the film
 * directed on Modal, its blocking checks enforced, its stills looked at against the kit's imagery
 * rules, and the 9:16 file stored where the render service would have put it.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import type { BrandKit } from '../../shared/brand'
import { readAsset } from '../brand/store'
import type { Database } from '../db'
import { videos, type VideoVariant } from '../db/schema'
import type { ModelImage } from '../models/run'
import type { GitHubRepo } from '../publishers/github'
import type { FilmPlan } from '../../shared/film-plan'
import type { PlanStory } from '../story/plan'
import type { Narrator } from './narrate'
import { withTeamRules } from '../team/rules'
import { reviewWarnings, type StillReview } from './review'
import type { FilmScreen } from './screens'
import { studioAvatars } from './studio-avatars'
import {
  STUDIO_MODEL,
  StudioError,
  studioBrief,
  studioChecks,
  studioFiles,
  type Studio,
  type StudioFont,
  type StudioInput,
  type StudioLogo,
  type StudioVoiceLine,
} from './studio'

/** The studio returns the 9:16 film only; it is stored under the name the render service uses. */
const STUDIO_FILE = '9x16.mp4'
const LEASE_SECONDS = 300
const HEARTBEAT_MS = 2 * 60 * 1000

export type Reviewer = (input: {
  system: string
  message: string
  images: ModelImage[]
  parts: string[]
}) => Promise<StillReview>

type FilmOptions = {
  db: Database
  video: { id: string; topic: string | null }
  project: {
    id: string
    name: string
    siteUrl: string
    language: string
    videoCtaUrl: string | null
  }
  /** The real screens the owner approved, which the film must use for the product. */
  screens?: FilmScreen[]
  kit: BrandKit
  strategy: string
  /** What the story of the film is planned from and checked against. */
  storySources: string
  planStory: PlanStory
  repo: GitHubRepo
  studio: Studio
  folder: string
  review: Reviewer
  /** The project's narrator and voice; without it the film has no voice. */
  narrate?: { narrator: Narrator; voiceId: string }
  signal?: AbortSignal
  extendLease: (seconds?: number) => Promise<void>
}

/**
 * Speaks the plan's voice-over before the studio starts, so the film is cut to the voice: the hook
 * as written, then each line. Returns the lines with their length, or why the film has none.
 */
export async function speakPlan(
  plan: FilmPlan,
  narrate: { narrator: Narrator; voiceId: string },
  dir: string,
): Promise<{ lines: StudioVoiceLine[] } | { silent: string }> {
  const lines = plan.concept.voiceover
  const said = [plan.hook, ...lines]
  await mkdir(dir, { recursive: true })
  const spoken = await narrate.narrator.speak(
    { hook: plan.hook, scenes: lines.slice(0, -1), close: lines.at(-1)! },
    { voiceId: narrate.voiceId, dir },
  )
  if ('silent' in spoken) return spoken
  const seconds = [
    spoken.narration.spoken.hook,
    ...spoken.narration.spoken.scenes,
    spoken.narration.spoken.close,
  ]
  return {
    lines: await Promise.all(
      spoken.files.map(async (file, i) => ({
        text: said[i]!,
        seconds: seconds[i]!,
        bytes: await readFile(join(dir, file)),
      })),
    ),
  }
}

type Check = NonNullable<VideoVariant['checks']>[number]

/** A film the voice cap left silent says so on its card. */
function voiceChecks(
  voice: { lines: StudioVoiceLine[] } | { silent: string } | undefined,
): Check[] {
  return voice && 'silent' in voice
    ? [{ check: 'voice', status: 'warn', detail: voice.silent }]
    : []
}

async function projectAsset(db: Database, projectId: string, id: string, kind: 'font' | 'logo') {
  const asset = await readAsset(db, id)
  if (!asset || asset.projectId !== projectId || asset.kind !== kind) {
    throw new StudioError(
      `The brand kit names ${kind} ${id}, which is not a ${kind} of the project`,
    )
  }
  return asset
}

/** The kit's font files whose licence allows video, and its two logos, read from the database. */
async function kitFiles(db: Database, projectId: string, kit: BrandKit) {
  const fonts: StudioFont[] = []
  for (const [role, font] of [
    ['sans', kit.fonts.sans],
    ['mono', kit.fonts.mono],
  ] as const) {
    if (!font || font.licence === 'unknown') continue
    for (const file of font.files) {
      const asset = await projectAsset(db, projectId, file.assetId, 'font')
      fonts.push({
        role,
        family: font.family,
        format: file.format,
        weight: file.weight,
        style: file.style,
        bytes: asset.bytes,
      })
    }
  }
  const logos: { onLight?: StudioLogo; onDark?: StudioLogo } = {}
  for (const side of ['onLight', 'onDark'] as const) {
    const id = kit.logos[side]
    if (!id) continue
    const asset = await projectAsset(db, projectId, id, 'logo')
    logos[side] = { bytes: asset.bytes, mimeType: asset.mimeType }
  }
  return { fonts, logos }
}

/** What the reviewer is asked about the studio's stills: only the kit's imagery rules. */
export function kitReviewPrompt(kit: BrandKit, stills: { at: number }[]) {
  const banned = [
    ...kit.imagery.banned,
    '3D objects',
    'gradients',
    'glow',
    'glass',
    'cards floating with soft shadows',
    'a picture that is neither a symbol of the kit, an avatar of one of the agents, nor a real screen of the product',
  ]
  const system = [
    'You are the video agent of LoopGTM, checking a finished vertical marketing film against its brand kit. Each attached image is a still of the film at the time given.',
    `The brand never shows: ${banned.join('; ')}.`,
    'Hand-drawn symbols, the flat round avatars of the agents, flat colour grounds, real screens shown flat, drawn underlines, circles and arrows are the brand on purpose: never report them.',
    'Report only a still that shows something the brand never shows, naming the still and what it shows. Answer "ok" with no problems when no still does, which is the usual answer. The film is finished, so the fix is what the next film should do instead.',
    'Finish by calling submit_result.',
  ].join('\n')
  const parts = stills.map((_, i) => `still ${i + 1}`)
  const message = [
    '## The stills',
    ...stills.map((s, i) => `Image ${i + 1}: ${parts[i]} (at ${s.at.toFixed(1)} s)`),
  ].join('\n')
  return { system, message, parts }
}

/**
 * Makes the video in the studio and marks it ready. Throws StudioError for anything the render
 * service can still make up for: the studio unreachable or failing, or a film that failed a check.
 */
export async function filmInStudio(o: FilmOptions): Promise<string> {
  const { fonts, logos } = await kitFiles(o.db, o.project.id, o.kit)
  await o.extendLease(LEASE_SECONDS)
  const plan = await o.planStory({
    project: o.project,
    topic: o.video.topic,
    sources: o.storySources,
    ctaUrl: o.project.videoCtaUrl ?? o.project.siteUrl,
    signal: o.signal,
  })
  const voice = o.narrate ? await speakPlan(plan, o.narrate, join(o.folder, 'voice')) : undefined
  const avatars = await studioAvatars(o.db, o.project.id)
  const input: StudioInput = {
    plan,
    project: { ...o.project, ctaUrl: o.project.videoCtaUrl },
    topic: o.video.topic,
    strategy: o.strategy,
    kit: o.kit,
    fonts,
    logos,
    avatars,
    screens: o.screens ?? [],
    voice: voice && 'lines' in voice ? voice.lines : undefined,
  }
  const files = studioFiles(input)
  const brief = await withTeamRules(o.db, o.project.id, studioBrief(input, files))
  const token = typeof o.repo.token === 'function' ? await o.repo.token() : o.repo.token

  // The film takes most of an hour; the task keeps its lease while it waits.
  const heartbeat = setInterval(() => {
    o.extendLease(LEASE_SECONDS).catch((error: unknown) => {
      console.warn(
        `Could not extend the lease of video ${o.video.id}: ${error instanceof Error ? error.message : String(error)}`,
      )
    })
  }, HEARTBEAT_MS)
  let result
  try {
    await o.extendLease(LEASE_SECONDS)
    result = await o.studio.make(
      {
        repo: { owner: o.repo.owner, name: o.repo.name, ref: o.repo.base, token },
        files,
        brief,
        model: STUDIO_MODEL,
      },
      o.signal,
    )
  } finally {
    clearInterval(heartbeat)
  }

  const failed = result.checks.filter((c) => c.status === 'fail')
  if (failed.length > 0) {
    throw new StudioError(
      `The film failed its checks: ${failed.map((c) => `${c.check}: ${c.detail}`).join('; ')}`,
    )
  }

  const prompt = kitReviewPrompt(o.kit, result.stills)
  const looked = await o.review({
    system: prompt.system,
    message: prompt.message,
    parts: prompt.parts,
    images: result.stills.map((s) => ({
      data: Buffer.from(s.png).toString('base64'),
      mimeType: 'image/png' as const,
    })),
  })

  await mkdir(o.folder, { recursive: true })
  await writeFile(join(o.folder, STUDIO_FILE), result.video)
  const variants: VideoVariant[] = [
    {
      ratio: '9:16',
      file: STUDIO_FILE,
      bytes: result.video.byteLength,
      checks: [...studioChecks(result), ...reviewWarnings(looked), ...voiceChecks(voice)],
    },
  ]
  const title = o.video.topic ?? `${o.project.name} film`
  await o.db
    .update(videos)
    .set({
      state: 'ready',
      title,
      brief,
      script: plan,
      variants,
      error: null,
      updatedAt: new Date(),
    })
    .where(eq(videos.id, o.video.id))
  return `The studio made "${title}" in 9:16 (${Math.round(result.seconds)} s).`
}
