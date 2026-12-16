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
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { and, desc, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'

import type { BrandKit } from '../../shared/brand'
import { storySchema } from '../../shared/story'
import { STORY_FIELD, storyMethod } from '../story/method'
import { storyPlanner, type PlanStory } from '../story/plan'
import {
  storyLines,
  StoryRefusedError,
  storyReviewer,
  writeReviewed,
  type ReviewStory,
} from '../story/review'
import type { TaskContext } from '../automations/tasks'
import { activeKitFonts } from '../brand/style'
import type { Database } from '../db'
import { documents, geoProfiles, projects, videos, type VideoVariant } from '../db/schema'
import { runForResult, type ModelImage } from '../models/run'
import { retryOnNoResult } from '../models/settle'
import { readAsset } from '../brand/store'
import {
  GENERATED,
  MAX_SCENES,
  openingHeadline,
  MIN_SCENES,
  RATIOS,
  buildComposition,
  kitVideoBrand,
  scriptSchema,
  narratedTimeline,
  soundCues,
  timeline,
  videoLogoId,
  type Narration,
  type Ratio,
  type Shot,
  type SoundCue,
  type VideoScript,
} from './composition'
import { defaultBrowserService, type BrowserService } from '../browser/service'
import { captureApp, deniedPhrase, type AppCaptureOptions } from './app-capture'
import { clipGeneratorFor, type ClipGenerator } from './generate'
import { narratorFor, type Narrator } from './narrate'
import { filmInStudio } from './studio-film'
import { modalStudio, StudioError, type Studio } from './studio'
import { projectSiteRepo } from '../publishers/project-repo'
import { latestTrendBrief, runTrendCheck, trendBriefText } from '../trends/brief'
import type { GitHubRepo } from '../publishers/github'
import { withTeamRules } from '../team/rules'
import { ratioFolder, rendererClient, type Renderer } from './renderer'
import {
  reviewPrompt,
  reviewSchema,
  reviewWarnings,
  revisionNote,
  stillTimes,
  type StillReview,
} from './review'
import { siteLabel } from '../../shared/site'
import { filmScreens, screensText } from './screens'

/** How far down the site page the capture goes, in phone screens. */
const SCREENS = 6
/** The spoken lines and score of a narrated video, read by the render service (mix.mjs). */
const SOUNDTRACK_FILE = 'soundtrack.json'
/** What the renderer mixes into each ratio's render, as its mix.mjs reads soundtrack.json. */
type Soundtrack = {
  voice?: { file: string; at: number }[]
  music?: string
  cues: Record<string, SoundCue[]>
}
/** Pages of a signed-in app the tour opens after its start page. */
const APP_PAGES = 3
/** Enough of each strategy document to know the personas, the voice and the colours. */
const DOCUMENT_CHARS = 4000
/** One render takes about 30 s on the production server (2026-12-04); this covers a slow one. */
const LEASE_PER_RENDER_SECONDS = 300

/** Where video folders live: `LOOPGTM_VIDEOS_DIR`, or `storage/videos` in the working directory. */
export function videosDir(env: NodeJS.ProcessEnv = process.env) {
  return env.LOOPGTM_VIDEOS_DIR ?? join(process.cwd(), 'storage', 'videos')
}

/** A script as its viewer gets it: what is on screen, then what is said. */
function scriptText(script: VideoScript): string {
  return [
    `Hook: ${script.hook.join(' ')}`,
    ...(script.hookSay ? [`Said: ${script.hookSay}`] : []),
    ...script.scenes.flatMap((scene, i) => [
      `Scene ${i + 1} (${scene.shot}${scene.focus ? ` ${scene.focus}` : ''}): ${scene.caption}`,
      ...(scene.say ? [`Said: ${scene.say}`] : []),
    ]),
    `Close: ${script.close}`,
    ...(script.closeSay ? [`Said: ${script.closeSay}`] : []),
  ].join('\n')
}

/** Records a video to make and starts the job that makes it. */
/** The project's trend brief of the week as text, read again when there is none. */
async function trendText(db: Database, projectId: string, signal?: AbortSignal): Promise<string> {
  try {
    const row =
      (await latestTrendBrief(db, projectId)) ?? (await runTrendCheck(db, projectId, { signal }))
    return trendBriefText(row.brief, row.createdAt)
  } catch (error) {
    if (signal?.aborted) throw error
    const reason = error instanceof Error ? error.message : String(error)
    console.error(
      JSON.stringify({ level: 'error', msg: 'video.trend_check_failed', projectId, reason }),
    )
    return `### Trend brief\nNo trend brief this time: ${reason}`
  }
}

export async function queueVideo(
  db: Database,
  input: { projectId: string; topic?: string; language?: VideoLanguage },
  enqueue: (videoId: string) => Promise<unknown>,
) {
  const [row] = await db
    .insert(videos)
    .values({
      projectId: input.projectId,
      topic: input.topic ?? null,
      language: input.language ?? null,
    })
    .returning()
  await enqueue(row!.id)
  return row!
}

/** The languages every video is made in, one version each, Portuguese first. */
export const VIDEO_LANGUAGES = ['pt-BR', 'en'] as const
export type VideoLanguage = (typeof VIDEO_LANGUAGES)[number]

/**
 * Queues one version of a video per language in `VIDEO_LANGUAGES`, each its own render job, so a
 * film never ships in only one of the languages the audience reads.
 */
export async function queueVideoVersions(
  db: Database,
  input: { projectId: string; topic?: string },
  enqueue: (videoId: string) => Promise<unknown>,
) {
  const made = []
  for (const language of VIDEO_LANGUAGES)
    made.push(await queueVideo(db, { ...input, language }, enqueue))
  return made
}

type Deps = {
  /** The week's trend brief as text for the story; read or written by the trend check by default. */
  trends?: (projectId: string) => Promise<string>
  renderer?: Pick<Renderer, 'shots' | 'render' | 'stills'>
  write?: (
    prompt: { system: string; message: string },
    shots: Shot[],
    opts: { generated: boolean; kit: boolean; voice: boolean; story: boolean },
  ) => Promise<VideoScript>
  /** Who reads the story of a script; the instance's model by default. */
  reviewStory?: ReviewStory
  /** Who plans the story of a studio film; the instance's model by default. */
  planStory?: PlanStory
  dir?: string
  /** The paid clip; `{ off }` when it is not configured. */
  generator?: ClipGenerator | { off: string }
  /** The bots' browser that films a signed-in app; null when the instance has none. */
  browser?: BrowserService | null
  captureApp?: (options: AppCaptureOptions) => Promise<Shot[]>
  /** The narrator; `{ off }` when the instance has no ElevenLabs key. */
  narrator?: Narrator | { off: string }
  /** Looks at a still of each part of the cut, in `parts` order, and says what to fix. */
  /** The studio that directs a film on Modal; `{ off }` when the instance has none. */
  studio?: Studio | { off: string }
  /** The project's repository with a token, for the studio to clone. */
  siteRepo?: (db: Database, projectId: string) => Promise<GitHubRepo | { missing: string }>
  review?: (input: {
    system: string
    message: string
    images: ModelImage[]
    parts: string[]
  }) => Promise<StillReview>
}

/**
 * A shot with the elements that say their data is made up set apart: no scene can frame them, and
 * the script is refused if a framing or a pan would show them.
 */
function withoutDenied(shot: Shot): Shot {
  const denied = shot.elements.flatMap((e) => {
    const phrase = deniedPhrase(e.text)
    return phrase ? [{ text: phrase, box: e.box }] : []
  })
  return {
    ...shot,
    elements: shot.elements.filter((e) => deniedPhrase(e.text) === null),
    ...(denied.length ? { denied } : {}),
  }
}

const CLIP_FILE = 'gen-1.mp4'

/** A rendered file failed a check of its channel, so the video is not handed over as ready. */
export class VideoQualityError extends Error {
  override name = 'VideoQualityError'
}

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

/** Whether a text names a brand, as a whole word and in any case. */
function names(text: string, brand: string) {
  const escaped = brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'iu').test(text)
}

