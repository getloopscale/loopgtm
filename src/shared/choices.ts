/** Answers a bot may offer the owner in one message; more than this is a form, not a question. */
export const MAX_CHOICES = 4

/** A fenced `choices` block that closes the message, one answer per line. */
const BLOCK = /\n*```choices[^\n]*\n([\s\S]*?)\n?```\s*$/

/** A list mark or a letter the model may put before an answer: `- `, `* `, `A) `, `b. `, `3. `. */
const MARK = /^(?:[-*•]\s+)?(?:(?:[A-Da-d]|\d)[).:]\s+)?/

/**
 * Splits a bot's message into the text to show and the answers it offers. A bot offers answers by
 * ending the message with a `choices` block; the page shows each one as a button that sends it.
 */
export function splitChoices(text: string): { body: string; choices: string[] } {
  const block = BLOCK.exec(text)
  if (!block) return { body: text, choices: [] }
  const choices = block[1]!
    .split('\n')
    .map((line) => line.trim().replace(MARK, '').trim())
    .filter((line) => line !== '')
    .slice(0, MAX_CHOICES)
  return { body: text.slice(0, block.index).trimEnd(), choices }
}
