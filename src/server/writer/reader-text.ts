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
