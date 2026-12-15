/**
 * A short video as a HyperFrames composition (module 18).
 *
 * The video agent writes a script, never HTML: a hook, three to five scenes and a closing line.
 * Each scene names a capture of the project's own site and one element on it, which the camera
 * frames. This file turns that script into the same video in each aspect ratio, so every frame
 * shows real material and the model cannot put markup or code in it.
 *
 * The shape follows what the product demo video research measured (2026-12-09 to 12): the real
 * screen fills the frame and a camera moves inside it, the first frame already carries the hook
 * over a moving screen, every line of text stays up for max(1.5 s, characters / 17), text in 9:16
 * keeps out of the bands the feeds cover, and the film ends on the logo, the call to action and the
 * site together, still until the last frame.
 *
 * A project with a brand kit is drawn in the kit's colours, font file and logo, copied next to the
 * HTML so the renderer needs no network for them. A project without a kit gets the model's palette
 * and a Google Fonts family, and its name in place of a logo.
 */
import { z } from 'zod'

import type { BrandKit } from '../../shared/brand'
import { storySchema, type Story } from '../../shared/story'
import { readableInk } from '../brand/contrast'
import { BrandFontError } from '../images/brand-style'
import {
  FRAME,
  LAYOUTS,
  driftCamera,
  focusCamera,
  punchCamera,
  snapToGaps,
  textColumn,
  viewport,
  wideCamera,
  type Camera,
  type Layout,
  type Rect,
} from './camera'
import { spokenNumbersHold } from './narration'
import type { SpokenWord } from './voice'

export const RATIOS = FRAME

/** A spoken line is at most this long, about 12 seconds of speech. */
const SAY_MAX = 180

/** The narration of a video: how long each line lasts, and the time of each word of its lines. */
export type Narration = {
  spoken: SpokenLengths
  hook?: SpokenWord[]
  scenes: (SpokenWord[] | undefined)[]
}

const bare = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/**
 * Seconds into its spoken line at which the voice says the first word of a highlight, or
 * undefined when the line never says it.
 */
export function highlightSpokenAt(highlight: string, words: SpokenWord[]) {
  const first = bare(highlight.split(/\s+/)[0] ?? '')
  return first ? words.find((w) => bare(w.word) === first)?.start : undefined
}
export type Ratio = '9:16' | '1:1' | '16:9'

/** Netflix's adult subtitle limit, the reading speed every line of text is held for. */
const CHARS_PER_SECOND = 17
const MIN_READ_SECONDS = 1.5
/** How long a caption takes to come in and go out, and the camera to land on its element. */
const TEXT_IN = 0.3
const TEXT_OUT = 0.25
/**
 * A pan's fastest frame moves the page at most 100 px at a 1920 px tall output (scaled to the
 * output's height), about 1.6 screens a second; the ease's peak is a known multiple of its average, so
 * the duration follows from the distance. A pan that would need more than 1.6 s becomes a cut at
 * the scene's start: a long scroll in a 20 s short is dead time.
 */
const PAN_MIN = 0.6
const PAN_MAX = 1.6
/** 10% under the 100 px a frame that validate_demo.py measures on the rendered file. */
const PAN_PEAK_PX_AT_1920 = 90
const FPS = 30
/**
 * The camera's ease, as GSAP names it, and its fastest speed as a multiple of its average. Sine
 * peaks at pi/2; power2.inOut, which is cubic in GSAP, peaks near 3, so the same pan moved 1.4
 * times faster than planned in the fourth render.
 */
export const CAMERA_EASE = 'sine.inOut'
const EASE_PEAK = Math.PI / 2

/** How long a move between two cameras takes at that speed, or 0 for a cut. */
function panSeconds(from: Camera, to: Camera, ratio: Ratio): number {
  // The page moves |Δcy| capture pixels, drawn at about the larger scale.
  const travel = Math.abs(to.cy - from.cy) * Math.max(from.scale, to.scale)
  const peak = (PAN_PEAK_PX_AT_1920 * RATIOS[ratio].height) / 1920
  const needed = Math.max(PAN_MIN, (EASE_PEAK * travel) / (peak * FPS))
  return needed > PAN_MAX ? 0 : Math.ceil(needed * 10) / 10
}
/**
 * A caption comes in as the one before it finishes going out, so no frame is without text. An
 * overlap would show both at once in the same place: two captions of different line counts read
 * as one smear in the third 16:9 render.
 */
const CAPTION_OVERLAP = 0
/** A change of state on the same screen (an answer lands, a popover opens) is a short dissolve. */
const STATE_DISSOLVE = 0.15
/**
 * The close card (logo, call to action and site) holds at least this long, still to the last frame.
 * Paulo dropped the logo-alone ending on 2026-12-14: in a blind review of render 5442f85f the call
 * to action and the site were gone for the last 2 s, the moment a viewer could act on them.
 */
const CLOSE_MIN_SECONDS = 4
/** The logo, the close line and the site come in this far apart, all in by 0.8 s into the card. */
const CLOSE_STAGGER = 0.15
/** The close card fades in over the last screen this long before its text starts. */
const CLOSE_TEXT_DELAY = 0.15
export const MIN_SCENES = 3
/** Room around the spotlit element, in capture pixels. */
const MARK_PAD = 12
export const MAX_SCENES = 5

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'A colour is a six digit hex code like #c4e34f')

/** The shot ref of a scene that plays a generated clip instead of a capture. */
export const GENERATED = 'GEN'

/**
 * An element of a capture the camera can frame: its text and its box in capture pixels, and the
 * box of the card or section it belongs to (the nearest ancestor with a background or a border,
 * when one fits on a screen), which the spotlight lights so the proof under a heading is seen.
 */
export type ShotElement = {
  id: string
  text: string
  box: Rect
  group?: Rect
  /** A field a scene may type into, or a control; plain text has no kind. */
  kind?: 'control' | 'field'
  /** The font size the element's text is drawn at, in capture pixels. */
  size?: number
  /** How a field is drawn, so typed text is drawn over it the same way (capture pixels). */
  field?: { background: string; color: string; font: string; fontPx: number; padPx: number }
}

/** One phone screen of the site or app, captured at three device pixels per CSS pixel. */
export type Shot = {
  ref: string
  file: string
  /** All the text the screen shows, for the model and for the number check. */
  text: string
  width: number
  height: number
  elements: ShotElement[]
  /**
   * Text on the page that says its data is made up, which no frame of a video may show (Paulo,
   * 2026-12-12): kept apart from the elements, with its box, so no framing or pan reaches it.
   */
  denied?: { text: string; box: Rect }[]
  /** Every line of text the page draws, so a screen's edges stay off half a line. */
  lines?: Rect[]
  /**
   * A competitor the capture's opening headline names. A video does not open on another brand's
   * name, so such a capture is never the first scene's.
   */
  opensOn?: string
}

/** What the model chooses about the look of a video, only for a project without a brand kit. */
const scriptLook = z.object({
  palette: z.object({ ground: hex, ink: hex, accent: hex }),
  font: z
    .string()
    .regex(/^[A-Za-z0-9 ]{2,40}$/, 'A Google Fonts family name')
    .optional(),
})

/** Short words that say nothing of the screen, in the languages videos are written in. */
const FILLER = new Set(
  (
    'the and for with you your our one they them their this that from are its has have was were will can all any ' +
    'seu sua seus suas que com para uma dos das nos nas por como isso este esta nosso nossa você vocês eles elas'
  ).split(' '),
)

