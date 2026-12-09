/**
 * Telling the same story apart from different sources: one canonical address per page, titles
 * compared word by word, and a 64 bit SimHash of title and summary for a story copied with small
 * changes. On a title alone one extra word moves the fingerprint about 8 bits, so a story without a
 * summary is compared by its title only, and a fingerprint match also needs both texts long enough
 * and sharing most of their words, a guard MediaRAG uses as well. The techniques follow
 * the n8n news digest (Jaccard of titles at 0.6 within 72 hours) and MediaRAG (SimHash); no code
 * was taken from either.
 */
import { STOP_WORDS, words } from './words'

/** Query parameters that only say where a click came from. */
const TRACKING = /^(utm_.+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|ref|ref_src)$/i

export function canonicalUrl(address: string): string {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    throw new Error(`Not a web address: ${address}`)
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`Not a web address: ${address}`)
  }
  const host = url.host.toLowerCase().replace(/^www\./, '')
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : '/'
  const query = [...url.searchParams]
    .filter(([key]) => !TRACKING.test(key))
    .sort(([a, av], [b, bv]) => a.localeCompare(b) || av.localeCompare(bv))
  const search = query.length ? `?${new URLSearchParams(query).toString()}` : ''
  return `${url.protocol}//${host}${path}${search}`
}

const titleWords = (title: string) => new Set(words(title).filter((w) => !STOP_WORDS.has(w)))

/** Jaccard of the two titles' words: shared words over all words, from 0 to 1. */
export function titleSimilarity(a: string, b: string): number {
  const left = titleWords(a)
  const right = titleWords(b)
  if (!left.size && !right.size) return 1
  let shared = 0
  for (const w of left) if (right.has(w)) shared++
  return shared / (left.size + right.size - shared)
}

const meaningful = (text: string) => new Set(words(text).filter((w) => !STOP_WORDS.has(w)))

/** Whether two texts are long enough, and share enough words, for their fingerprints to count. */
function fingerprintsComparable(a: Set<string>, b: Set<string>): boolean {
  if (a.size < SIMHASH_MIN_WORDS || b.size < SIMHASH_MIN_WORDS) return false
  let shared = 0
  for (const w of a) if (b.has(w)) shared++
  return shared / Math.min(a.size, b.size) >= SIMHASH_MIN_CONTAINMENT
}

const MASK = (1n << 64n) - 1n

/** FNV-1a, 64 bits. */
function fnv(text: string): bigint {
  let hash = 0xcbf29ce484222325n
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= BigInt(byte)
    hash = (hash * 0x100000001b3n) & MASK
  }
  return hash
}

/** Characters per shingle: a title has too few words for SimHash to settle on words alone. */
const SHINGLE = 4

/** Charikar's SimHash over overlapping character shingles of the text's words. */
export function simhash(text: string): bigint {
  const joined = words(text).join(' ')
  const features: string[] = []
  for (let i = 0; i + SHINGLE <= joined.length; i++) features.push(joined.slice(i, i + SHINGLE))
  if (!features.length && joined) features.push(joined)
  const weights = new Array<number>(64).fill(0)
  for (const feature of features) {
    const hash = fnv(feature)
    for (let bit = 0; bit < 64; bit++) weights[bit]! += (hash >> BigInt(bit)) & 1n ? 1 : -1
  }
  return weights.reduce((acc, weight, bit) => (weight > 0 ? acc | (1n << BigInt(bit)) : acc), 0n)
}

export function hamming(a: bigint, b: bigint): number {
  let x = a ^ b
  let count = 0
  while (x) {
    count += Number(x & 1n)
    x >>= 1n
  }
  return count
}

/** Titles this alike, within the window, are the same story. */
const SAME_TITLE = 0.6
/** MediaRAG's default distance for 64 bit fingerprints. */
const SAME_SIMHASH = 4
/** A fingerprint match counts only between texts this long that share this much of their words. */
const SIMHASH_MIN_WORDS = 20
const SIMHASH_MIN_CONTAINMENT = 0.8
const WINDOW_MS = 72 * 3_600_000

type Story = { id: string; title: string; summary?: string; url: string; publishedAt: Date }

/** Groups stories that are the same news, each group in the order the stories came. */
export function clusterNews<T extends Story>(stories: readonly T[]): T[][] {
  const parent = stories.map((_, i) => i)
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i]!)))
  const join = (a: number, b: number) => {
    parent[root(b)] = root(a)
  }
  const prepared = stories.map((s) => ({
    url: canonicalUrl(s.url),
    // SimHash settles only on a text of some length, so it reads the title with the summary.
    hash: s.summary ? simhash(`${s.title} ${s.summary}`) : undefined,
    words: meaningful(`${s.title} ${s.summary ?? ''}`),
    time: s.publishedAt.getTime(),
  }))
  for (let i = 0; i < stories.length; i++) {
    for (let j = i + 1; j < stories.length; j++) {
      const a = prepared[i]!
      const b = prepared[j]!
      if (a.url === b.url) join(i, j)
      else if (Math.abs(a.time - b.time) <= WINDOW_MS) {
        if (
          titleSimilarity(stories[i]!.title, stories[j]!.title) >= SAME_TITLE ||
          (a.hash !== undefined &&
            b.hash !== undefined &&
            hamming(a.hash, b.hash) <= SAME_SIMHASH &&
            fingerprintsComparable(a.words, b.words))
        ) {
          join(i, j)
        }
      }
    }
  }
  const groups = new Map<number, T[]>()
  stories.forEach((story, i) => {
    const key = root(i)
    groups.set(key, [...(groups.get(key) ?? []), story])
  })
  return [...groups.values()]
}
