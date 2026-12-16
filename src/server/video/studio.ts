/**
 * The video studio: Codex with the Astra model directs a 9:16 film on the project's own repository,
 * in the look of its brand kit, inside a Modal container (ops/studio/studio.py). This module builds
 * the job, calls the studio and turns what it measured into the checks a video carries.
 *
 * The studio runs with the Modal token the owner saved on the Setup page, or where the instance turns
 * it on in its environment (LOOPGTM_STUDIO=modal with MODAL_TOKEN_ID and MODAL_TOKEN_SECRET); anywhere
 * else the video falls back to the render service.
 */
import { ModalClient } from 'modal'
import { z } from 'zod'
import type { BrandKit } from '../../shared/brand'
import type { FilmPlan } from '../../shared/film-plan'
import { shapesToSvg } from '../brand/symbols'
import { storyMethod } from '../story/method'
import { siteLabel } from '../../shared/site'
import { planLines } from '../story/plan'
import { symbolPalette } from '../writer/cover'
import type { RenderCheck } from './renderer'
import { storedModalToken, type ModalToken } from './studio-token'

export const STUDIO_APP = 'loopgtm-studio'
export const STUDIO_FUNCTION = 'make_film'
export const STUDIO_MODEL = 'gpt-6.3-astra'
/** The studio's own limit is 45 minutes of directing plus the clone and the checks. */
export const STUDIO_TIMEOUT_MS = 60 * 60 * 1000
/** The folder inside the clone that holds the brand files and the film the studio returns. */
const STUDIO_DIR = '.loopgtm-studio'

export class StudioError extends Error {
  override name = 'StudioError'
}

export type StudioFont = {
  role: 'sans' | 'mono'
  family: string
  format: 'woff2' | 'ttf' | 'otf'
  weight: string
  style: 'normal' | 'italic'
  bytes: Uint8Array
}

export type StudioLogo = { bytes: Uint8Array; mimeType: string }

export type StudioInput = {
  /** `ctaUrl` is where the film sends people; null ends on the site. */
  project: { name: string; siteUrl: string; language: string; ctaUrl: string | null }
  topic: string | null
  /** The concept the film is directed from, judged and reviewed before the studio starts. */
  plan: FilmPlan
  /** The project's marketing strategy, with its personas; the studio reads it for the story. */
  strategy: string
  kit: BrandKit
  fonts: StudioFont[]
  logos: { onLight?: StudioLogo; onDark?: StudioLogo }
  /** The faces of the team's agents, shown beside their names whenever the film shows one. */
  avatars?: StudioAvatar[]
  /** Real screens of the product the owner approved; every product screen in the film is one. */
  screens?: StudioScreen[]
  /** The voice-over, in order: the hook, then each line; absent for a film with no voice. */
  voice?: StudioVoiceLine[]
}

/** One spoken line of the film, made before the studio starts: the film is cut to it. */
export type StudioVoiceLine = { text: string; seconds: number; bytes: Uint8Array }

export type StudioScreen = {
  name: string
  caption: string
  mimeType: string
  width: number
  height: number
  bytes: Uint8Array
  /** The text the screen shows; the numbers check accepts a number written here. */
  words?: string | null
}

export type StudioAvatar = { handle: string; name: string; role: string; svg: string }

export type StudioJob = {
  repo: { owner: string; name: string; ref: string; token?: string }
  files: Record<string, string>
  brief: string
  model: string
}

const LOGO_EXTENSIONS: Record<string, string> = {
  'image/svg+xml': 'svg',
  'image/png': 'png',
  'image/webp': 'webp',
}

const base64 = (bytes: Uint8Array | string) => Buffer.from(bytes).toString('base64')

const voiceFile = (i: number) => `voice/${String(i + 1).padStart(2, '0')}.mp3`

const screenFile = (s: { name: string; mimeType: string }) =>
  `screens/${s.name}.${s.mimeType === 'image/png' ? 'png' : 'jpg'}`