/**
 * The words of a text that carry meaning: three letters or more, lower case, without filler, and
 * without a plural "s", so "agents" on the screen and "agent" in a caption are one word.
 */
const wordsOf = (text: string) =>
  new Set(
    (text.toLowerCase().match(/\p{L}{3,}/gu) ?? [])
      .filter((w) => !FILLER.has(w))
      .map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w)),
  )

/**
 * Whether a caption mostly repeats the element it frames: more than 60% of its words are on the
 * element. The viewer would read the same claim twice; a caption says what the screen cannot.
 */
export function echoes(caption: string, element: string) {
  const said = wordsOf(caption)
  if (said.size === 0) return false
  const shown = wordsOf(element)
  return [...said].filter((w) => shown.has(w)).length / said.size > 0.6
}

/** The numbers a text states, as written: "1,240", "38%", "4.5". */
const numbersIn = (text: string) =>
  text.match(/\d[\d.,]*/g)?.map((n) => n.replace(/[.,]$/, '')) ?? []

/**
 * The script the model writes, for the shots that were captured. With `kit`, the project's brand
 * kit sets the colours and the font, so the script has neither, and a palette it sends is dropped.
 * A number in the hook, a caption or the close must be one the captures show: the video never
 * states a figure the product did not.
 */
export function scriptSchema(
  shots: Shot[],
  opts: { generated?: boolean; kit?: boolean; voice?: boolean; story?: boolean } = {},
) {
  const byRef = new Map(shots.map((s) => [s.ref, s]))
  const refs = new Set(opts.generated ? [...byRef.keys(), GENERATED] : byRef.keys())
  const shown = shots.map((s) => s.text).join(' ')
  const knownNumber = (text: string) => numbersIn(text).every((n) => shown.includes(n))
  const NUMBER_RULE = 'Every number must be one a captured screen shows, written the same way'
  const SPOKEN_RULE =
    'Every spoken number must be one a captured screen shows, or a round figure within 5% of it after "almost" or "over"'
  const spoken = z
    .string()
    .min(3)
    .max(SAY_MAX)
    .refine((line) => spokenNumbersHold(line, shown), SPOKEN_RULE)
  const elementOf = (s: { shot: string; focus?: string }) =>
    byRef.get(s.shot)?.elements.find((e) => e.id === s.focus)
  const words = z.object({
    title: z.string().min(3).max(100),
    persona: z.string().min(3).max(200),
    brief: z.string().min(20).max(600),
    /** The story the script tells; optional only because scripts made before it have none. */
    story: opts.story ? storySchema : storySchema.optional(),
    hook: z
      .array(z.string().min(1).max(24))
      .min(1)
      .max(2)
      .refine((lines) => lines.every(knownNumber), NUMBER_RULE),
    scenes: z
      .array(
        z
          .object({
            shot: z.string().refine((s) => refs.has(s), 'Use the ref of a captured shot'),
            /** The element of the shot the camera frames, such as "S1.3"; not for the GEN shot. */
            focus: z.string().optional(),
            caption: z.string().min(3).max(72).refine(knownNumber, NUMBER_RULE),
            highlight: z.string().min(2).max(40).optional(),
            /** What a generated clip shows; only for the GEN shot. */
            prompt: z.string().min(20).max(400).optional(),
            /** Text typed into the framed field, drawn over the capture; the app never gets it. */
            type: z.string().min(2).max(40).refine(knownNumber, NUMBER_RULE).optional(),
            /** What the narrator says over the scene, in a narrated video. */
            say: spoken.optional(),
          })
          .refine((s) => !s.type || elementOf(s)?.kind === 'field', {
            message: 'type goes only with a focus that is a field',
          })

          .refine((s) => !s.highlight || s.caption.includes(s.highlight), {
            message: 'The highlight is a part of its caption, copied exactly',
          })
          .refine((s) => (s.shot === GENERATED) === Boolean(s.prompt), {
            message: 'A GEN scene needs a prompt, and only a GEN scene has one',
          })
          .refine(
            (s) =>
              s.shot === GENERATED ||
              Boolean(byRef.get(s.shot)?.elements.some((e) => e.id === s.focus)),
            { message: 'focus is the id of an element of the same shot, such as "S1.3"' },
          )
          .refine(
            (s) => {
              const element = byRef.get(s.shot)?.elements.find((e) => e.id === s.focus)
              return !element || !echoes(s.caption, element.text)
            },
            {
              message:
                'The caption repeats the element it frames; say what the screen cannot (why it matters, what happened)',
            },
          ),
      )
      .min(MIN_SCENES)
      .max(MAX_SCENES)
      .refine(
        (scenes) => {
          const framed = scenes.filter((s) => s.focus).map((s) => `${s.shot}/${s.focus}`)
          return new Set(framed).size === framed.length
        },
        { message: 'Each scene frames a different element' },
      )
      .refine((scenes) => scenes.filter((s) => s.shot === GENERATED).length <= 1, {
        message: 'At most one scene is generated',
      }),
    close: z.string().min(3).max(48).refine(knownNumber, NUMBER_RULE),
    /** What the narrator says over the hook and over the close, in a narrated video. */
    hookSay: spoken.optional(),
    closeSay: spoken.optional(),
    /** The score under the narration, as a prompt for a music model. */
    music: z.string().min(10).max(200).optional(),
  })
  const whole = opts.kit ? words : words.extend(scriptLook.shape)
  return whole.superRefine((script, ctx) => {
    if (opts.voice) {
      const missing = [
        ...(script.hookSay ? [] : [['hookSay']]),
        ...script.scenes.flatMap((sc, i) => (sc.say ? [] : [['scenes', i, 'say']])),
        ...(script.closeSay ? [] : [['closeSay']]),
      ]
      for (const path of missing) {
        ctx.addIssue({ code: 'custom', path, message: 'A narrated video has a spoken line here' })
      }
      if (missing.length > 0) return
    }
    const brand = byRef.get(script.scenes[0]?.shot ?? '')?.opensOn
    if (brand) {
      ctx.addIssue({
        code: 'custom',
        path: ['scenes', 0, 'shot'],
        message: `${script.scenes[0]!.shot} opens on a headline that names ${brand}, and a video never opens on another brand: start the first scene on another capture`,
      })
      return
    }
    for (const ratio of Object.keys(FRAME) as Ratio[]) {
      const hit = labelInView(script, shots, ratio)
      if (!hit) continue
      ctx.addIssue({
        code: 'custom',
        path: ['scenes', hit.scene - 1],
        message: `Scene ${hit.scene} would show "${hit.text}" on screen in ${ratio}, and a video never shows that label: frame elements farther from it, or move between them with a cut`,
      })
      return
    }
  })
}

/** A script; it has `palette`, and maybe `font`, only when the project had no brand kit. */
export type VideoScript = Omit<z.infer<ReturnType<typeof scriptSchema>>, 'scenes' | 'story'> & {
  story?: Story
  scenes: {
    shot: string
    focus?: string
    caption: string
    highlight?: string
    prompt?: string
    type?: string
    say?: string
  }[]
} & Partial<z.infer<typeof scriptLook>>

type VideoPalette = { ground: string; ink: string; accent: string }

/** One of the kit's font files, under the name it gets in the render folder. */
export type VideoFontFile = {
  file: string
  format: BrandKit['fonts']['sans']['files'][number]['format']
  weight: string
  bytes: Uint8Array
}

