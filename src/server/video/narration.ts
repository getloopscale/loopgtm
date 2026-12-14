/**
 * What a video's narration may say. On screen a number is always the page's own, written the same
 * way; spoken, it may also be rounded, but only towards a word that says so (Paulo, 2026-12-13):
 * "almost 5,000" for 4,931, "over 4,900" for it, never "5,000".
 */

/**
 * How far a rounded number may stray from the screen's, as a share of it, and how many significant
 * digits it may keep: "almost 5,000" for 4,931 is 1.4% and reads as honest, for 4,550 it would
 * read as inflated (the video session's review, 2026-12-14).
 */
const ROUNDING_REACH = 0.05
const ROUND_DIGITS = 2

/** Whether a number is a round figure: no more than ROUND_DIGITS significant digits. */
const isRound = (n: number) =>
  n > 0 && String(n).replace('.', '').replace(/^0+/, '').replace(/0+$/, '').length <= ROUND_DIGITS

const NUMBER = /\d[\d.,]*%?/g

/** A number token's value: "4,931" and "4.931" are thousands, "4.5" and "4,5" decimals. */
function valueOf(token: string): number {
  const digits = token.replace(/%$/, '').replace(/[.,]$/, '')
  if (/^\d{1,3}([.,]\d{3})+$/.test(digits)) return Number(digits.replace(/[.,]/g, ''))
  return Number(digits.replace(',', '.'))
}

const ALMOST = /(?:almost|quase)\s+$/i
const OVER = /(?:over|mais de)\s+$/i

/**
 * Whether every number a narration line states is one the screens show as written, or a screen
 * number rounded to a round figure within 5% of it: up after "almost" ("quase"), down after "over"
 * ("mais de").
 * A percentage stays a percentage.
 */
export function spokenNumbersHold(line: string, screens: string): boolean {
  const shown = [...screens.matchAll(NUMBER)].map((m) => m[0].replace(/[.,]$/, ''))
  for (const match of line.matchAll(NUMBER)) {
    const token = match[0].replace(/[.,]$/, '')
    const before = line.slice(0, match.index)
    // "Over 4,931" when the screen says 4,931 is untrue, so a rounding word always means rounding.
    if (shown.includes(token) && !ALMOST.test(before) && !OVER.test(before)) continue
    const said = valueOf(token)
    const percent = token.endsWith('%')
    const kin = shown.filter((s) => s.endsWith('%') === percent).map(valueOf)
    const rounds = !isRound(said)
      ? false
      : ALMOST.test(before)
        ? kin.some((v) => v < said && said <= v * (1 + ROUNDING_REACH))
        : OVER.test(before)
          ? kin.some((v) => said < v && said >= v * (1 - ROUNDING_REACH))
          : false
    if (!rounds) return false
  }
  return true
}
