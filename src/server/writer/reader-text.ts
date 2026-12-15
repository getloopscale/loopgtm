/**
 * A line that speaks to whoever reviews the article instead of to its reader: an editorial note, a
 * reminder to check something, a to-do. It may start with a heading, a list mark or bold.
 */
const NOTE_FOR_EDITOR =
  /^\s*(?:#{1,6}\s+|[-*+]\s+)?(?:\*\*|__)?\s*(?:editorial (?:review|note)|editor'?s note|note (?:to|for) (?:the )?(?:editor|reviewer)s?|reviewer'?s? note|todo|tbd|fixme)\b/i

/**
 * The problems of an article body that is meant for readers, one sentence each for the model to fix,
 * or nothing when it passes: no line is a note for an editor. A writer that cannot back a figure or a
 * fact leaves it out; a note in its place would be published as part of the article.
 */
export function checkReaderText(markdown: string): string[] {
  return markdown
    .split('\n')
    .flatMap((line, i) =>
      NOTE_FOR_EDITOR.test(line)
        ? [
            `Line ${i + 1} is a note for an editor, not text for the reader: remove it, and leave out what the sources do not show`,
          ]
        : [],
    )
}

/** Common Portuguese words that are not English words, enough to tell the two languages apart. */
const PORTUGUESE_WORDS = new Set(
  'que não para uma um com os dos das ou você é são em ao aos à pelo pela seu sua quem mais de da na nos nas se como por mas quando está ser ter'.split(
    ' ',
  ),
)
const ENGLISH_WORDS = new Set(
  'the and of to is are in for with that this it on your you or by from be can when not an at which'.split(
    ' ',
  ),
)
/** Below this many words a line is too short to tell its language. */
const MIN_WORDS = 8
/** One line may quote another language; from this many on, it is a second version of the text. */
const MIN_PORTUGUESE_LINES = 2

function isPortuguese(line: string): boolean {
  const words =
    line
      .replace(/\]\([^)]*\)/g, ']')
      .replace(/`[^`]*`/g, ' ')
      .toLowerCase()
      .match(/\p{L}+/gu) ?? []
  if (words.length < MIN_WORDS) return false
  const portuguese = words.filter((w) => PORTUGUESE_WORDS.has(w)).length
  const english = words.filter((w) => ENGLISH_WORDS.has(w)).length
  return portuguese >= 3 && portuguese > english
}

/**
 * The article is written once, in English, and translated afterwards. A writer whose brief names
 * both languages may put both versions in one text, and the translation then repeats the article;
 * this names the line where the Portuguese starts, or returns nothing when there is none.
 */
export function checkOneLanguage(markdown: string): string[] {
  let inCode = false
  let heading: number | undefined
  let first: number | undefined
  let count = 0
  markdown.split('\n').forEach((line, i) => {
    if (/^\s*(?:```|~~~)/.test(line)) inCode = !inCode
    else if (inCode) return
    else if (/^#{1,6}\s/.test(line)) heading = i + 1
    else if (isPortuguese(line)) {
      count += 1
      first ??= heading ?? i + 1
    } else if (line.trim() !== '' && first === undefined) heading = undefined
  })
  return count >= MIN_PORTUGUESE_LINES
    ? [
        `The article has text in Portuguese from line ${first} on: write it once, in English only. The Portuguese version is made from it afterwards`,
      ]
    : []
}
