import { storySchema, type Story } from '../../shared/story'
import { modelChoices } from '../models/fallback'
import { runForResult } from '../models/run'
import { retryOnNoResult } from '../models/settle'

import { STORY_FIELD, storyMethod } from './method'
import {
  rewriteRequest,
  storyLines,
  storyReviewer,
  StoryRefusedError,
  type ReviewStory,
} from './review'

/** Finds the story of a film before the studio spends most of an hour on it. */
export type PlanStory = (input: {
  project: { id: string; name: string; language: string }
  topic: string | null
  sources: string
  signal?: AbortSignal
}) => Promise<Story>

/**
 * The story of a film, planned from the project's documents and accepted by the reviewer. A story
 * sent back is planned once more; a second refusal throws, with what was wrong.
 */
export function storyPlanner(
  deps: {
    write?: (prompt: { system: string; message: string }) => Promise<Story>
    review?: ReviewStory
  } = {},
): PlanStory {
  return async ({ project, topic, sources, signal }) => {
    const write =
      deps.write ??
      (async (prompt) => {
        const run = await retryOnNoResult(
          () =>
            runForResult({
              name: 'story-plan',
              ledger: { agent: 'video', projectId: project.id },
              ...prompt,
              schema: storySchema,
              signal,
              choices: modelChoices(),
            }),
          { signal },
        )
        return run.result
      })
    const review = deps.review ?? storyReviewer({ projectId: project.id, signal })
    const system = [
      `You plan the story of a launch film for ${project.name}, before anyone directs it. Pick one reader, one pain and one promise; a film that tells two stories tells none.`,
      'State only what the sources say. The proof has to be something a film can show: a screen, a step, a real number.',
      STORY_FIELD,
      `Write the fields in ${project.language === 'pt-BR' ? 'Brazilian Portuguese' : 'English'}. Finish by calling submit_result with the fields of the story.`,
      '',
      storyMethod('film'),
    ].join('\n')
    const message = [
      ...(topic ? ['## What the film is about', topic, ''] : []),
      '## The sources',
      sources,
    ].join('\n')
    let feedback = ''
    let problems: string[] = []
    for (let tries = 0; tries < 2; tries++) {
      const story = await write({ system, message: feedback ? `${message}\n${feedback}` : message })
      const text = storyLines(story)
      problems = await review({ format: 'film', text, story, sources: message })
      if (problems.length === 0) return story
      feedback = rewriteRequest(text, problems)
    }
    throw new StoryRefusedError(problems)
  }
}
