import type { BrandChange, BrandKit } from '../../shared/brand'

/** `accentFill` as a reader says it: "Accent fill". */
function words(key: string) {
  const spaced = key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

const NAMED: Record<string, string> = {
  'cover.background': 'Cover background',
  'fonts.sans.family': 'Sans font',
  'fonts.sans.fallback': 'Sans fallback',
  'fonts.sans.licence': 'Sans font licence',
  'fonts.sans.files': 'Sans font files',
  'fonts.mono.family': 'Mono font',
  'fonts.mono.fallback': 'Mono fallback',
  'fonts.mono.licence': 'Mono font licence',
  'fonts.mono.files': 'Mono font files',
  'logos.onLight': 'Logo on light',
  'logos.onDark': 'Logo on dark',
  'imagery.banned': 'Banned imagery',
  'imagery.rules': 'Imagery rules',
  'motion.rules': 'Motion rules',
  'video.mode': 'Video palette',
  symbols: 'Symbols',
}

function labelOf(path: string[]): string {
  const [head, second, third] = path
  if (head === 'colors' && second && third) return `${words(third)} (${second})`
  if (head === 'cover' && second === 'topicColors' && third) return `Topic colour (${third})`
  return NAMED[path.join('.')] ?? path.map(words).join(' ')
}

const isColor = (path: string[]) =>
  path[0] === 'colors' || (path[0] === 'cover' && path[1] !== undefined)

/** A value as one short line: lists joined, symbols by name, font files counted. */
function show(path: string[], value: unknown): string | null {
  if (value === undefined || value === null) return null
  if (Array.isArray(value)) {
    if (path.at(-1) === 'files') return value.length === 1 ? '1 file' : `${value.length} files`
    if (value.length === 0) return 'none'
    return value
      .map((item) =>
        typeof item === 'object' && item !== null && 'name' in item
          ? String(item.name)
          : String(item),
      )
      .join('; ')
  }
  return String(value)
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

function walk(path: string[], before: unknown, after: unknown, out: BrandChange[]) {
  if (isRecord(before) || isRecord(after)) {
    const a = isRecord(before) ? before : {}
    const b = isRecord(after) ? after : {}
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      walk([...path, key], a[key], b[key], out)
    }
    return
  }
  if (JSON.stringify(before) === JSON.stringify(after)) return
  out.push({
    label: labelOf(path),
    before: show(path, before),
    after: show(path, after),
    color: isColor(path),
  })
}

/** Every value that differs between two kits, in the kit's own order. */
export function kitChanges(before: BrandKit, after: BrandKit): BrandChange[] {
  const out: BrandChange[] = []
  walk([], before, after, out)
  return out
}

/** One change as the card's text and the history say it: "Accent (light): #556B00 → #2C5E99". */
export function changeLine(change: BrandChange): string {
  return `${change.label}: ${change.before ?? 'none'} → ${change.after ?? 'none'}`
}
