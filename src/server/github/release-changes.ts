/**
 * Posts about what a release changed for the people who use it, written by the team's releases bot
 * for its own X account. The owner chose the format of the updates accounts of developer companies
 * (2026-12-14, after @ClaudeDevs): one change per post, saying what changed, who gets it and how to
 * use it or turn it off, with the release address as the first reply and never in the post. A
 * change only maintainers notice (tests, CI, refactors, dependency bumps, docs) gets no post, and a
 * release made only of those gets none at all.
 */
import twitter from 'twitter-text'
import { and, desc, eq } from 'drizzle-orm'
import { z } from 'zod'

import { joinThread, postIssues } from '../../shared/limits'
import { storySchema, type Story } from '../../shared/story'
import type { Database } from '../db'
import { documents, drafts, projects } from '../db/schema'
import { runForResult } from '../models/run'
import { addDraft, recordRefused } from '../queue/store'
import { STORY_FIELD, storyMethod } from '../story/method'
import { storyReviewer, writeReviewed, type ReviewStory } from '../story/review'
import { X_WRITING_RULES, type ReleaseInput } from '../social/drafts'
import { languageName } from '../team/language'
import { withTeamRules } from '../team/rules'
import type { ProjectLanguage } from '../team/store'

/** The most posts one release gets: its one or two changes a user feels, not its changelog. */
export const CHANGES_PER_RELEASE = 2

/** Release notes past this length are cut: the bot needs what changed, not the whole changelog. */
const NOTES_CHARS = 4000

export type ReleaseChange = { post: string; story: Story; rationale: string }

/** Why this post cannot go out as one change of a release; empty when it can. */
export function changeIssues(post: string): string[] {
  return [
    ...postIssues('x', post).map((issue) => issue.replace(/^Post 1 of the X thread/, 'The post')),
    ...(twitter.extractUrls(post).length || /https?:\/\//i.test(post)
      ? ['The post carries no link: the release address goes as the first reply']
      : []),
    ...(twitter.extractHashtags(post).length ? ['The post carries no hashtag'] : []),
  ]
}

const answerSchema = z
  .object({
    changes: z
      .array(
        z.object({
          post: z.string().trim().min(1),
          story: storySchema,
          rationale: z.string().min(1).max(400),
        }),
      )
      .max(CHANGES_PER_RELEASE),
  })
  .superRefine((value, ctx) => {
    for (const [i, change] of value.changes.entries()) {
      for (const issue of changeIssues(change.post)) {
        ctx.addIssue({ code: 'custom', path: ['changes', i, 'post'], message: issue })
      }
    }
  })

export function releaseChangesPrompt(input: {
  release: ReleaseInput
  voice: string | null
  language: ProjectLanguage
  /** The bot's latest posts, so a change already announced is not announced again. */
  recent: string[]
}) {
  const system = [
    `You write the posts of an official updates account for developers on X, in ${languageName(input.language)}.`,
    `Read the release notes under "## The release" and pick the changes a user of the product can see or use: a new capability, a new option, a changed default, a fix of something users hit. Write one post per change, at most ${CHANGES_PER_RELEASE}, the most useful first.`,
    'Each post:',
    '- Opens with what changed, in one plain sentence, in the present tense ("X now does Y").',
    '- Then who gets it (which product, plan or setup) and how to use it or turn it off, when the notes say so.',
    '- Names the product by its own name. In a monorepo the version tag starts with the package (`loopclaw@0.3.0` is a LoopClaw release); when the brand voice gives a product a name other than its repository or package, use that name.',
    '- States only what the notes say. Never invent a number, a date, a flag or a benefit.',
    '- Carries no link and no hashtag: the release address goes as the first reply on its own.',
    '- No version number at the start, no "Introducing", no hype words, no exclamation marks, no emoji, no em dashes.',
    X_WRITING_RULES,
    '- Skip what only maintainers notice: tests, CI, refactors, dependency bumps, documentation, internal tooling. When the release holds nothing a user notices, answer with no changes.',
    '- Do not announce a change one of "Your recent posts" already announced.',
    '- "rationale" quotes the line of the notes the post comes from.',
    'Finish by calling submit_result with "changes": each has "post", "story" and "rationale"; an empty list when nothing is for users.',
    `- ${STORY_FIELD}`,
    '',
    storyMethod('change'),
  ].join('\n')
  const message = [
    '## The release',
    `Repository: ${input.release.repo}${input.release.description ? ` (${input.release.description})` : ''}`,
    `Version: ${input.release.tag}${input.release.name && input.release.name !== input.release.tag ? `, "${input.release.name}"` : ''}`,
    'Notes:',
    input.release.notes.trim() ? input.release.notes.slice(0, NOTES_CHARS) : 'No notes.',
    '',
    '## Brand voice',
    input.voice ?? 'Not written yet: use plain, direct words.',
    '',
    '## Your recent posts',
    input.recent.length ? input.recent.map((p) => `- ${p}`).join('\n') : 'None yet.',
  ].join('\n')
  return { system, message }
}