/** How a project with a brand kit looks in a video. */
export type VideoBrand = {
  palette: VideoPalette
  /** The CSS font list the text is set in. */
  fontFamily: string
  /** The kit's family, which the font files are declared under. */
  fontName: string
  /** Files to copy next to the HTML; empty when the kit's font is only a name or not licensed. */
  fontFiles: VideoFontFile[]
  /** The kit's logo for the video's ground, copied next to the HTML; none when the kit has none. */
  logo?: { file: string; bytes: Uint8Array }
}

const CSS_FORMAT: Record<VideoFontFile['format'], string> = {
  woff2: 'woff2',
  ttf: 'truetype',
  otf: 'opentype',
}
/** A font list that cannot leave its CSS declaration: names, commas, spaces and paired quotes. */
const SAFE_FONT_LIST = /^[A-Za-z0-9 ,'_-]+$/
const DEFAULT_FONT_LIST = "'Noto Sans', sans-serif"

function safeFontList(list: string) {
  const ok = SAFE_FONT_LIST.test(list) && (list.match(/'/g) ?? []).length % 2 === 0
  return ok && list.trim() ? list.trim() : DEFAULT_FONT_LIST
}

/** The text colour and accent that read on the ground (WCAG 4.5:1), as the model's palette had. */
function readablePalette(ground: string, ink: string, accents: string[]): VideoPalette {
  const text = readableInk(ground, ink)
  return { ground, ink: text, accent: accents.find((a) => readableInk(ground, a) === a) ?? text }
}

/**
 * A kit as a video draws it: the palette its `video.mode` names, light unless the kit says dark
 * (background as ground, text as ink, the accent fill or else the accent) and the sans font. A font whose licence is `unknown` is never embedded: the
 * text uses the kit's fallback list.
 */
export function kitVideoBrand(
  kit: BrandKit,
  fontBytes: ReadonlyMap<string, Uint8Array>,
  logoAsset?: { bytes: Uint8Array; mimeType: string },
): VideoBrand {
  const colors = kit.colors[kit.video?.mode ?? 'light']
  const palette = readablePalette(colors.background, colors.text, [
    colors.accentFill,
    colors.accent,
  ])
  const logo = logoAsset ? videoLogo(logoAsset) : undefined
  const sans = kit.fonts.sans
  const fallback = safeFontList(sans.fallback)
  if (sans.licence === 'unknown') {
    return { palette, fontFamily: fallback, fontName: sans.family, fontFiles: [], logo }
  }
  const fontFiles = sans.files
    .filter((f) => f.style === 'normal')
    .map((f, i) => {
      const bytes = fontBytes.get(f.assetId)
      if (!bytes) {
        throw new BrandFontError(
          `The bytes of font file ${f.assetId} (${sans.family}) were not loaded`,
        )
      }
      const file = `brand-sans${i === 0 ? '' : `-${i + 1}`}.${f.format}`
      return { file, format: f.format, weight: f.weight, bytes }
    })
  return {
    palette,
    fontFamily: `'${sans.family}', ${fallback}`,
    fontName: sans.family,
    fontFiles,
    logo,
  }
}

const LOGO_EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/svg+xml': 'svg',
  'image/webp': 'webp',
  'image/jpeg': 'jpg',
}

/** The logo a kit asset becomes in the render folder; a format Chrome cannot draw is refused. */
function videoLogo(asset: { bytes: Uint8Array; mimeType: string }) {
  const ext = LOGO_EXTENSIONS[asset.mimeType]
  if (!ext) throw new BrandFontError(`A video cannot draw a logo of type ${asset.mimeType}`)
  return { file: `brand-logo.${ext}`, bytes: asset.bytes }
}

/** Which of the kit's logos reads on the video's ground. */
export function videoLogoId(kit: BrandKit): string | undefined {
  return (kit.video?.mode ?? 'light') === 'dark' ? kit.logos.onDark : kit.logos.onLight
}

/** The look of a script from before kits: the model's palette and a Google Fonts family. */
function modelLook(script: VideoScript) {
  if (!script.palette) {
    throw new Error('The script has no palette and the project has no brand kit to take one from')
  }
  const { ground, ink, accent } = script.palette
  const font = script.font ?? 'Noto Sans'
  return {
    palette: readablePalette(ground, ink, [accent]),
    fontFamily: `'${font}', 'Noto Sans', sans-serif`,
    fontHead: `<link href="https://fonts.googleapis.com/css2?family=${font.replace(/ /g, '+')}:wght@600;800&display=block" rel="stylesheet" />`,
  }
}

/** The look of a project with a kit: its font files are declared from the render folder. */
function brandLook(brand: VideoBrand) {
  const faces = brand.fontFiles.map(
    (f) =>
      `@font-face { font-family: '${brand.fontName}'; src: url('${f.file}') format('${CSS_FORMAT[f.format]}'); font-weight: ${f.weight}; font-style: normal; font-display: block; }`,
  )
  return {
    palette: brand.palette,
    fontFamily: brand.fontFamily,
    fontHead: faces.length ? `<style>\n      ${faces.join('\n      ')}\n    </style>` : '',
  }
}

/** How long a line of text must stay fully visible to be read: max(1.5 s, characters / 17). */
export const readSeconds = (text: string) =>
  Math.max(MIN_READ_SECONDS, text.length / CHARS_PER_SECOND)

const tenth = (n: number) => Math.round(n * 10) / 10

/** A text on screen: when it starts coming in and when it is gone. */
export type TextWindow = {
  id: string
  text: string
  start: number
  end: number
  in: number
  out: number
}

export type Timeline = {
  total: number
  /** The hook is on screen from frame 0, over the first scene's capture. */
  hook: TextWindow
  scenes: { id: string; start: number; end: number; caption: TextWindow }[]
  /** The close card, from its start to the last frame. */
  close: TextWindow & { cardStart: number }
  /** When each spoken line starts, for a narrated video. */
  voice?: { hook: number; scenes: number[]; close: number }
}

/** When each part of the video starts and ends, in seconds, from how long its text takes to read. */
/** How long each spoken line of a narrated video lasts, in seconds, from its audio. */
export type SpokenLengths = { hook?: number; scenes: (number | undefined)[]; close?: number }

/** A line starts this long into its part, and its part lasts this long after the line ends. */
const VOICE_LEAD = 0.3
const VOICE_AIR = 0.3
/** A narrated scene with a short line still stays this long, so its caption can be read. */
const NARRATED_MIN_SECONDS = 2.4
/** The time a part needs for its spoken line, or 0 without one. */
const spokenNeed = (seconds?: number) => (seconds ? VOICE_LEAD + seconds + VOICE_AIR : 0)

/** The payoff of a typing line, its last words, starts at least this long after the text is whole. */
const PAYOFF_AFTER_TYPING = 0.1
/**
 * How many words at the end of a typing line make its payoff: "first wave" in "Leave your email,
 * and you are in the first wave." With only the last word held, render 18 said "first" before the
 * 1:1 text was whole.
 */
const PAYOFF_WORDS = 2

/**
 * The timeline of a narrated video. A typing scene's line starts with its typing, which comes once
 * the camera has landed. Landings differ by ratio and the soundtrack is shared, so each scene takes
 * its latest landing across the ratios. Pans do not depend on the timeline, so one draft is enough.
 *
 * With the line's word times, the voice starts earlier, as the touch comes in, and waits only as
 * long as its payoff needs to come after the typed text is whole in every ratio: in render 17 a
 * line that waited for the first key left a 2.2 s gap, twice the others.
 */
export function narratedTimeline(
  script: VideoScript,
  shots: Shot[],
  spoken: SpokenLengths,
  words?: (SpokenWord[] | undefined)[],
): Timeline {
  const draft = timeline(script, spoken)
  const ratios = Object.keys(FRAME) as Ratio[]
  const placeOf = (t: Timeline, i: number) => (i === 0 ? t.hook.end : t.scenes[i]!.start)
  const byRatio = ratios.map((r) => cameraMoves(script, shots, r, draft).marks)
  const landings = script.scenes.map((_, i) => {
    const landed = byRatio.flatMap((marks) => marks.filter((m) => m.scene === i + 1))
    return landed.length ? Math.max(...landed.map((m) => m.at - placeOf(draft, i))) : PAN_MAX
  })
  const typed = timeline(script, spoken, landings)
  if (!words?.some((w) => w?.length)) return typed
  const acts = ratios.flatMap((r) => interactions(script, shots, r, typed))
  const leads = script.scenes.map((_, i) => {
    const mine = acts.filter((a) => a.scene === i + 1)
    const said = words[i]
    const payoff = said?.[Math.max(0, said.length - PAYOFF_WORDS)]
    if (!mine.length || !payoff) return undefined
    const from = placeOf(typed, i)
    const touch = Math.max(...mine.map((a) => a.at - from))
    const whole = Math.max(...mine.map((a) => a.done - from))
    return Math.max(touch, whole + PAYOFF_AFTER_TYPING - payoff.start)
  })
  return timeline(script, spoken, landings, leads)
}

/**
 * When each part starts and ends. `landings` is, per scene, how long after its place in the
 * timeline the camera lands (the longest pan when not given). `voiceLeads` is, per typing scene,
 * how long after that place its line starts (with the typing when not given).
 */
export function timeline(
  script: VideoScript,
  spoken?: SpokenLengths,
  landings?: number[],
  voiceLeads?: (number | undefined)[],
): Timeline {
  const hookText = script.hook.join(' ')
  // The hook is fully there at frame 0: no fade in, so the first frame is never blank.
  const hookEnd = tenth(Math.max(readSeconds(hookText) + TEXT_OUT + 0.35, spokenNeed(spoken?.hook)))
  const hook = { id: 'hook', text: hookText, start: 0, end: hookEnd, in: 0, out: TEXT_OUT }
  let at = hookEnd
  const voiceStarts: number[] = []
  const scenes = script.scenes.map((scene, i) => {
    const base = Math.max(3, TEXT_IN + readSeconds(scene.caption) + TEXT_OUT + 0.4)
    // A tap or typing comes after the camera lands, so the scene leaves room for the longest pan.
    const acting = actingSeconds(scene)
    const silent = acting ? Math.max(base + acting, PAN_MAX + LAND_PAUSE + acting + TEXT_OUT) : base
    const captionStart = tenth(at - CAPTION_OVERLAP)
    const line = spoken?.scenes[i]
    let duration: number
    if (line) {
      // A narrated scene lasts its line, not its silent reading time: a long still tail after the
      // voice stops reads as a frozen video. A typing scene starts its line with the typing, so it
      // says what is typed while it is typed and what comes of it after: in render 15 "you are in
      // the first wave" played before the typing ended, and in render 16 a line that waited for the
      // longest pan left 3 s with no voice.
      const lead = voiceLeads?.[i]
      const voiceAt = acting
        ? lead !== undefined
          ? Math.ceil((at + lead) * 10 - 1e-6) / 10
          : Math.ceil(
              (tenth(tenth(tenth(at + (landings?.[i] ?? PAN_MAX)) + LAND_PAUSE) + TOUCH_TRAVEL) +
                TYPE_AFTER_TAP) *
                10 -
                1e-6,
            ) / 10
        : tenth(captionStart + VOICE_LEAD)
      voiceStarts.push(voiceAt)
      const needs = acting ? PAN_MAX + LAND_PAUSE + acting + TEXT_OUT : NARRATED_MIN_SECONDS
      duration = Math.ceil(Math.max(needs, voiceAt + line + VOICE_AIR - at) * 10) / 10
    } else {
      voiceStarts.push(tenth(captionStart + VOICE_LEAD))
      duration = Math.ceil(silent * 10) / 10
    }
    const start = i === 0 ? 0 : at
    const end = tenth(at + duration)
    at = end
    return {
      id: `scene-${i + 1}`,
      start,
      end,
      caption: {
        id: `caption-${i + 1}`,
        text: scene.caption,
        start: captionStart,
        end,
        in: TEXT_IN,
        out: TEXT_OUT,
      },
    }
  })
  const closeStart = at
  const total = tenth(
    closeStart +
      Math.max(
        CLOSE_MIN_SECONDS,
        TEXT_IN + readSeconds(script.close) + 1.5,
        spokenNeed(spoken?.close),
      ),
  )
  return {
    total,
    hook,
    scenes,
    close: {
      id: 'close',
      text: script.close,
      start: closeStart,
      end: total,
      in: TEXT_IN,
      out: 0,
      cardStart: closeStart,
    },
    ...(spoken
      ? {
          voice: {
            hook: VOICE_LEAD,
            scenes: voiceStarts,
            close: tenth(closeStart + VOICE_LEAD),
          },
        }
      : {}),
  }
}

/** Pause between the camera landing and the touch coming in. */
const LAND_PAUSE = 0.2
/** The touch travels in, then presses. */
const TOUCH_TRAVEL = 0.45
/** Typing starts this long after the press, at 12 characters a second or faster, so it never takes more than 2 s. */
const TYPE_AFTER_TAP = 0.25
const TYPE_CPS = 12
const TYPE_MAX_SECONDS = 2
/** Seconds between two typed characters of a text. */
const perChar = (text: string) => 1 / Math.max(TYPE_CPS, text.length / TYPE_MAX_SECONDS)
/** When each character of a text typed after a press shows, in seconds. */
const keyTimes = (press: number, text: string) =>
  [...text].map(
    (_, k) => Math.round((press + TYPE_AFTER_TAP + (k + 1) * perChar(text)) * 100) / 100,
  )
/** Typed text stays whole this long before the scene's caption goes. */
const TYPE_HOLD = 0.5

/**
 * How long a scene's typing takes once its camera has landed. There is no tap on its own: the
 * capture is read-only, so a tap would never show what it did; the touch only comes before typing.
 */
function actingSeconds(scene: { type?: string }) {
  if (!scene.type) return 0
  return (
    LAND_PAUSE + TOUCH_TRAVEL + TYPE_AFTER_TAP + scene.type.length * perChar(scene.type) + TYPE_HOLD
  )
}

/** The typing of a scene: when the touch comes in, presses into the field, and the text is whole. */
export type Interaction = {
  scene: number
  kind: 'type'
  layer: string
  element: ShotElement
  at: number
  press: number
  /** When the touch is gone: soon after the press, as a thumb lifts, so no words stay hidden. */
  leaves: number
  done: number
}

/** The typing of a script, timed from when each scene's camera lands. */
export function interactions(
  script: VideoScript,
  shots: Shot[],
  ratio: Ratio,
  t: Timeline = timeline(script),
): Interaction[] {
  const { marks } = cameraMoves(script, shots, ratio, t)
  const byRef = new Map(shots.map((s) => [s.ref, s]))
  return script.scenes.flatMap((scene, i) => {
    if (!scene.type) return []
    const mark = marks.find((m) => m.scene === i + 1)
    const element = byRef.get(scene.shot)?.elements.find((e) => e.id === scene.focus)
    if (!mark || !element) return []
    const at = tenth(mark.at + LAND_PAUSE)
    const press = tenth(at + TOUCH_TRAVEL)
    const leaves = tenth(press + TYPE_AFTER_TAP)
    const done =
      Math.round((press + TYPE_AFTER_TAP + scene.type.length * perChar(scene.type)) * 100) / 100
    return [
      {
        scene: i + 1,
        kind: 'type' as const,
        layer: scene.shot,
        element,
        at,
        press,
        leaves,
        done,
      },
    ]
  })
}

/**
 * Something the viewer sees happen, `at` seconds in, that the renderer gives a sound: the opening
 * hit, a cut to another capture, a camera pan (lasting `seconds`), the press into a field, each typed
 * character and the close card. The renderer's score.mjs synthesizes them (its Cue type).
 */
export type SoundCue = {
  at: number
  kind: 'open' | 'cut' | 'move' | 'press' | 'key' | 'close'
  seconds?: number
}

/** The sound cues of a video in one ratio, in time order, from the same timing as its composition. */
export function soundCues(
  script: VideoScript,
  shots: Shot[],
  ratio: Ratio,
  t: Timeline = timeline(script),
): SoundCue[] {
  const cues: SoundCue[] = [{ at: 0, kind: 'open' }]
  const { moves, marks } = cameraMoves(script, shots, ratio, t)
  // A cut: a scene that changes capture, or a camera that jumps where a pan would be too long.
  script.scenes.forEach((scene, i) => {
    const start = t.scenes[i]!.start
    const jumps = moves.some((m) => m.scene === i + 1 && m.duration === 0 && m.at === start)
    if (i > 0 && (script.scenes[i - 1]!.shot !== scene.shot || jumps)) {
      cues.push({ at: start, kind: 'cut' })
    }
  })
  for (const mark of marks) {
    const pan = moves.find(
      (m) => m.scene === mark.scene && m.duration > 0 && tenth(m.at + m.duration) === mark.at,
    )
    if (pan) cues.push({ at: pan.at, kind: 'move', seconds: pan.duration })
  }
  for (const a of interactions(script, shots, ratio, t)) {
    cues.push({ at: a.press, kind: 'press' })
    const typed = script.scenes[a.scene - 1]!.type
    if (!typed || !a.element.field) continue
    for (const at of keyTimes(a.press, typed)) cues.push({ at, kind: 'key' })
  }
  cues.push({ at: t.close.start, kind: 'close' })
  return cues.sort((a, b) => a.at - b.at)
}

/** A colour the page computed, only as rgb() or rgba(), so nothing else reaches a style attribute. */
const SAFE_COLOR = /^rgba?\([\d.,\s%]+\)$/
const safeColor = (c: string, fallback: string) => (SAFE_COLOR.test(c) ? c : fallback)

/** How long a text window shows its text whole, after it came in and before it goes out. */
export const fullyVisible = (w: TextWindow) => w.end - w.out - (w.start + w.in)

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function captionHtml(caption: string, highlight?: string) {
  if (!highlight) return escapeHtml(caption)
  const at = caption.indexOf(highlight)
  return `${escapeHtml(caption.slice(0, at))}<b>${escapeHtml(highlight)}</b>${escapeHtml(caption.slice(at + highlight.length))}`
}

/**
 * The hook's type size: as large as the layout allows while its longest line fits on one line,
 * at about 0.56 em per character of a sans bold.
 */
export function hookSize(layout: Layout, lines: string[]) {
  const longest = Math.max(...lines.map((l) => l.length), 1)
  return Math.round(Math.min(layout.hookPx, layout.text.w / (longest * 0.56)))
}

/** A camera keyframe of the composition: from `at`, the camera moves to `cam` over `duration`. */
export type CameraMove = {
  at: number
  duration: number
  layer: string
  cam: Camera
  /** The scene the move belongs to, from 1. */
  scene: number
}

/**
 * The camera of each scene: it opens wide on the capture, then moves onto the element the scene
 * frames. A scene on the same capture as the one before moves on from where that one stopped.
 */
export function cameraMoves(
  script: VideoScript,
  shots: Shot[],
  ratio: Ratio,
  t: Timeline = timeline(script),
): { moves: CameraMove[]; marks: { scene: number; layer: string; box: Rect; at: number }[] } {
  const layout = LAYOUTS[ratio]
  const byRef = new Map(shots.map((s) => [s.ref, s]))
  const moves: CameraMove[] = []
  const marks: { scene: number; layer: string; box: Rect; at: number }[] = []
  let last: Camera | undefined
  script.scenes.forEach((scene, i) => {
    const shot = byRef.get(scene.shot)
    const seg = t.scenes[i]!
    if (!shot) return
    const element = shot.elements.find((e) => e.id === scene.focus)
    const sameAsBefore = i > 0 && script.scenes[i - 1]!.shot === scene.shot
    if (!sameAsBefore) {
      last = wideCamera(layout, shot)
      moves.push({ at: seg.start, duration: 0, layer: shot.ref, cam: last, scene: i + 1 })
    }
    if (!element) return
    const framed = element.group ?? element.box
    const blocks = shot.elements.map((e) => e.box)
    const cam = snapToGaps(
      layout,
      focusCamera(layout, framed, shot, textColumn(blocks)),
      framed,
      shot.lines?.length ? shot.lines : blocks,
      shot,
    )
    // The first scene holds wide under the hook and lands as its caption comes in; later ones
    // move from the element before, so the page scrolls under the viewer's eye.
    const at = i === 0 ? t.hook.end - 0.2 : seg.start
    const duration = last ? panSeconds(last, cam, ratio) : 0
    moves.push({ at: tenth(at), duration: tenth(duration), layer: shot.ref, cam, scene: i + 1 })
    marks.push({ scene: i + 1, layer: shot.ref, box: framed, at: tenth(at + duration) })
    last = cam
    const lines = shot.lines?.length ? shot.lines : blocks
    const landed = tenth(at + duration)
    // A scene with typing keeps its field still until the typed text has held whole; the others
    // start moving soon after landing.
    let start = tenth(landed + PUNCH_DELAY)
    if (scene.type) {
      const press = tenth(tenth(landed + LAND_PAUSE) + TOUCH_TRAVEL)
      const done = press + TYPE_AFTER_TAP + scene.type.length * perChar(scene.type)
      start = Math.ceil((done + TYPE_HOLD) * 10) / 10
    } else if (aloneInRow(framed, shot)) {
      // An element alone in its row gets a slow move in, when one fits.
      const closer = punchCamera(layout, cam, framed, lines, shot)
      const travel = closer ? panSeconds(cam, closer, ratio) : 0
      const length = Math.max(PUNCH_MIN_SECONDS, travel)
      if (closer && travel > 0 && seg.end - (start + length) >= PUNCH_HOLD) {
        moves.push({
          at: start,
          duration: tenth(length),
          layer: shot.ref,
          cam: closer,
          scene: i + 1,
        })
        last = closer
        return
      }
    }
    // Otherwise, as on most phone pages where the text already spans the card, the page drifts
    // slowly under the caption instead of sitting still for it.
    const drift = tenth(seg.end - DRIFT_END_GAP - start)
    if (drift < DRIFT_MIN_SECONDS) return
    // Slow enough to read through (at most DRIFT_PEAK px a frame at 1920 high, at the ease's peak),
    // and long enough to read as meant rather than as jitter.
    const at1920 = FRAME[ratio].height / 1920
    const reach = {
      most: Math.min(DRIFT_MAX_AT_1920, (DRIFT_PEAK_AT_1920 * FPS * drift) / EASE_PEAK) * at1920,
      least: DRIFT_LEAST_AT_1920 * at1920,
    }
    const watched = [
      ...lines,
      ...shot.elements.flatMap((e) => (e.group ? [e.box, e.group] : [e.box])),
    ]
    const drifted = driftCamera(layout, cam, framed, watched, shot, reach)
    if (!drifted) return
    moves.push({ at: start, duration: drift, layer: shot.ref, cam: drifted, scene: i + 1 })
    last = drifted
  })
  return { moves, marks }
}

/** How long after landing a move in starts, how long it takes at least, and how long it then holds. */
const PUNCH_DELAY = 0.4
const PUNCH_MIN_SECONDS = 0.8
const PUNCH_HOLD = 0.8
/** A drift ends this long before its scene does, and is not worth doing in less than this. */
const DRIFT_END_GAP = 0.1
const DRIFT_MIN_SECONDS = 1.2
/** A drift's reach in frame pixels at 1920 high: at most, at least, and its peak speed a frame. */
const DRIFT_MAX_AT_1920 = 96
const DRIFT_LEAST_AT_1920 = 30
const DRIFT_PEAK_AT_1920 = 3

/** Whether no other element of the capture sits beside the framed one, at the same height. */
function aloneInRow(framed: Rect, shot: Shot) {
  return !shot.elements.some(
    ({ box: b }) =>
      b.y < framed.y + framed.h &&
      b.y + b.h > framed.y &&
      (b.x + b.w <= framed.x || b.x >= framed.x + framed.w),
  )
}

const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/** The smallest rect holding both. */
const span = (a: Rect, b: Rect): Rect => {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }
}

/**
 * The first made-up label a script would show in a ratio: inside a framing, or swept past by a pan
 * (everything between where a pan starts and ends passes through the card). A cut shows only its
 * two ends.
 */
export function labelInView(
  script: Pick<VideoScript, 'hook' | 'scenes' | 'close'>,
  shots: Shot[],
  ratio: Ratio,
): { scene: number; text: string } | null {
  const layout = LAYOUTS[ratio]
  const byRef = new Map(shots.map((s) => [s.ref, s]))
  const { moves } = cameraMoves(script as VideoScript, shots, ratio)
  let before: CameraMove | undefined
  for (const move of moves) {
    const denied = byRef.get(move.layer)?.denied ?? []
    const view = viewport(layout, move.cam)
    const seen =
      move.duration > 0 && before?.layer === move.layer
        ? span(viewport(layout, before.cam), view)
        : view
    const hit = denied.find((d) => overlaps(seen, d.box))
    if (hit) return { scene: move.scene, text: hit.text }
    before = move
  }
  return null
}

/**
 * The largest text a capture's opening screen shows in any ratio: what the viewer reads first,
 * under the hook. Undefined when no element there has a known size.
 */
export function openingHeadline(shot: Shot): ShotElement | undefined {
  const views = (Object.keys(FRAME) as Ratio[]).map((ratio) =>
    viewport(LAYOUTS[ratio], wideCamera(LAYOUTS[ratio], shot)),
  )
  const seen = shot.elements.filter(
    (e) => e.size !== undefined && views.some((v) => overlaps(v, e.box)),
  )
  return seen.sort((a, b) => b.size! - a.size!)[0]
}

/** The film's last seconds: the kit's logo, or the project's name in the brand's face. */
function logoHtml(input: { brand?: VideoBrand; name: string }) {
  const logo = input.brand?.logo
  return logo
    ? `<img class="logo" src="${escapeHtml(logo.file)}" alt="${escapeHtml(input.name)}" />`
    : `<div class="wordmark">${escapeHtml(input.name)}</div>`
}

export function buildComposition(input: {
  script: VideoScript
  shots: Shot[]
  ratio: Ratio
  /** The project's name, drawn as the last frame when the kit has no logo. */
  name: string
  /** The host the closing card shows, taken from the project, never from the model. */
  siteHost: string
  /** The generated clip's file, when a scene uses the GEN shot. */
  clip?: string
  /** The project's brand kit as a video draws it; without it the script's palette is used. */
  brand?: VideoBrand
  /** The spoken lines of a narrated video; the parts last as long as they need. */
  narration?: Narration
}) {
  const { script, ratio, siteHost, shots, narration } = input
  const { width, height } = RATIOS[ratio]
  const layout = LAYOUTS[ratio]
  const t = narration
    ? narratedTimeline(script, shots, narration.spoken, narration.scenes)
    : timeline(script)
  const look = input.brand ? brandLook(input.brand) : modelLook(script)
  const { ground, ink, accent } = look.palette
  const { moves, marks } = cameraMoves(script, shots, ratio, t)
  const used = shots.filter((s) => script.scenes.some((sc) => sc.shot === s.ref))
  const px = (r: Rect) =>
    `left:${Math.round(r.x)}px;top:${Math.round(r.y)}px;width:${Math.round(r.w)}px;height:${Math.round(r.h)}px`
  const hookPx = hookSize(layout, script.hook)
  const cardEnd = t.close.start + TEXT_IN
  // The close text comes in once its card has mostly covered the last screen, never over it.
  const closeIn = (i: number) =>
    Math.round((t.close.start + CLOSE_TEXT_DELAY + i * CLOSE_STAGGER) * 100) / 100

  const layers = used
    .map(
      (s) =>
        `          <div class="layer" id="layer-${escapeHtml(s.ref)}" style="width:${s.width}px;height:${s.height}px"><img src="${escapeHtml(s.file)}" alt="" style="width:${s.width}px;height:${s.height}px" /></div>`,
    )
    .join('\n')
  const markDivs = marks
    .map(
      (m) =>
        `<div class="mark" id="mark-${m.scene}" style="${px({ x: m.box.x - MARK_PAD, y: m.box.y - MARK_PAD, w: m.box.w + 2 * MARK_PAD, h: m.box.h + 2 * MARK_PAD })}"></div>`,
    )
    .join('')
  const acts = interactions(script, shots, ratio, t)
  const TOUCH = 88
  const actDivs = acts
    .map((a) => {
      const { box } = a.element
      const touch = `<div class="touch" id="touch-${a.scene}" style="${px({ x: box.x + box.w / 2 - TOUCH / 2, y: box.y + box.h / 2 - TOUCH / 2, w: TOUCH, h: TOUCH })}"><div class="ripple" id="ripple-${a.scene}"></div></div>`
      const scene = script.scenes[a.scene - 1]!
      const field = a.element.field
      if (!field || !scene.type) return touch
      const inset = 4
      const typed = `<div class="typed" id="typed-${a.scene}" style="${px({ x: box.x + inset, y: box.y + inset, w: box.w - 2 * inset, h: box.h - 2 * inset })};background:${safeColor(field.background, 'rgb(255, 255, 255)')};color:${safeColor(field.color, 'rgb(17, 17, 17)')};font-family:${safeFontList(field.font.replace(/"/g, "'"))};font-size:${Math.round(field.fontPx)}px;padding-left:${Math.max(0, Math.round(field.padPx - inset))}px">${[...scene.type].map((c) => `<span class="ch">${escapeHtml(c)}</span>`).join('')}<i class="caret"></i></div>`
      return typed + touch
    })
    .join('')
  const clipScene = script.scenes.findIndex((s) => s.shot === GENERATED)
  const clipSeg = clipScene >= 0 ? t.scenes[clipScene]! : undefined
  const clipVideo = clipSeg
    ? `        <video id="gen-clip" class="clip" src="${escapeHtml(input.clip ?? '')}" data-start="${clipSeg.start}" data-duration="${tenth(clipSeg.end - clipSeg.start)}" data-track-index="30" muted playsinline></video>\n`
    : ''

  const captions = script.scenes
    .map((scene, i) => {
      const w = t.scenes[i]!.caption
      return `      <div id="${w.id}" class="text caption clip" data-start="${w.start}" data-duration="${tenth(w.end - w.start)}" data-track-index="${10 + i}"><p>${captionHtml(scene.caption, scene.highlight)}</p></div>`
    })
    .join('\n')

  // Which layer shows during each scene: a cut to a new capture is a short crossfade.
  const layerMotion = script.scenes
    .map((scene, i) => {
      const seg = t.scenes[i]!
      const prev = script.scenes[i - 1]
      if (scene.shot === GENERATED || !used.some((s) => s.ref === scene.shot)) return ''
      if (i === 0) return `      tl.set('#layer-${scene.shot}', { opacity: 1 }, 0)`
      if (prev?.shot === scene.shot) return ''
      return [
        `      tl.to('.layer', { opacity: 0, duration: ${STATE_DISSOLVE}, ease: 'power2.inOut' }, ${seg.start})`,
        `      tl.fromTo('#layer-${scene.shot}', { opacity: 0 }, { opacity: 1, duration: ${STATE_DISSOLVE}, ease: 'power2.inOut', immediateRender: false }, ${seg.start})`,
      ].join('\n')
    })
    .filter(Boolean)
    .join('\n')

  const cameraMotion = moves
    .map((m) =>
      m.duration === 0
        ? `      tl.set(cam, { cx: ${m.cam.cx.toFixed(1)}, cy: ${m.cam.cy.toFixed(1)}, ls: ${Math.log(m.cam.scale).toFixed(4)} }, ${m.at})`
        : `      tl.to(cam, { cx: ${m.cam.cx.toFixed(1)}, cy: ${m.cam.cy.toFixed(1)}, ls: ${Math.log(m.cam.scale).toFixed(4)}, duration: ${m.duration}, ease: '${CAMERA_EASE}' }, ${m.at})`,
    )
    .join('\n')
  // The first scene drifts in slowly under the hook, so frame 0 is already moving.
  const first = moves[0]
  const drift = first
    ? `      tl.to(cam, { ls: ${Math.log(first.cam.scale * 1.05).toFixed(4)}, duration: ${tenth(t.hook.end - 0.2)}, ease: 'none' }, 0)`
    : ''
  const markMotion = marks
    .map((m) => {
      const end = t.scenes[m.scene - 1]!.end
      // After a spotlight on the same screen, this one comes in as that one goes, so the page
      // stays dimmed through the move and only the ring changes place: in render 16 the dim lifted
      // during the pan and lit a bright button for a moment.
      const before = marks.find((o) => o.scene === m.scene - 1 && o.layer === m.layer)
      const fadeIn = before
        ? `      tl.fromTo('#mark-${m.scene}', { opacity: 0 }, { opacity: 1, duration: ${TEXT_OUT}, ease: 'power2.out', immediateRender: false }, ${tenth(t.scenes[before.scene - 1]!.end - TEXT_OUT)})`
        : `      tl.fromTo('#mark-${m.scene}', { opacity: 0 }, { opacity: 1, duration: 0.2, ease: 'power2.out', immediateRender: false }, ${m.at})`
      return [
        fadeIn,
        `      tl.to('#mark-${m.scene}', { opacity: 0, duration: 0.25, ease: 'power2.in' }, ${tenth(end - TEXT_OUT)})`,
      ].join('\n')
    })
    .join('\n')
  const actMotion = acts
    .map((a) => {
      const end = tenth(t.scenes[a.scene - 1]!.end - TEXT_OUT)
      const touch = `#touch-${a.scene}`
      const lines = [
        // In from below and to the right, with the two axes on different eases, as a thumb moves.
        `      tl.fromTo('${touch}', { opacity: 0 }, { opacity: 1, duration: 0.15, immediateRender: false }, ${a.at})`,
        `      tl.fromTo('${touch}', { x: 220 }, { x: 0, duration: ${TOUCH_TRAVEL}, ease: 'power2.out', immediateRender: false }, ${a.at})`,
        `      tl.fromTo('${touch}', { y: 360 }, { y: 0, duration: ${TOUCH_TRAVEL}, ease: 'power3.out', immediateRender: false }, ${a.at})`,
        `      tl.to('${touch}', { scale: 0.8, duration: 0.1, ease: 'power2.in' }, ${a.press})`,
        `      tl.to('${touch}', { scale: 1, duration: 0.15, ease: 'power2.out' }, ${tenth(a.press + 0.1)})`,
        `      tl.fromTo('#ripple-${a.scene}', { scale: 0.5, opacity: 0.6 }, { scale: 2.4, opacity: 0, duration: 0.5, ease: 'power2.out', immediateRender: false }, ${a.press})`,
        `      tl.to('${touch}', { opacity: 0, duration: 0.2, ease: 'power2.in' }, ${a.leaves})`,
      ]
      const typedText = script.scenes[a.scene - 1]!.type
      if (typedText && a.element.field) {
        lines.push(`      tl.set('#typed-${a.scene}', { opacity: 1 }, ${tenth(a.press)})`)
        keyTimes(a.press, typedText).forEach((at, k) =>
          lines.push(
            `      tl.set('#typed-${a.scene} .ch:nth-of-type(${k + 1})', { display: 'inline' }, ${at})`,
          ),
        )
        // The text stays in its field while the video stays on this screen: render 15 dropped it at
        // the scene's end, and the next scene showed the field empty again, as if the form had lost
        // it. Only the caret goes, as the field loses focus; the text leaves with its screen.
        lines.push(`      tl.set('#typed-${a.scene} .caret', { display: 'none' }, ${end})`)
        const cut = script.scenes.findIndex((sc, k) => k >= a.scene && sc.shot !== a.layer)
        if (cut >= 0) {
          lines.push(
            `      tl.to('#typed-${a.scene}', { opacity: 0, duration: ${STATE_DISSOLVE}, ease: 'power2.inOut' }, ${t.scenes[cut]!.start})`,
          )
        }
      }
      return lines.join('\n')
    })
    .join('\n')
  // In a narrated video a highlight lights up as the voice says it.
  const spokenHighlight = (i: number) => {
    const highlight = script.scenes[i]?.highlight
    const words = narration?.scenes[i]
    const lineStart = t.voice?.scenes[i]
    if (!highlight || !words || lineStart === undefined) return undefined
    const into = highlightSpokenAt(highlight, words)
    return into === undefined ? undefined : tenth(lineStart + into)
  }
  // In a narrated video each later hook line comes in as the voice says its first word, so the
  // payoff is never read before it is heard (render 17 showed "Not yet." 2 s ahead of the voice).
  // A line the voice never says stays from the first frame, as in a silent video.
  const hookMotion = (() => {
    const said = narration?.hook
    if (!said || t.voice === undefined) return ''
    let from = 0
    return script.hook
      .map((line, k) => {
        const first = bare(line.split(/\s+/)[0] ?? '')
        const found = said.findIndex((w, n) => n >= from && bare(w.word) === first)
        if (found < 0) return undefined
        from = found + 1
        if (k === 0) return undefined
        return `      tl.fromTo('#hook .line:nth-child(${k + 1})', { opacity: 0 }, { opacity: 1, duration: 0.2, ease: 'power2.out' }, ${tenth(t.voice!.hook + said[found]!.start)})`
      })
      .filter((m): m is string => m !== undefined)
      .join('\n')
  })()
  const captionMotion = t.scenes
    .map(({ caption: w }, i) => {
      const lit = spokenHighlight(i)
      return [
        `      tl.from('#${w.id} p', { opacity: 0, y: 24, duration: ${TEXT_IN}, ease: 'power3.out' }, ${w.start})`,
        ...(lit === undefined
          ? []
          : [
              `      tl.fromTo('#${w.id} b', { color: '${ink}' }, { color: '${accent}', duration: 0.2 }, ${lit})`,
            ]),
        `      tl.to('#${w.id} p', { opacity: 0, duration: ${TEXT_OUT}, ease: 'power2.in' }, ${tenth(w.end - TEXT_OUT)})`,
      ].join('\n')
    })
    .join('\n')

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=${width}, height=${height}" />
    <script src="gsap.min.js"></script>
${look.fontHead ? `    ${look.fontHead}\n` : ''}    <style>
      :root { --ground: ${ground}; --ink: ${ink}; --accent: ${accent}; }
      * { margin: 0; padding: 0; box-sizing: border-box; }
      html, body { width: ${width}px; height: ${height}px; overflow: hidden; background: var(--ground); }
      #root { position: relative; width: 100%; height: 100%; color: var(--ink); font-family: ${look.fontFamily}; }
      #card { position: absolute; ${px(layout.card)}; border-radius: 36px; overflow: hidden;
              background: color-mix(in srgb, var(--ink) 8%, var(--ground));
              box-shadow: 0 0 0 2px color-mix(in srgb, var(--ink) 14%, var(--ground)), 0 30px 90px rgba(0, 0, 0, 0.28); }
      #world { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
      .layer { position: absolute; left: 0; top: 0; opacity: 0; }
      .layer img { position: absolute; left: 0; top: 0; display: block; }
      /* A spotlight: everything but the framed element dims, on a dark page or a light one. */
      .mark { position: absolute; border: 4px solid var(--accent); border-radius: 12px; opacity: 0;
              box-shadow: 0 0 0 40000px rgba(0, 0, 0, 0.5); }
      /* A touch: a light disc with a dark ring reads on a dark page or a light one. */
      .touch { position: absolute; border-radius: 50%; opacity: 0; background: rgba(255, 255, 255, 0.55);
               box-shadow: 0 0 0 5px rgba(0, 0, 0, 0.45), 0 10px 30px rgba(0, 0, 0, 0.35); }
      .ripple { position: absolute; inset: 0; border-radius: 50%; border: 6px solid var(--accent); opacity: 0; }
      /* Typed text drawn over a field in the field's own look; the app itself never gets it. */
      .typed { position: absolute; opacity: 0; display: flex; align-items: center; white-space: pre; overflow: hidden; border-radius: 8px; }
      .typed .ch { display: none; }
      .typed .caret { display: inline-block; width: 0.08em; height: 1.15em; margin-left: 0.04em; background: currentColor; }
      #gen-clip { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
      .text { position: absolute; ${px(layout.text)}; display: flex; flex-direction: column; justify-content: center; }
      .hook .line { font-size: ${hookPx}px; font-weight: 800; letter-spacing: -0.035em; line-height: 1.05; white-space: nowrap; }
      .hook .line:last-child { color: var(--accent); }
      .caption p { font-size: ${layout.captionPx}px; font-weight: 800; line-height: 1.16; letter-spacing: -0.02em; }
      .caption b { color: var(--accent); }
      .flat { position: absolute; inset: 0; background: var(--ground); display: flex; flex-direction: column;
              align-items: center; justify-content: center; text-align: center; gap: 40px; }
      .flat .inner { position: absolute; ${px(ratio === '9:16' ? { x: 120, y: 288, w: 768, h: 960 } : { x: 0, y: 0, w: width, h: height })};
                     display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 40px; }
      .close .line { font-size: ${Math.round(layout.captionPx * 1.15)}px; font-weight: 800; line-height: 1.15; }
      .close .host { font-size: ${Math.round(layout.captionPx * 1.25)}px; font-weight: 800; color: var(--accent); }
      .logo { width: ${Math.round(Math.min(width, 1080) * 0.4)}px; height: auto; max-height: ${Math.round(height * 0.12)}px; object-fit: contain; }
      .wordmark { font-size: ${Math.round(layout.hookPx * 0.9)}px; font-weight: 800; letter-spacing: -0.03em; }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="${t.total}" data-width="${width}" data-height="${height}">
      <div id="screen" class="clip" data-start="0" data-duration="${tenth(cardEnd)}" data-track-index="1">
        <div id="card">
          <div id="world">
${layers}
            ${markDivs}${actDivs}
          </div>
${clipVideo}        </div>
      </div>
      <div id="hook" class="text hook clip" data-start="0" data-duration="${t.hook.end}" data-track-index="2">
${script.hook.map((l) => `        <div class="line">${escapeHtml(l)}</div>`).join('\n')}
      </div>
${captions}
      <section id="close" class="flat close clip" data-start="${t.close.start}" data-duration="${tenth(t.close.end - t.close.start)}" data-track-index="40">
        <div class="inner">
          <div class="brand">${logoHtml(input)}</div>
          <div class="line">${escapeHtml(script.close)}</div>
          <div class="host">${escapeHtml(siteHost)}</div>
        </div>
      </section>
    </div>
    <script>
      const tl = gsap.timeline({ paused: true })
      const cam = { cx: 0, cy: 0, ls: 0 }
      const world = document.getElementById('world')
      const card = { w: ${layout.card.w}, h: ${layout.card.h} }
      // The card's centre shows the capture point (cx, cy), drawn at exp(ls): zooms move evenly in log scale.
      function render() {
        const s = Math.exp(cam.ls)
        world.style.transform = 'translate(' + (card.w / 2 - cam.cx * s) + 'px, ' + (card.h / 2 - cam.cy * s) + 'px) scale(' + s + ')'
      }
      tl.eventCallback('onUpdate', render)
${layerMotion}
${cameraMotion}
${drift}
${markMotion}
${actMotion}
      tl.to('#hook', { opacity: 0, y: -30, duration: ${TEXT_OUT}, ease: 'power2.in' }, ${tenth(t.hook.end - TEXT_OUT)})
${hookMotion}
${captionMotion}
      tl.fromTo('#close', { opacity: 0 }, { opacity: 1, duration: ${TEXT_IN}, ease: 'power2.out', immediateRender: false }, ${t.close.start})
      tl.from('#close .brand', { opacity: 0, scale: 0.96, duration: ${TEXT_IN}, ease: 'power3.out' }, ${closeIn(0)})
      tl.from('#close .line', { opacity: 0, y: 30, duration: ${TEXT_IN}, ease: 'power3.out' }, ${closeIn(1)})
      tl.from('#close .host', { opacity: 0, y: 20, duration: ${TEXT_IN}, ease: 'power3.out' }, ${closeIn(2)})
      window.__timelines['main'] = tl
      tl.seek(0)
      render()
    </script>
  </body>
</html>
`
}
