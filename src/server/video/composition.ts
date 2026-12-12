/**
 * A short video as a HyperFrames composition (module 18).
 *
 * The video agent writes a script, never HTML: the hook, one scene per screenshot of the project's
 * own site, and a closing line. This file turns that script into the same video in each aspect
 * ratio, so every frame shows real material and the model cannot put markup or code in it.
 *
 * A project with a brand kit is drawn in the kit's dark colours and its own font file, copied next
 * to the HTML so the renderer needs no network for it. A project without a kit keeps what it had
 * before kits: the model picks the palette and a Google Fonts family.
 */
import { z } from 'zod'

import type { BrandKit } from '../../shared/brand'
import { readableInk } from '../brand/contrast'
import { BrandFontError } from '../images/brand-style'

export const RATIOS = {
  '9:16': { width: 1080, height: 1920 },
  '1:1': { width: 1080, height: 1080 },
  '16:9': { width: 1920, height: 1080 },
} as const
export type Ratio = keyof typeof RATIOS

const HOOK_SECONDS = 3.2
const SCENE_SECONDS = 4.2
const CLOSE_SECONDS = 3.4
const FADE_SECONDS = 0.3
/** The shots are phone screens, captured at this aspect ratio (width / height). */
const SHOT_ASPECT = 9 / 16

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'A colour is a six digit hex code like #c4e34f')

/** The shot ref of a scene that plays a generated clip instead of a screenshot. */
export const GENERATED = 'GEN'

/** What the model chooses about the look of a video, only for a project without a brand kit. */
const scriptLook = z.object({
  palette: z.object({ ground: hex, ink: hex, accent: hex }),
  font: z
    .string()
    .regex(/^[A-Za-z0-9 ]{2,40}$/, 'A Google Fonts family name')
    .optional(),
})

/**
 * The script the model writes. With `kit`, the project's brand kit sets the colours and the font,
 * so the script has neither, and a palette the model sends anyway is dropped.
 */
export function scriptSchema(
  shotRefs: string[],
  opts: { generated?: boolean; kit?: boolean } = {},
) {
  const refs = new Set(opts.generated ? [...shotRefs, GENERATED] : shotRefs)
  const words = z.object({
    title: z.string().min(3).max(100),
    persona: z.string().min(3).max(200),
    brief: z.string().min(20).max(600),
    hook: z.array(z.string().min(1).max(32)).min(1).max(3),
    scenes: z
      .array(
        z
          .object({
            shot: z.string().refine((s) => refs.has(s), 'Use the ref of a captured shot'),
            caption: z.string().min(3).max(90),
            highlight: z.string().min(2).max(40).optional(),
            /** What a generated clip shows; only for the GEN shot. */
            prompt: z.string().min(20).max(400).optional(),
          })
          .refine((s) => !s.highlight || s.caption.includes(s.highlight), {
            message: 'The highlight is a part of its caption, copied exactly',
          })
          .refine((s) => (s.shot === GENERATED) === Boolean(s.prompt), {
            message: 'A GEN scene needs a prompt, and only a GEN scene has one',
          }),
      )
      .min(1)
      .max(4)
      .refine((scenes) => scenes.filter((s) => s.shot === GENERATED).length <= 1, {
        message: 'At most one scene is generated',
      }),
    close: z.string().min(3).max(70),
  })
  return opts.kit ? words : words.extend(scriptLook.shape)
}
/** A script; it has `palette`, and maybe `font`, only when the project had no brand kit. */
export type VideoScript = z.infer<ReturnType<typeof scriptSchema>> &
  Partial<z.infer<typeof scriptLook>>

