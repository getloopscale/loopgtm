import { z } from 'zod'

/** A colour as the site writes it: `#` and six hex digits. */
export const HEX_COLOR = /^#[0-9a-fA-F]{6}$/

function luminance(color: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(color.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

/**
 * The WCAG contrast ratio of two `#rrggbb` colours, from 1 to 21. It lives here, not on the server,
 * because the kit schema checks it and the Brand page shows it.
 */
export function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

const hex = z.string().regex(HEX_COLOR, 'Expected a colour written as # and six hex digits')

/** The approval queue channel of a brand kit proposal: approving it activates the version. */
export const BRAND_CHANNEL = 'brand'

const palette = z.object({
  background: hex,
  surface: hex,
  line: hex,
  text: hex,
  textMuted: hex,
  /** The accent for text and links. */
  accent: hex,
  accentFill: hex,
  onAccent: hex,
  /** The accent for large marks only, which need 3:1 rather than 4.5:1. */
  accentMark: hex,
})

const fontFile = z.object({
  assetId: z.uuid(),
  format: z.enum(['woff2', 'ttf', 'otf']),
  weight: z.string().regex(/^\d{3}( \d{3})?$/),
  style: z.enum(['normal', 'italic']),
})

/** The colours of one mode, for a proposal that changes some of them. */
export const brandPaletteSchema = palette
export const brandFontFileSchema = fontFile
export const brandHexSchema = hex

const font = z.object({
  family: z.string().regex(/^[A-Za-z0-9 ]{2,40}$/),
  files: z.array(fontFile).max(8),
  /** `unknown` renders with the fallback until the owner confirms the licence. */
  licence: z.enum(['OFL-1.1', 'Apache-2.0', 'owner-confirmed', 'unknown']),
  fallback: z.string().max(120),
})

/** The symbol canvas is 400 by 400 units. */
const coordinate = z.number().min(0).max(400)
/** How far a number inside a path may reach, relative commands included. */
const PATH_NUMBER_LIMIT = 400
const role = z.enum(['ink', 'paper', 'accent'])
const strokeWidth = z.number().min(2).max(24).optional()

const shape = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('line'),
    x1: coordinate,
    y1: coordinate,
    x2: coordinate,
    y2: coordinate,
    strokeWidth,
  }),
  z.object({
    kind: z.literal('path'),
    d: z
      .string()
      .max(2000)
      .regex(/^[MLHVCSQTAZmlhvcsqtaz0-9.,\s-]+$/, 'A path holds only path commands and numbers')
      .superRefine((d, ctx) => {
        for (const n of d.match(/-?\d*\.?\d+/g) ?? []) {
          if (Math.abs(Number(n)) > PATH_NUMBER_LIMIT) {
            ctx.addIssue({
              code: 'custom',
              message: `Path number ${n} is outside -${PATH_NUMBER_LIMIT} to ${PATH_NUMBER_LIMIT}`,
            })
          }
        }
      }),
    fill: role.optional(),
    strokeWidth,
  }),
  z.object({
    kind: z.literal('circle'),
    x: coordinate,
    y: coordinate,
    d: z.number().min(4).max(400),
    fill: role.optional(),
    strokeWidth,
  }),
  z.object({
    kind: z.literal('rect'),
    x: coordinate,
    y: coordinate,
    w: coordinate,
    h: coordinate,
    fill: role.optional(),
    strokeWidth,
  }),
  z.object({
    kind: z.literal('arc'),
    x: coordinate,
    y: coordinate,
    w: coordinate,
    h: coordinate,
    start: z.number(),
    stop: z.number(),
    strokeWidth,
  }),
])

const symbol = z.object({
  name: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  meaning: z.string().min(1).max(120),
  alt: z.string().min(5).max(200),
  /** roughjs draws shape `n` (from 1) of the symbol with seed `seed * 100 + n`. */
  seed: z.number().int().positive(),
  shapes: z.array(shape).min(1).max(40),
})

/** One cover symbol: a model proposes its name, meaning, alt text and shapes; the seed is the server's. */
export const brandSymbolSchema = symbol
export const brandShapeSchema = shape

type Palette = z.infer<typeof palette>

/** Each pair a palette must keep apart, and the ratio it needs. The Brand page shows the same pairs. */
export const CONTRAST_PAIRS: { fg: keyof Palette; bg: keyof Palette; min: number }[] = [
  { fg: 'text', bg: 'background', min: 4.5 },
  { fg: 'accent', bg: 'background', min: 4.5 },
  { fg: 'onAccent', bg: 'accentFill', min: 4.5 },
  { fg: 'accentMark', bg: 'background', min: 3 },
]

