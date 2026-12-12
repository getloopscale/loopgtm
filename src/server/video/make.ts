/**
 * The video agent (module 18). Videos are rendered from code with real material, the project's
 * own site and brand, because generated footage looks generic; a paid clip is the exception
 * (`generate.ts`).
 *
 * It takes phone screenshots of the project's own site, writes a script that uses them, and renders
 * the same video in each aspect ratio. Every scene shows the real site; the model writes the words
 * and the order, never the frames. The colours and the font come from the project's brand kit; only
 * a project without one lets the model choose them, as before kits.
 */
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { and, desc, eq, inArray } from 'drizzle-orm'

import type { BrandKit } from '../../shared/brand'
import type { TaskContext } from '../automations/tasks'
import { activeKitFonts } from '../brand/style'
import type { Database } from '../db'
import { documents, projects, videos, type VideoVariant } from '../db/schema'
import { runForResult } from '../models/run'
import { retryOnNoResult } from '../models/settle'
import {
  GENERATED,
  RATIOS,
  buildComposition,
  kitVideoBrand,
  scriptSchema,
  type Ratio,
  type VideoScript,
} from './composition'
import { clipGeneratorFor, type ClipGenerator } from './generate'
import { ratioFolder, rendererClient, type Renderer } from './renderer'

const SHOTS = 5
/** Enough of each strategy document to know the personas, the voice and the colours. */
const DOCUMENT_CHARS = 4000
/** One render takes about 30 s on the production server (2026-12-04); this covers a slow one. */
const LEASE_PER_RENDER_SECONDS = 300

/** Where video folders live: `LOOPGTM_VIDEOS_DIR`, or `storage/videos` in the working directory. */
export function videosDir(env: NodeJS.ProcessEnv = process.env) {
  return env.LOOPGTM_VIDEOS_DIR ?? join(process.cwd(), 'storage', 'videos')
}

/** Records a video to make and starts the job that makes it. */
export async function queueVideo(
  db: Database,
  input: { projectId: string; topic?: string },
  enqueue: (videoId: string) => Promise<unknown>,
) {
  const [row] = await db
    .insert(videos)
    .values({ projectId: input.projectId, topic: input.topic ?? null })
    .returning()
  await enqueue(row!.id)
  return row!
}

type Deps = {
  renderer?: Pick<Renderer, 'shots' | 'render'>
  write?: (
    prompt: { system: string; message: string },
    shotRefs: string[],
    opts: { generated: boolean; kit: boolean },
  ) => Promise<VideoScript>
  dir?: string
  /** The paid clip; `{ off }` when it is not configured. */
  generator?: ClipGenerator | { off: string }
}

const CLIP_FILE = 'gen-1.mp4'

/** What a generated clip never shows, kit or not: models draw garbled text and invent people. */
const CLIP_BANNED = ['text', 'logo', 'interface', 'real person']

/** `a, b or c`. */
const orList = (items: string[]) =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} or ${items.at(-1)}`

/** The lines of the system prompt that hold the kit's imagery and motion rules. */
function kitRules(kit: BrandKit) {
  return [
    ...(kit.imagery.banned.length
      ? [
          `The brand never shows: ${kit.imagery.banned.join('; ')}. No caption, scene or clip prompt may show or describe any of them.`,
        ]
      : []),
    ...(kit.motion.rules.length ? [`The brand's motion rules: ${kit.motion.rules.join(' ')}`] : []),
  ]
}

/** The instruction for the one generated clip, with what it must never show and how it moves. */
function clipInstruction(kit: BrandKit | undefined) {
  const banned = [...new Set([...CLIP_BANNED, ...(kit?.imagery.banned ?? [])])]
  const motion = kit?.motion.rules.length
    ? ` Its camera move follows the brand's motion rules: ${kit.motion.rules.join(' ')}`
    : ''
  return `Only when no screenshot can show what a scene needs (a place, an object, a mood), that one scene may use the shot "${GENERATED}" with a "prompt" for a 5 second silent clip: describe the shot and the camera move, with no ${orList(banned)} in it.${motion} It is paid, so use it at most once and only when it makes the story clearer.`
}