function logoFile(logo: StudioLogo, name: string) {
  const ext = LOGO_EXTENSIONS[logo.mimeType]
  if (!ext) throw new StudioError(`The brand kit's logo is ${logo.mimeType}, not SVG, PNG or WebP`)
  return `logos/${name}.${ext}`
}

/** The brand files the studio writes under `.loopgtm-studio/` in the clone, as base64. */
export function studioFiles(input: StudioInput): Record<string, string> {
  const { kit } = input
  const palette = symbolPalette(kit)
  const files: Record<string, string> = {}
  for (const symbol of kit.symbols) {
    files[`symbols/${symbol.name}.svg`] = base64(shapesToSvg(symbol, palette))
  }
  for (const font of input.fonts) {
    const family = font.family.replace(/\s+/g, '')
    files[`fonts/${family}-${font.weight.replace(' ', '-')}-${font.style}.${font.format}`] = base64(
      font.bytes,
    )
  }
  if (input.logos.onLight)
    files[logoFile(input.logos.onLight, 'on-light')] = base64(input.logos.onLight.bytes)
  if (input.logos.onDark)
    files[logoFile(input.logos.onDark, 'on-dark')] = base64(input.logos.onDark.bytes)
  const brand = {
    colors: kit.colors,
    fonts: { sans: kit.fonts.sans.family, mono: kit.fonts.mono?.family ?? null },
    videoMode: kit.video?.mode ?? 'light',
    symbols: kit.symbols.map((s) => ({ name: s.name, meaning: s.meaning, alt: s.alt })),
    imagery: kit.imagery,
  }
  for (const avatar of input.avatars ?? [])
    files[`avatars/${avatar.handle}.svg`] = base64(avatar.svg)
  for (const screen of input.screens ?? []) files[screenFile(screen)] = base64(screen.bytes)
  // The studio's numbers check reads this: a number on an approved screen is a fact of the source.
  const words = (input.screens ?? []).flatMap((s) => (s.words ? [`## ${s.name}\n${s.words}`] : []))
  if (words.length > 0) files['screens/words.txt'] = base64(words.join('\n\n'))
  for (const [i, line] of (input.voice ?? []).entries()) files[voiceFile(i)] = base64(line.bytes)
  files['brand.json'] = base64(JSON.stringify(brand, null, 2))
  return files
}

const list = (items: readonly string[]) =>
  items
    .filter(Boolean)
    .map((i) => `- ${i}`)
    .join('\n')

function paletteLine(mode: string, c: BrandKit['colors']['light']) {
  return `${mode}: background ${c.background}, surface ${c.surface}, line ${c.line}, text ${c.text}, muted ${c.textMuted}, accent ${c.accent}, accent fill ${c.accentFill}, on accent ${c.onAccent}.`
}

/** Where the end card sends people: the call to action, else the site, without www. */
function ctaAddress(project: StudioInput['project']): string {
  if (!project.ctaUrl) return siteLabel(project.siteUrl)
  const url = new URL(project.ctaUrl)
  return `${siteLabel(project.ctaUrl)}${url.hash}`
}

/**
 * The brief Codex directs from. It is the brief of the film the owner approved on 2026-12-14,
 * with the project's own brand, story and words in place of LoopScale's.
 */