export type GenerateChanges = (prompt: {
  system: string
  message: string
}) => Promise<ReleaseChange[]>

/**
 * Queues the posts about one release under `agent`, one X card per change a user notices, each a
 * thread of the post and the release address as its first reply. Returns how many were queued:
 * zero when the release changed nothing a user notices. Nothing is published here.
 */
export async function queueReleaseChanges(
  db: Database,
  projectId: string,
  deps: {
    release: ReleaseInput
    agent: string
    signal: AbortSignal
    generate?: GenerateChanges
    review?: ReviewStory
  },
): Promise<number> {
  const [project] = await db
    .select({ language: projects.language })
    .from(projects)
    .where(eq(projects.id, projectId))
  if (!project) throw new Error(`Project ${projectId} does not exist`)
  const [voice] = await db
    .select({ content: documents.content, state: documents.state })
    .from(documents)
    .where(and(eq(documents.projectId, projectId), eq(documents.kind, 'brand-voice')))
  const recent = await db
    .select({ body: drafts.body })
    .from(drafts)
    .where(
      and(eq(drafts.projectId, projectId), eq(drafts.agent, deps.agent), eq(drafts.channel, 'x')),
    )
    .orderBy(desc(drafts.createdAt))
    .limit(10)
  const prompt = releaseChangesPrompt({
    release: deps.release,
    voice: voice?.state === 'ready' ? voice.content : null,
    language: project.language === 'pt-BR' ? 'pt-BR' : 'en',
    recent: recent.map((r) => r.body.split('\n')[0]!.slice(0, 200)),
  })
  const generate: GenerateChanges =
    deps.generate ??
    (async ({ system, message }) => {
      const run = await runForResult({
        name: `${deps.agent}-release-changes`,
        ledger: { agent: deps.agent, projectId },
        system,
        message,
        schema: answerSchema,
        signal: deps.signal,
        maxIterations: 8,
      })
      return run.result.changes
    })
  const system = await withTeamRules(db, projectId, prompt.system)
  const first = await generate({ system, message: prompt.message })
  if (first.length > CHANGES_PER_RELEASE) {
    throw new Error(
      `The posts about ${deps.release.tag} cannot go out: ${first.length} changes; a release gets at most ${CHANGES_PER_RELEASE}`,
    )
  }
  const review = deps.review ?? storyReviewer({ projectId, signal: deps.signal })
  const changes: ReleaseChange[] = []
  for (const change of first) {
    const { written, problems } = await writeReviewed<ReleaseChange>({
      write: async (feedback) => {
        if (!feedback) return change
        const [again] = await generate({
          system,
          message: `${prompt.message}\n${feedback}\nSubmit exactly 1 change: this post, rewritten.`,
        })
        return again ?? change
      },
      piece: (c) => ({
        format: 'change',
        text: c.post,
        story: c.story,
        sources: prompt.message,
      }),
      review,
    })
    if (problems.length === 0) changes.push(written)
    else {
      await recordRefused(db, {
        projectId,
        agent: deps.agent,
        channel: 'x',
        body: written.post,
        rationale: written.rationale,
        payload: { story: written.story, release: deps.release.url },
        problems,
      })
    }
  }
  const issues = changes.flatMap((c, i) => changeIssues(c.post).map((m) => `Change ${i + 1}: ${m}`))
  if (issues.length) {
    throw new Error(`The posts about ${deps.release.tag} cannot go out: ${issues.join('; ')}`)
  }
  for (const change of changes) {
    const thread = [change.post.trim(), deps.release.url]
    await addDraft(db, {
      projectId,
      agent: deps.agent,
      channel: 'x',
      body: joinThread(thread),
      payload: { thread, story: change.story, release: deps.release.url },
      rationale: change.rationale,
    })
  }
  return changes.length
}
