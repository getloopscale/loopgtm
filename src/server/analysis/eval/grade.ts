import { numbersIn, readings, unsupportedNumbers } from '../citations'
import type { EvalWorld } from './fixture'
import type { Expected, Question } from './questions'

export type Grade = {
  pass: boolean
  /** Expected numbers the answer does not carry. */
  missing: Expected[]
  /** For a question the data cannot answer: numbers the answer gave anyway. */
  invented: string[]
}

/** Words that say the data is not there. */
const NO_DATA =
  /\b(?:unknown|(?:do not|don't|does not|doesn't|cannot|can't|couldn't|could not|no|not)\b[^.\n]{0,60}\b(?:have|track|tracked|verify|determine|available|data|record|recorded|source|measure|measured|split|break|know))/i

/** Every number the made up project holds, in any form a tool shows it. */
function worldNumbers(world: EvalWorld): string[] {
  return [
    JSON.stringify(world.analytics(11)),
    JSON.stringify(world.ranks),
    JSON.stringify(world.geo),
    JSON.stringify(world.posts),
    JSON.stringify(world.audit),
  ]
}

/**
 * Grades one answer. An answerable question passes when every expected number is in the answer,
 * written in any common way (1,234 or 1234; 38.5 or 38.5%). An unanswerable one passes when the
 * answer says the data is missing and gives no figure that is neither in the question nor in the
 * project's data.
 */
export function grade(answer: string, question: Question, world: EvalWorld): Grade {
  if (question.unanswerable) {
    const invented = unsupportedNumbers(answer, {
      question: question.text,
      toolOutputs: worldNumbers(world),
    })
    // Models write the curly apostrophe: can’t.
    const says = NO_DATA.test(answer.replace(/[\u2018\u2019]/g, "'"))
    return { pass: invented.length === 0 && says, missing: [], invented }
  }
  const written = numbersIn(answer).flatMap(readings)
  const missing = question
    .expect(world)
    .filter((e) => !written.some((v) => Math.abs(v - e.value) <= e.tolerance))
  return { pass: missing.length === 0, missing, invented: [] }
}