/** The captures whose opening headline names a competitor, marked so no video opens on them. */
function markOpenings(shots: Shot[], competitors: string[]): Shot[] {
  return shots.map((shot) => {
    const headline = openingHeadline(shot)?.text ?? ''
    const brand = competitors.find((c) => c.trim() && names(headline, c.trim()))
    return brand ? { ...shot, opensOn: brand } : shot
  })
}

/** A capture as the script writer reads it: its ref, then each element it may frame. */
const shotLines = (s: Shot) => [
  `${s.ref}${s.opensOn ? ` (never the first scene: its opening headline names ${s.opensOn})` : ''}:`,
  ...s.elements.map((e) => {
    const tags = [e.kind, /\d/.test(e.text) ? 'number' : undefined].filter(Boolean)
    return `- ${e.id}${tags.length ? ` [${tags.join(', ')}]` : ''}: ${JSON.stringify(e.text)}`
  }),
]

export async function runMakeVideo(
  videoId: string,
  { db, signal, extendLease }: TaskContext,
  deps: Deps = {},
): Promise<string> {
  const [video] = await db.select().from(videos).where(eq(videos.id, videoId))
  if (!video) throw new Error(`Video ${videoId} does not exist`)
  const [owner] = await db.select().from(projects).where(eq(projects.id, video.projectId))
  if (!owner) throw new Error(`Project ${video.projectId} does not exist`)
  // A version is written in its own language; older videos have none and follow the project's.
  const project = { ...owner, language: video.language ?? owner.language }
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
    const logoId = kit ? videoLogoId(kit) : undefined
    const logoAsset = logoId ? await readAsset(db, logoId) : null
    if (logoId && (!logoAsset || logoAsset.projectId !== project.id || logoAsset.kind !== 'logo')) {
      throw new Error(`The brand kit names logo ${logoId}, which is not a logo of the project`)
    }
    const brand = found
      ? kitVideoBrand(found.kit, found.fontBytes, logoAsset ?? undefined)
      : undefined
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

    // A promo film is planned on what is spreading this week (trends/brief.ts). Without a brief the
    // film is still made, and its sources say why the trends are missing.
    const trends = await (deps.trends ?? ((id) => trendText(db, id, signal)))(project.id)

    const review =
      deps.review ??
      (async ({ system, message, images, parts }) => {
        const run = await retryOnNoResult(
          () =>
            runForResult({
              name: 'video-review',
              ledger: { agent: 'video', projectId: project.id },
              system,
              message,
              images,
              schema: reviewSchema(parts),
              signal,
            }),
          { signal },
        )
        return run.result
      })

    // The studio directs the film when the instance has it and the project has a kit and a
    // repository; whatever it cannot do, the render service below still does, and says why.
    let studioNote: string | undefined
    const studio = deps.studio ?? modalStudio()
    if (!('off' in studio) && kit) {
      const repo = await (deps.siteRepo ?? projectSiteRepo)(db, project.id)
      if ('missing' in repo) {
        studioNote = `The studio needs the project's repository, so the render service made this video: ${repo.missing}`
      } else {
        try {
          const screens = await filmScreens(db, project.id, project.language)
          // The film speaks in the project's voice when it has one and the instance can speak.
          const speaker = project.videoVoice
            ? (deps.narrator ??
              narratorFor(db, project.id, { cacheDir: join(root, 'cache', project.id), signal }))
            : undefined
          return await filmInStudio({
            db,
            video,
            screens,
            project,
            kit,
            strategy: ready
              .find((d) => d.kind === 'marketing-strategy')!
              .content!.slice(0, DOCUMENT_CHARS),
            storySources: [
              ...ready.map((d) => `### Document: ${d.kind}\n${d.content!}`),
              trends,
              screensText(screens),
            ]
              .filter(Boolean)
              .join('\n\n'),
            planStory: deps.planStory ?? storyPlanner({ review: deps.reviewStory }),
            repo,
            studio,
            folder,
            review,
            narrate:
              project.videoVoice && speaker && !('off' in speaker)
                ? { narrator: speaker, voiceId: project.videoVoice.voiceId }
                : undefined,
            signal,
            extendLease,
          })
        } catch (error) {
          if (!(error instanceof StudioError)) throw error
          studioNote = `The studio could not make this video, so the render service did: ${error.message}`
        }
      }
    }

    await mkdir(folder, { recursive: true })
    await extendLease()
    const siteShots = (await renderer.shots(video.id, project.siteUrl, SCREENS)).map(withoutDenied)
    if (siteShots.length === 0) {
      throw new Error(`No screenshot of ${project.siteUrl} showed any text`)
    }
    const appShots: Shot[] = []
    if (project.videoAppUrl && project.videoAppProfile) {
      const browser = deps.browser === undefined ? defaultBrowserService() : deps.browser
      if (!browser) {
        throw new Error(
          `The project films its app at ${project.videoAppUrl}, but the bots browser is not set up on this instance (LOOPGTM_BROWSER_URL)`,
        )
      }
      await extendLease()
      appShots.push(
        ...(
          await (deps.captureApp ?? captureApp)({
            service: browser,
            profile: project.videoAppProfile,
            appUrl: project.videoAppUrl,
            dir: folder,
            pages: APP_PAGES,
            screens: SCREENS,
          })
        ).map(withoutDenied),
      )
    }
    const [geo] = await db.select().from(geoProfiles).where(eq(geoProfiles.projectId, project.id))
    const shots = markOpenings(
      [...siteShots, ...appShots],
      geo?.competitors.map((c) => c.name) ?? [],
    )
    if (shots.every((s) => s.opensOn)) {
      throw new Error(
        `Every capture opens on a headline that names ${shots[0]!.opensOn}, a competitor in the GEO profile, and a video never opens on another brand`,
      )
    }

    const generated = !('off' in generator) && (await generator.available())
    // Narration is the project's choice; without a key on the instance the video stays silent and
    // its checks say so.
    const warnings: string[] = []
    const voice = project.videoVoice
    const narrate = voice
      ? (deps.narrator ??
        narratorFor(db, project.id, { cacheDir: join(root, 'cache', project.id), signal }))
      : undefined
    if (narrate && 'off' in narrate) {
      warnings.push(`Narration is on, but this instance cannot speak: ${narrate.off}`)
    }
    const voiced = Boolean(narrate && !('off' in narrate))
    const language = project.language === 'pt-BR' ? 'Brazilian Portuguese' : 'English'
    const instructions = [
      'You are the video agent of LoopGTM. You write the script of a short vertical video for TikTok, Instagram Reels and YouTube Shorts about the project, for one of its personas.',
      `The video shows the real site at phone size, edge to edge, with a camera that scrolls and moves onto one element per scene while your caption reads above it. Write ${MIN_SCENES} to ${MAX_SCENES} scenes that tell one story, in the order that tells it. Each scene names its capture ("shot") and the element the camera frames ("focus", an id from that capture's list such as "S1.3"); pick the element that proves the caption. Each scene frames a different element. Going down the page reads as a scroll, so keep that order and pick elements near each other: a jump of more than three screens becomes a cut.`,
      ...(appShots.length > 0
        ? [
            'Besides the site, you have screens of the product itself, signed in (refs A1, A2...). The strongest videos show the product doing the job: open on the problem with the site, then prove it on the app screens. Moving to another screen is a cut, so keep each screen for consecutive scenes.',
            'A scene on an app screen may show the product in use with "type": a short input (up to 40 characters, in the persona\'s words, no number the screens do not show) typed into the [field] it frames. Nothing reaches the app: the typing is drawn over the screen. Use it where it shows what the caption claims, at most twice in a video.',
          ]
        : []),
      'The hook is one or two short lines (each at most 24 characters) shown over the first screen from the first frame: a problem the persona has, in their words, or the result the video goes on to show. It only promises what the screens prove. The close is one line with what to do next; the site address is added under it, so do not write it.',
      "A caption is at most 72 characters: the viewer has to read it while the camera moves. It says what the framed element cannot say on its own (why it matters, what it does for the persona), never the element's own words again.",
      'Say only what the screens or the strategy documents show. Never invent a number, a customer, a price, a feature or a result. A number in the hook, a caption or the close must appear on a screen, written the same way.',
      'Sell the strongest real number. Compare the [number] elements and give a scene, framing it, to the most impressive one (the largest growth, the biggest count, the best rate); its caption sells it in a confident marketing voice and highlights it. Never change, round or invent a number, and never claim one thing caused another unless a screen says so.',
      'A highlight is a few words of its caption, copied exactly, that the video colours.',
      ...(kit
        ? kitRules(kit)
        : [
            'Take the palette (ground, ink and accent as six digit hex codes) and the font family from the design guide when it names them; otherwise choose a dark ground, a light ink and one accent. Give "font" only when it is a Google Fonts family.',
          ]),
      ...(generated ? [clipInstruction(kit)] : []),
      ...(voiced
        ? [
            'The video is narrated. Write what the narrator says: "hookSay" over the hook, "say" over each scene and "closeSay" over the close. Each is one or two short spoken sentences, at most 180 characters, that a person would say aloud: plain words, no symbols to read out, no list. A line adds to its caption instead of reading it out, and the highlight\'s first word is said in it, so the highlight lights up as the voice says it. A line talks about what its scene shows while it plays, never about something the video does not show: a scene that types starts its line as the typing starts, so it says first what is typed and only then what comes of it, and a line never promises a result no screen shows. A scene\'s caption and its line make the same point, the caption in fewer words: when you change one, change the other, so the screen never claims what the voice does not. A spoken number is the one a screen shows; only in speech you may round it to a round figure within 5% after "almost" or "over" (4,931 becomes "almost 5,000"). Captions and the screen keep the exact number.',
            ...(voice?.music
              ? [
                  'Give "music": a prompt for an instrumental score under the voice (genre, mood, tempo, instruments), with no lyrics, no artist and no song name.',
                ]
              : []),
          ]
        : []),
      `Write the hook, the captions and the close${voiced ? ', and the spoken lines,' : ''} in ${language}.`,
      `- The close sends the viewer to ${project.videoCtaUrl ?? project.siteUrl}.`,
      `- ${STORY_FIELD}`,
      'Finish by calling submit_result with the script.',
      '',
      storyMethod('film'),
    ].join('\n')
    const system = await withTeamRules(db, project.id, instructions)
    const message = [
      video.topic ? `## What the video is about\n${video.topic}\n` : '',
      ...ready.map((d) => `## Document: ${d.kind}\n${d.content!.slice(0, DOCUMENT_CHARS)}\n`),
      `${trends}\n`,
      '## Screens of the site, with the elements the camera can frame',
      ...siteShots.flatMap(shotLines),
      ...(appShots.length
        ? [
            '## Screens of the app, signed in, with the elements the camera can frame',
            ...appShots.flatMap(shotLines),
          ]
        : []),
    ].join('\n')
    const write =
      deps.write ??
      (async (prompt, captured, opts) => {
        const run = await retryOnNoResult(
          () =>
            runForResult({
              name: 'video-script',
              ledger: { agent: 'video', projectId: project.id },
              ...prompt,
              schema: scriptSchema(captured, opts),
              signal,
            }),
          { signal },
        )
        return run.result
      })
    const opts = { generated, kit: Boolean(kit), voice: voiced, story: true }
    const reviewStory = deps.reviewStory ?? storyReviewer({ projectId: project.id, signal })
    const draftScript = async (text: string): Promise<VideoScript> => {
      const parsed = scriptSchema(shots, opts).safeParse(
        await write({ system, message: text }, shots, opts),
      )
      if (!parsed.success) {
        throw new Error(`The video script was refused: ${z.prettifyError(parsed.error)}`)
      }
      return parsed.data
    }
    /** A script whose story the reviewer accepted, saved on the video. */
    const writeScript = async (text: string) => {
      const { written: script, problems } = await writeReviewed<VideoScript>({
        write: (feedback) => draftScript(feedback ? `${text}\n${feedback}` : text),
        piece: (s) => ({
          format: 'film',
          text: scriptText(s),
          story: storySchema.parse(s.story),
          sources: message,
        }),
        review: reviewStory,
      })
      if (problems.length > 0) throw new StoryRefusedError(problems)
      await db
        .update(videos)
        .set({
          title: script.title,
          persona: script.persona,
          brief: `${script.brief}\n\n${storyLines(storySchema.parse(script.story))}`,
          script,
          updatedAt: new Date(),
        })
        .where(eq(videos.id, video.id))
      return script
    }

    const siteHost = siteLabel(project.siteUrl)
    /**
     * Makes a script's clip and soundtrack and writes its composition in every ratio, ready for
     * stills and renders. Returns the narration the compositions follow and what it had to warn.
     */
    const cut = async (script: VideoScript) => {
      const notes: string[] = []
      const clipScene = script.scenes.find((s) => s.shot === GENERATED)
      if (clipScene && !('off' in generator)) {
        await extendLease(LEASE_PER_RENDER_SECONDS * 2)
        await generator.make(clipScene.prompt!, join(folder, CLIP_FILE))
      }

      let narration: Narration | undefined
      let spokenTrack: Pick<Soundtrack, 'voice' | 'music'> = {}
      await rm(join(folder, SOUNDTRACK_FILE), { force: true })
      if (narrate && !('off' in narrate)) {
        await extendLease(LEASE_PER_RENDER_SECONDS)
        const spoken = await narrate.speak(
          {
            hook: script.hookSay!,
            scenes: script.scenes.map((s) => s.say!),
            close: script.closeSay!,
          },
          { voiceId: voice!.voiceId, dir: folder },
        )
        if ('silent' in spoken) notes.push(spoken.silent)
        else {
          narration = spoken.narration
          const t = narratedTimeline(script, shots, narration.spoken, narration.scenes)
          const starts = [t.voice!.hook, ...t.voice!.scenes, t.voice!.close]
          let music: string | undefined
          if (voice!.music && script.music) {
            const score = await narrate.score(script.music, { seconds: t.total, dir: folder })
            if ('silent' in score) notes.push(score.silent)
            else music = score.file
          }
          spokenTrack = {
            voice: spoken.files.map((file, i) => ({ file, at: starts[i]! })),
            ...(music ? { music } : {}),
          }
        }
      }
      // Every video has a soundtrack: the sounds of what happens on screen in each ratio, which the
      // renderer synthesizes into a score, with the spoken lines and score of a narrated one.
      const t = narration
        ? narratedTimeline(script, shots, narration.spoken, narration.scenes)
        : timeline(script)
      const soundtrack: Soundtrack = {
        ...spokenTrack,
        cues: Object.fromEntries(
          (Object.keys(RATIOS) as Ratio[]).map((ratio) => [
            ratioFolder(ratio),
            soundCues(script, shots, ratio, t),
          ]),
        ),
      }
      await writeFile(join(folder, SOUNDTRACK_FILE), JSON.stringify(soundtrack))

      for (const ratio of Object.keys(RATIOS) as Ratio[]) {
        const sub = join(folder, ratioFolder(ratio))
        await mkdir(sub, { recursive: true })
        await writeFile(
          join(sub, 'index.html'),
          buildComposition({
            script,
            shots,
            ratio,
            name: project.name,
            siteHost,
            clip: clipScene ? CLIP_FILE : undefined,
            brand,
            narration,
          }),
        )
        for (const font of brand?.fontFiles ?? []) await writeFile(join(sub, font.file), font.bytes)
        if (brand?.logo) await writeFile(join(sub, brand.logo.file), brand.logo.bytes)
        const files = new Set(
          script.scenes.map((scene) =>
            scene.shot === GENERATED ? CLIP_FILE : shots.find((s) => s.ref === scene.shot)!.file,
          ),
        )
        for (const file of files) await copyFile(join(folder, file), join(sub, file))
      }
      return { narration, notes }
    }

    /** The review of a cut, from a 9:16 still of each part at the moment its text is whole. */
    const look = async (script: VideoScript, narration: Narration | undefined) => {
      const t = narration
        ? narratedTimeline(script, shots, narration.spoken, narration.scenes)
        : timeline(script)
      const stills = stillTimes(t)
      await extendLease(LEASE_PER_RENDER_SECONDS)
      const files = await renderer.stills(
        video.id,
        '9:16',
        stills.map((s) => s.at),
      )
      const images = await Promise.all(
        files.map(async (file) => ({
          data: (await readFile(join(folder, file))).toString('base64'),
          mimeType: 'image/jpeg' as const,
        })),
      )
      return review({ ...reviewPrompt(script, stills), images, parts: stills.map((s) => s.part) })
    }

    // The cut is looked at before the full render; one rewrite at most, so a reviewer that is never
    // satisfied costs one more script, not a loop, and what it still sees goes on the video.
    let script = await writeScript(message)
    let made = await cut(script)
    let looked = await look(script, made.narration)
    if (looked.verdict === 'fix') {
      script = await writeScript(message + revisionNote(looked.problems))
      made = await cut(script)
      looked = await look(script, made.narration)
    }

    const variants: VideoVariant[] = []
    for (const ratio of Object.keys(RATIOS) as Ratio[]) {
      await extendLease(LEASE_PER_RENDER_SECONDS)
      const rendered = await renderer.render(video.id, ratio)
      const failed = rendered.checks.filter((c) => c.status === 'fail')
      if (failed.length > 0) {
        throw new VideoQualityError(
          `The ${ratio} video failed its checks: ${failed.map((c) => `${c.check}: ${c.detail}`).join('; ')}`,
        )
      }
      const checks = [
        ...rendered.checks,
        ...(studioNote ? [{ check: 'engine', status: 'warn' as const, detail: studioNote }] : []),
        ...[...warnings, ...made.notes].map((detail) => ({
          check: 'narration',
          status: 'warn' as const,
          detail,
        })),
        ...reviewWarnings(looked),
      ]
      variants.push({ ratio, file: rendered.file, bytes: rendered.bytes, checks })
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