export type Shot = { ref: string; file: string; text: string }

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
): VideoBrand {
  const colors = kit.colors[kit.video?.mode ?? 'light']
  const palette = readablePalette(colors.background, colors.text, [
    colors.accentFill,
    colors.accent,
  ])
  const sans = kit.fonts.sans
  const fallback = safeFontList(sans.fallback)
  if (sans.licence === 'unknown') {
    return { palette, fontFamily: fallback, fontName: sans.family, fontFiles: [] }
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
  return { palette, fontFamily: `'${sans.family}', ${fallback}`, fontName: sans.family, fontFiles }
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

type Segment = { id: string; start: number; duration: number }

const tenth = (n: number) => Math.round(n * 10) / 10

/** When each part of the video starts and how long it lasts, in seconds. */
export function timeline(script: VideoScript): Segment[] {
  const parts = [
    { id: 'hook', duration: HOOK_SECONDS },
    ...script.scenes.map((_, i) => ({ id: `scene-${i + 1}`, duration: SCENE_SECONDS })),
    { id: 'close', duration: CLOSE_SECONDS },
  ]
  let at = 0
  return parts.map((p) => {
    const segment = { ...p, start: tenth(at) }
    at += p.duration
    return segment
  })
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function captionHtml(caption: string, highlight?: string) {
  if (!highlight) return escapeHtml(caption)
  const at = caption.indexOf(highlight)
  return `${escapeHtml(caption.slice(0, at))}<b>${escapeHtml(highlight)}</b>${escapeHtml(caption.slice(at + highlight.length))}`
}

/** Where the phone and the caption sit: under each other when tall, side by side otherwise. */
function layout(ratio: Ratio) {
  const { width, height } = RATIOS[ratio]
  if (ratio === '9:16') {
    const phoneW = 720
    return {
      phone: { left: (width - phoneW) / 2, top: 170, width: phoneW, height: phoneW / SHOT_ASPECT },
      caption: `left:80px;right:80px;bottom:120px;text-align:center;font-size:56px`,
      hookSize: 120,
    }
  }
  const phoneH = height - 180
  const phoneW = Math.round(phoneH * SHOT_ASPECT)
  const left = ratio === '1:1' ? 90 : 300
  const textLeft = left + phoneW + 80
  return {
    phone: { left, top: 90, width: phoneW, height: phoneH },
    caption: `left:${textLeft}px;right:90px;top:50%;transform:translateY(-50%);font-size:${ratio === '1:1' ? 54 : 64}px`,
    hookSize: ratio === '1:1' ? 104 : 128,
  }
}

export function buildComposition(input: {
  script: VideoScript
  shots: Shot[]
  ratio: Ratio
  /** The host the closing card shows, taken from the project, never from the model. */
  siteHost: string
  /** The generated clip's file, when a scene uses the GEN shot. */
  clip?: string
  /** The project's brand kit as a video draws it; without it the script's palette is used. */
  brand?: VideoBrand
}) {
  const { script, ratio, siteHost } = input
  const { width, height } = RATIOS[ratio]
  const parts = timeline(script)
  const total = tenth(parts.at(-1)!.start + parts.at(-1)!.duration)
  const look = input.brand ? brandLook(input.brand) : modelLook(script)
  const { ground, ink, accent } = look.palette
  const box = layout(ratio)
  const fileOf = new Map(input.shots.map((s) => [s.ref, s.file]))
  const at = (id: string) => parts.find((p) => p.id === id)!

  const scenes = script.scenes
    .map((scene, i) => {
      const seg = at(`scene-${i + 1}`)
      const media =
        scene.shot === GENERATED
          ? `<video id="clip-${i + 1}" src="${escapeHtml(input.clip ?? '')}" data-start="${seg.start}" data-duration="${seg.duration}" data-track-index="${20 + i}" muted playsinline></video>`
          : `<img src="${escapeHtml(fileOf.get(scene.shot) ?? '')}" alt="" />`
      return `      <section id="scene-${i + 1}" class="scene clip" data-start="${seg.start}" data-duration="${seg.duration}" data-track-index="${i + 1}">
        <div class="phone">${media}</div>
        <div class="caption">${captionHtml(scene.caption, scene.highlight)}</div>
      </section>`
    })
    .join('\n')

  const sceneMotion = script.scenes
    .map((scene, i) => {
      const seg = at(`scene-${i + 1}`)
      const id = `#scene-${i + 1}`
      return [
        `      tl.from('${id} .phone', { y: 120, opacity: 0, duration: 0.6, ease: 'power3.out' }, ${seg.start})`,
        scene.shot === GENERATED
          ? ''
          : `      tl.fromTo('${id} img', { scale: 1 }, { scale: 1.05, duration: ${seg.duration}, ease: 'none' }, ${seg.start})`,
        `      tl.from('${id} .caption', { opacity: 0, y: 30, duration: 0.4 }, ${tenth(seg.start + 0.3)})`,
        `      tl.to('${id}', { opacity: 0, duration: ${FADE_SECONDS} }, ${tenth(seg.start + seg.duration - FADE_SECONDS)})`,
      ]
        .filter(Boolean)
        .join('\n')
    })
    .join('\n')

  const hook = at('hook')
  const close = at('close')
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
      #root { position: relative; width: 100%; height: 100%; color: var(--ink);
              font-family: ${look.fontFamily}; }
      .scene { position: absolute; inset: 0; }
      .hook { display: flex; flex-direction: column; justify-content: center; padding: 0 ${Math.round(width * 0.09)}px; }
      .hook .line { font-size: ${box.hookSize}px; font-weight: 800; letter-spacing: -0.035em; line-height: 1.05; }
      .hook .line:last-child { color: var(--accent); }
      .phone { position: absolute; left: ${box.phone.left}px; top: ${box.phone.top}px; width: ${box.phone.width}px;
               height: ${Math.round(box.phone.height)}px; border-radius: 48px; overflow: hidden;
               border: 6px solid color-mix(in srgb, var(--ink) 18%, var(--ground)); background: #000;
               box-shadow: 0 40px 120px rgba(0, 0, 0, 0.45); }
      .phone video { width: 100%; height: 100%; object-fit: cover; display: block; }
      .phone img { width: 100%; height: 100%; object-fit: cover; object-position: top; display: block; transform-origin: 50% 0; }
      .caption { position: absolute; ${box.caption}; font-weight: 800; line-height: 1.18; letter-spacing: -0.02em; }
      .caption b { color: var(--accent); }
      .close { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 44px;
               text-align: center; padding: 0 ${Math.round(width * 0.1)}px; }
      .close .line { font-size: ${Math.round(box.hookSize * 0.5)}px; font-weight: 800; }
      .close .host { font-size: ${Math.round(box.hookSize * 0.62)}px; font-weight: 800; color: var(--accent); }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="${total}" data-width="${width}" data-height="${height}">
      <section id="hook" class="scene hook clip" data-start="${hook.start}" data-duration="${hook.duration}" data-track-index="0">
${script.hook.map((l) => `        <div class="line">${escapeHtml(l)}</div>`).join('\n')}
      </section>
${scenes}
      <section id="close" class="scene close clip" data-start="${close.start}" data-duration="${close.duration}" data-track-index="${script.scenes.length + 1}">
        <div class="line">${escapeHtml(script.close)}</div>
        <div class="host">${escapeHtml(siteHost)}</div>
      </section>
    </div>
    <script>
      const tl = gsap.timeline({ paused: true })
      tl.from('#hook .line', { yPercent: 60, opacity: 0, duration: 0.55, ease: 'power4.out', stagger: 0.2 }, 0.1)
      tl.to('#hook', { opacity: 0, duration: ${FADE_SECONDS} }, ${tenth(hook.duration - FADE_SECONDS)})
${sceneMotion}
      tl.from('#close .line', { opacity: 0, y: 40, duration: 0.5, ease: 'power3.out' }, ${tenth(close.start + 0.1)})
      tl.from('#close .host', { opacity: 0, scale: 0.9, duration: 0.5, ease: 'back.out(2)' }, ${tenth(close.start + 0.5)})
      window.__timelines['main'] = tl
      tl.seek(0)
    </script>
  </body>
</html>
`
}