export async function runMakeVideo(
  videoId: string,
  { db, signal, extendLease }: TaskContext,
  deps: Deps = {},
): Promise<string> {
  const [video] = await db.select().from(videos).where(eq(videos.id, videoId))
  if (!video) throw new Error(`Video ${videoId} does not exist`)
  const [project] = await db.select().from(projects).where(eq(projects.id, video.projectId))
  if (!project) throw new Error(`Project ${video.projectId} does not exist`)
  const renderer = deps.renderer ?? rendererClient({ signal })
  const root = deps.dir ?? videosDir()
  const folder = join(root, video.id)
  const generator =
    deps.generator ??
    clipGeneratorFor(db, project.id, { cacheDir: join(root, 'cache', project.id), signal })

  try {
    // Read first, so a kit that names another project's font fails before anything is paid for.
    const found = await activeKitFonts(db, project.id)
    const kit = found?.kit
    const brand = found ? kitVideoBrand(found.kit, found.fontBytes) : undefined
    const docs = await db
      .select()
      .from(documents)
      .where(
        and(
          eq(documents.projectId, project.id),
          inArray(documents.kind, [
            'marketing-strategy',
            'content-strategy',
            'brand-voice',
            'design-guide',
          ]),
        ),
      )
    const ready = docs.filter((d) => d.state === 'ready' && d.content)
    if (!ready.some((d) => d.kind === 'marketing-strategy')) {
      throw new Error(
        'The marketing strategy, with its personas, is not written yet: run the strategy agent first',
      )
    }

    await mkdir(folder, { recursive: true })
    await extendLease()
    const shots = await renderer.shots(video.id, project.siteUrl, SHOTS)
    if (shots.length === 0) throw new Error(`No screenshot of ${project.siteUrl} showed any text`)

    const generated = !('off' in generator) && (await generator.available())
    const language = project.language === 'pt-BR' ? 'Brazilian Portuguese' : 'English'
    const system = [
      'You are the video agent of LoopGTM. You write the script of a short vertical video for TikTok and Instagram Reels about the project, for one of its personas.',
      'The video shows real screenshots of the project site, one per scene, in a phone frame, with your caption under it. Pick the shots that tell one story, in the order that tells it (one to four scenes).',
      'The hook is one to three short lines (each at most 32 characters) that stop a scroll: a problem the persona has, in their words. The close is one line with what to do next.',
      'Say only what the shot or the strategy documents show. Never invent a number, a customer, a price, a feature or a result.',
      'A highlight is a few words of its caption, copied exactly, that the video colours.',
      ...(kit
        ? kitRules(kit)
        : [
            'Take the palette (ground, ink and accent as six digit hex codes) and the font family from the design guide when it names them; otherwise choose a dark ground, a light ink and one accent. Give "font" only when it is a Google Fonts family.',
          ]),
      ...(generated ? [clipInstruction(kit)] : []),
      `Write the hook, the captions and the close in ${language}.`,
      'Finish by calling submit_result with the script.',
    ].join('\n')
    const message = [
      video.topic ? `## What the video is about\n${video.topic}\n` : '',
      ...ready.map((d) => `## Document: ${d.kind}\n${d.content!.slice(0, DOCUMENT_CHARS)}\n`),
      '## Screenshots of the site',
      ...shots.map((s) => `${s.ref}: ${s.text}`),
    ].join('\n')
    const refs = shots.map((s) => s.ref)
    const write =
      deps.write ??
      (async (prompt, shotRefs, opts) => {
        const run = await retryOnNoResult(
          () =>
            runForResult({
              name: 'video-script',
              ledger: { agent: 'video', projectId: project.id },
              ...prompt,
              schema: scriptSchema(shotRefs, opts),
              signal,
            }),
          { signal },
        )
        return run.result
      })
    const opts = { generated, kit: Boolean(kit) }
    const script = scriptSchema(refs, opts).parse(await write({ system, message }, refs, opts))
    await db
      .update(videos)
      .set({
        title: script.title,
        persona: script.persona,
        brief: script.brief,
        script,
        updatedAt: new Date(),
      })
      .where(eq(videos.id, video.id))

    const clipScene = script.scenes.find((s) => s.shot === GENERATED)
    if (clipScene && !('off' in generator)) {
      await extendLease(LEASE_PER_RENDER_SECONDS * 2)
      await generator.make(clipScene.prompt!, join(folder, CLIP_FILE))
    }

    const siteHost = new URL(project.siteUrl).host.replace(/^www\./, '')
    const variants: VideoVariant[] = []
    for (const ratio of Object.keys(RATIOS) as Ratio[]) {
      const sub = join(folder, ratioFolder(ratio))
      await mkdir(sub, { recursive: true })
      await writeFile(
        join(sub, 'index.html'),
        buildComposition({
          script,
          shots,
          ratio,
          siteHost,
          clip: clipScene ? CLIP_FILE : undefined,
          brand,
        }),
      )
      for (const font of brand?.fontFiles ?? []) await writeFile(join(sub, font.file), font.bytes)
      for (const scene of script.scenes) {
        const file =
          scene.shot === GENERATED ? CLIP_FILE : shots.find((s) => s.ref === scene.shot)!.file
        await copyFile(join(folder, file), join(sub, file))
      }
      await extendLease(LEASE_PER_RENDER_SECONDS)
      const rendered = await renderer.render(video.id, ratio)
      variants.push({ ratio, file: rendered.file, bytes: rendered.bytes })
    }
    await db
      .update(videos)
      .set({ state: 'ready', variants, error: null, updatedAt: new Date() })
      .where(eq(videos.id, video.id))
    const names = variants.map((v) => v.ratio)
    return `Rendered "${script.title}" in ${names.slice(0, -1).join(', ')} and ${names.at(-1)}.`
  } catch (error) {
    await db
      .update(videos)
      .set({
        state: 'failed',
        variants: [],
        error: error instanceof Error ? error.message : String(error),
        updatedAt: new Date(),
      })
      .where(eq(videos.id, video.id))
    throw error
  }
}

export async function listVideos(db: Database, projectId: string) {
  return db
    .select()
    .from(videos)
    .where(eq(videos.projectId, projectId))
    .orderBy(desc(videos.createdAt))
}