/** A ratio rounded down to one decimal, so a failing ratio never reads as the minimum. */
export const formatRatio = (r: number) => String(Math.floor(r * 10) / 10)

export const brandKitSchema = z
  .object({
    schemaVersion: z.literal(1),
    colors: z.object({ light: palette, dark: palette }),
    fonts: z.object({ sans: font, mono: font.optional() }),
    logos: z.object({ onLight: z.uuid().optional(), onDark: z.uuid().optional() }),
    cover: z.object({ background: hex, topicColors: z.record(z.string(), hex) }),
    symbols: z.array(symbol).max(64),
    imagery: z.object({
      banned: z.array(z.string().min(2).max(80)).max(30),
      rules: z.array(z.string().min(5).max(300)).max(20),
    }),
    motion: z.object({ rules: z.array(z.string().min(5).max(300)).max(20) }),
    /** Which palette videos are drawn in. A kit without it draws videos light. */
    video: z.object({ mode: z.enum(['light', 'dark']) }).optional(),
  })
  .superRefine((kit, ctx) => {
    for (const mode of ['light', 'dark'] as const) {
      const colors = kit.colors[mode]
      for (const { fg, bg, min } of CONTRAST_PAIRS) {
        const measured = contrast(colors[fg], colors[bg])
        if (measured < min) {
          ctx.addIssue({
            code: 'custom',
            path: ['colors', mode, fg],
            message: `${mode === 'light' ? 'Light' : 'Dark'} ${fg} ${colors[fg]} on ${bg} ${colors[bg]} is ${formatRatio(measured)}:1, needs ${min}:1`,
          })
        }
      }
    }
    const names = new Set<string>()
    const seeds = new Set<number>()
    kit.symbols.forEach((s, i) => {
      if (names.has(s.name)) {
        ctx.addIssue({
          code: 'custom',
          path: ['symbols', i, 'name'],
          message: `Symbol name "${s.name}" is used twice`,
        })
      }
      if (seeds.has(s.seed)) {
        ctx.addIssue({
          code: 'custom',
          path: ['symbols', i, 'seed'],
          message: `Symbol seed ${s.seed} is used twice`,
        })
      }
      names.add(s.name)
      seeds.add(s.seed)
    })
  })

export type BrandKit = z.infer<typeof brandKitSchema>

const base64 = z
  .string()
  .min(1)
  .regex(/^[A-Za-z0-9+/]*={0,2}$/, 'Expected the file as base64, without a data: prefix')

/**
 * `POST /api/projects/:id/brand/uploads`: a font file for the sans family, or a logo for one mode.
 * The file travels as base64; its type is checked from its bytes on the server.
 */
export const brandUploadSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('font'),
    family: font.shape.family,
    weight: fontFile.shape.weight,
    style: fontFile.shape.style,
    licence: font.shape.licence,
    format: fontFile.shape.format,
    data: base64,
  }),
  z.object({
    kind: z.literal('logo'),
    mode: z.enum(['onLight', 'onDark']),
    data: base64,
  }),
])

export type BrandUpload = z.infer<typeof brandUploadSchema>
export type BrandPalette = Palette
export type BrandSymbol = BrandKit['symbols'][number]
export type BrandShape = BrandSymbol['shapes'][number]

export type BrandVersionState = 'proposed' | 'active' | 'superseded' | 'rejected' | 'stale'
export type BrandOrigin = 'import' | 'site' | 'proposal' | 'restore' | 'upload'

/** One version of a project's kit as the panel lists it, without the kit itself. */
export type BrandVersionView = {
  id: string
  number: number
  state: BrandVersionState
  origin: BrandOrigin
  summary: string
  author: string
  baseVersionId: string | null
  restoredFromId: string | null
  createdAt: string
  activatedAt: string | null
}

/** `GET /api/projects/:id/brand`: the active kit, if any, and every version, newest first. */
export type BrandView = {
  active: (BrandVersionView & { kit: BrandKit }) | null
  versions: BrandVersionView[]
}

/** One change a proposal makes, as the approval card lists it. `color` draws both values as swatches. */
export type BrandChange = {
  label: string
  before: string | null
  after: string | null
  color: boolean
}

/** The sample renders of one version as the panel shows them: image addresses, or null when absent. */
export type BrandPreviewView = {
  cover: string | null
  figure: string | null
  videoFrame: string | null
  /** Why the video frame could not be rendered, when it could not. */
  videoFrameError?: string
}

/** A brand kit proposal on its approval card: what changes, and the renders before and after it. */
export type BrandProposalView = {
  version: number
  /** The version it was built on; null when the project had no kit. */
  baseVersion: number | null
  state: BrandVersionState
  changes: BrandChange[]
  before: BrandPreviewView | null
  after: BrandPreviewView | null
}