export function studioBrief(input: StudioInput, files: Record<string, string>): string {
  const { kit, project } = input
  const language = project.language === 'pt-BR' ? 'Brazilian Portuguese' : 'English'
  const fontFiles = Object.keys(files).filter((f) => f.startsWith('fonts/'))
  const logoFiles = Object.keys(files).filter((f) => f.startsWith('logos/'))
  const mode = kit.video?.mode ?? 'light'
  return [
    `Make a launch film for ${project.name} (${project.siteUrl}) for TikTok, Instagram Reels and YouTube Shorts, using the real product in this repository. It must look like the ${project.name} brand and nothing in it may read as AI-generated slop.`,
    input.topic ? `\nWhat the film is about: ${input.topic}` : '',
    `\nWho it is for, from the project's marketing strategy:\n${input.strategy}`,
    `\nThe brand kit. Its files are in ${STUDIO_DIR}/ (brand.json, symbols/, fonts/, logos/):`,
    `- Never in a picture: ${kit.imagery.banned.join(', ') || 'nothing listed'}. Never use 3D objects, gradients, glow, glass or shadowed floating cards either.`,
    ...kit.imagery.rules.map((r) => `- ${r}`),
    `- An image is a mark or it is proof. A mark is one kit symbol on a flat colour, with the accent as the only colour inside it; proof is a diagram, a chart or a real screen of this product.`,
    input.screens?.length
      ? [
          `- Real screens. These are real screens of the product, approved by the owner. Every product screen in the film is one of them, shown as it is: never redraw, retype, translate or restyle a screen, and never show a product screen that is not on this list. Show them large and sharp, the way Anthropic's launch films show their product: full frame or nearly, flat and frontal, with a cursor that moves and clicks like a person's, a slow push-in to the detail that matters, and a drawn accent mark around the key word or number. A screen taller than the frame is panned, never shrunk to unreadable.`,
          ...input.screens.map(
            (s) => `  - ${STUDIO_DIR}/${screenFile(s)} (${s.width}x${s.height}): ${s.caption}`,
          ),
        ].join('\n')
      : '',
    `- Real screens are captured, never redrawn. Open ${project.siteUrl} in the installed Google Chrome (headless, 1080 wide), click through it as a person would, including any interactive demo it has, and record or screenshot what it really shows; use that footage for every product screen. A product screen rebuilt as text cards is a failed film.`,
    `- Use only the kit symbols (${STUDIO_DIR}/symbols/*.svg, meanings in brand.json) and never invent a picture. If the film needs one more drawing (an arrow, an underline, a circle around a result), draw it with roughjs in the same hand: ink ${kit.colors.light.text}, stroke 9 on a 400 canvas, roughness 1.3, bowing 1.1.`,
    `- Colours. ${paletteLine('Light', kit.colors.light)} ${paletteLine('Dark', kit.colors.dark)} The film's main mode is ${mode}.`,
    `- Type: ${kit.fonts.sans.family} for words${kit.fonts.mono ? `, ${kit.fonts.mono.family} for commands, ids and numbers` : ''}.${fontFiles.length ? ` Font files: ${fontFiles.map((f) => `${STUDIO_DIR}/${f}`).join(', ')}.` : ''}`,
    logoFiles.length ? `- Logo: ${logoFiles.map((f) => `${STUDIO_DIR}/${f}`).join(', ')}.` : '',
    input.avatars?.length
      ? [
          `- The agents' avatars. Whenever the film shows or names one of these agents, its avatar is on screen beside its name, every time: faces stop the scroll. They are the brand's characters, so they may move a little (a blink, a small bounce when one speaks) and stay flat:`,
          ...input.avatars.map(
            (a) => `  - ${a.name} (${a.role}): ${STUDIO_DIR}/avatars/${a.handle}.svg`,
          ),
        ].join('\n')
      : '',
    input.voice?.length
      ? [
          `\nThe voice-over, already recorded; the film is cut to it. Each line plays once, whole and in this order, starting at the beat it speaks for: the hook in the first second, then one line per beat. A beat lasts at least as long as its line plus 0.3 s, so nothing is cut off, and what a line talks about is on screen while it is said. Write the times you place them at in NOTES.md.`,
          ...input.voice.map(
            (line, i) =>
              `- ${STUDIO_DIR}/${voiceFile(i)} (${line.seconds.toFixed(1)} s): "${line.text}"`,
          ),
        ].join('\n')
      : '',
    `\nLook and motion:`,
    list([
      'Grounds are flat colour: mostly the main background, the other mode for contrast, and a full-frame accent fill for one or two beats at most. No gradient, vignette, glow, grain, bokeh, light rays or rings.',
      logoFiles.length
        ? 'A watermark of the logo sits in the background, very discreet: one logo, once per frame and never tiled or repeated in a row, large, at 3 to 5% opacity, on the flat grounds behind the content, never over a screen, a word or a face. A viewer notices it only when looking for it.'
        : '',
      'Symbols are drawn on stroke by stroke, as a pen would (animate the SVG paths in drawing order, the accent fill lands after the ink). Use them as chapter marks and transitions; a symbol can open into the next screen.',
      'Real screens stay flat and frontal: no perspective tilt, no floating cards with soft shadows, no glass. The camera is 2D: cut, push in, pan across a screen, crop to the detail that matters.',
      'Annotate the proof like a person marking a printout: a hand-drawn accent underline or highlighter behind the key word, a circle drawn around the result, an arrow drawn from one step to the next.',
      'Words are large, in ink on the background. Emphasis comes from the drawn accent mark behind a word, not from coloured or glowing text.',
      'Moves are short and decided: quick eased moves to start an action, a short settle, a still hold when something must be read. No bounce, elastic, spin, orbit, word-by-word pop, particles or lens effects.',
      input.voice?.length
        ? 'Sound is restrained: the voice-over above leads, an original instrumental score plays under it about 18 dB lower and rises a little only where no one speaks, with small dry sounds on the strokes, key presses and results; no cinematic risers or booms.'
        : 'Sound is restrained: an original instrumental score with small dry sounds on the strokes, key presses and results; no cinematic risers or booms, no voice.',
    ]),
    `\nThe concept this film tells, already judged and agreed; direct this one and no other:\n${planLines(input.plan)}`,
    `\n${storyMethod('film')}`,
    `\nHow the film tells it:`,
    list([
      'Follow one concrete case end to end, the way a user meets the product, instead of listing features. The same names and ids stay recognisable from one step to the next.',
      `Timing: the hook "${input.plan.hook}" and the brand are on screen in the first 3 s, word for word, then follow the beats above with their seconds.`,
      'The opening may stage the pain (a clock, a waiting prompt, an empty reply) without the product. A staged scene is never presented as a result or as a customer.',
      'Pick one discovery and direct attention to it. Hold each readable result about 1 to 1.2 s. Essential text is at least 44 px in the 1080 px frame; check it at phone size.',
      'Fill the vertical frame: scale screens, symbols and words so the frame reads as balanced, and keep the top 220 px and bottom 380 px free of essential text (the feed covers them).',
      `End with 2.5 to 3 s of a fully still card: the logo, the call to action, and ${ctaAddress(project)}.`,
      `60 to 75 seconds, 1080x1920, 30 fps. On-screen text in ${language}.`,
    ]),
    `\nRules:`,
    list([
      'Real screens and words from this repository only. Never invent a number, customer, price or result. Every number on screen must be written the same way somewhere in this repository as it was cloned or on one of the real screens above, and must never be presented as a result of the company or of a customer. A screen whose caption says it shows demo data shows a made-up company: show it as the product at work, never as a customer or a result.',
      'No "sample data" or "example" label on screen. Nothing may imitate another brand.',
      'If you use HyperFrames, keep HYPERFRAMES_TELEMETRY=0 and DO_NOT_TRACK=1 and never run its usage, feedback or billing commands.',
      "Never push, open pull requests or call any service other than package registries and this product's own pages.",
    ]),
    `\nWhat to hand back, all in ${STUDIO_DIR}/out/:`,
    list([
      'film.mp4: H.264, yuv420p, 1080x1920, 30 fps, AAC audio mastered to -14 LUFS integrated with true peak at or below -1 dBTP.',
      'onscreen.json: every text the film shows, as [{"at": seconds, "text": "..."}], so its numbers can be checked against the repository.',
      'NOTES.md: the shot list and how each asset was made.',
    ]),
    `\nThis machine has Chrome, Node.js 22, FFmpeg, Python 3 with NumPy, SciPy and Pillow, and network access for npm and pip. Review your render frame by frame at phone size against the kit rules above (any gradient, 3D, shadowed floating card, glow or invented picture is a defect), fix what you find, and render again before you finish.`,
  ]
    .filter(Boolean)
    .join('\n')
}

const checkSchema = z.object({
  check: z.string(),
  status: z.enum(['pass', 'warn', 'fail', 'skip']),
  detail: z.string(),
})

export const studioResultSchema = z.object({
  video: z.instanceof(Uint8Array),
  seconds: z.number().positive(),
  commit: z.string(),
  checks: z.array(checkSchema),
  onscreen: z.array(z.object({ at: z.number(), text: z.string() })),
  notes: z.string(),
  stills: z.array(z.object({ at: z.number(), png: z.instanceof(Uint8Array) })),
  elapsed: z.number(),
})

export type StudioResult = z.infer<typeof studioResultSchema>

/** The checks a studio film carries: what the studio measured, and that the studio made it. */
export function studioChecks(result: StudioResult): RenderCheck[] {
  return [
    ...result.checks,
    {
      check: 'engine',
      status: 'pass',
      detail: `Directed by the studio (${STUDIO_MODEL}) in ${Math.round(result.elapsed / 60)} min on commit ${result.commit.slice(0, 7)}`,
    },
  ]
}

/**
 * Fails unless Modal accepts the token and the studio app is deployed in its workspace, so a token
 * the Setup page saves is one the next video can use.
 */
export async function verifyModalToken(token: ModalToken): Promise<void> {
  const client = new ModalClient(token)
  try {
    await client.functions.fromName(STUDIO_APP, STUDIO_FUNCTION)
  } catch (error) {
    throw new StudioError(
      `Modal refused the token, or its workspace has no ${STUDIO_APP} app: ${error instanceof Error ? error.message : String(error)}`,
    )
  } finally {
    client.close()
  }
}

export type Studio = { make(job: StudioJob, signal?: AbortSignal): Promise<StudioResult> }

/** The studio on Modal, or why this instance has none. */
export function modalStudio(env: NodeJS.ProcessEnv = process.env): Studio | { off: string } {
  const token = storedModalToken(env)
  if (!token && env.LOOPGTM_STUDIO !== 'modal')
    return { off: 'The studio is off: connect Modal on the Setup page' }
  // Without a saved token the SDK reads MODAL_TOKEN_ID and MODAL_TOKEN_SECRET, or ~/.modal.toml;
  // without either, the call fails with Modal's own message and the video falls back.
  const client = new ModalClient(token)
  return {
    async make(job, signal) {
      const fn = await client.functions.fromName(STUDIO_APP, STUDIO_FUNCTION)
      const call = await fn.spawn([job])
      // The studio keeps running if the cancel fails; it stops on its own at its limit, so the
      // failure is logged rather than thrown into an abort handler nobody awaits.
      const abort = () =>
        void call.cancel().catch((error: unknown) => {
          console.warn(
            `Could not cancel studio call: ${error instanceof Error ? error.message : String(error)}`,
          )
        })
      signal?.addEventListener('abort', abort, { once: true })
      try {
        const raw: unknown = await call.get({ timeoutMs: STUDIO_TIMEOUT_MS })
        const parsed = studioResultSchema.safeParse(raw)
        if (!parsed.success) {
          throw new StudioError(
            `The studio answered in an unexpected shape: ${parsed.error.message}`,
          )
        }
        return parsed.data
      } catch (error) {
        if (error instanceof StudioError) throw error
        throw new StudioError(
          `The studio failed: ${error instanceof Error ? error.message : String(error)}`,
        )
      } finally {
        signal?.removeEventListener('abort', abort)
      }
    },
  }
}
