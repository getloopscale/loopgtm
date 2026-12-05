/**
 * The X and LinkedIn agents (modules 14 and 15 of docs/SPEC.md): each run reads the project's content
 * strategy and brand voice and puts new posts in the approval queue. Nothing here publishes; a card
 * goes out only after the owner approves it or an automation covers it (module 13).
 */
import { and, desc, eq, gte } from 'drizzle-orm'
import { z } from 'zod'

import type { TaskContext } from '../automations/tasks'
import type { Database } from '../db'
import { documents, drafts, projects } from '../db/schema'
import { saveImage, storageDir } from '../images/library'
import { renderSlide, slideIssues, type Slide } from '../images/slide'
import { runForResult } from '../models/run'
import { topNews } from '../news/store'
import { backendEnqueuePublish } from '../queue/enqueue'
import { addDraft, type EnqueuePublish } from '../queue/store'
import { languageName } from '../team/language'
import type { ProjectLanguage } from '../team/store'

import { joinThread, postIssues } from '../../shared/limits'

import { postsWithMetrics } from './metrics'

export type SocialChannel = 'x' | 'linkedin'

/** How many posts one daily run proposes. */
const POSTS_PER_RUN: Record<SocialChannel, number> = { x: 2, linkedin: 1 }
/** The measured posts the agent sees, most engaging first. */
const PERFORMANCE_IN_PROMPT = 5
/** The stories of the week the agent sees, most relevant first. */
const NEWS_IN_PROMPT = 5
/** The recent cards shown to the agent so it does not repeat itself. */
const RECENT_DAYS = 21

export const CHANNEL_RULES: Record<SocialChannel, string> = {
  x: 'X: each item is a single post or a thread of up to 5 posts, each post at most 280 characters, written for an American audience. No hashtags unless the strategy asks for them.',
  linkedin:
    "LinkedIn: each item is one post of at most 3000 characters, in the founder's first person, opening with a line that makes the reader stop. Short paragraphs. At most 3 hashtags at the end.",
}

export type SocialPost = { posts: string[]; slides?: Slide[]; rationale: string }

export function socialPrompt(input: {
  channel: SocialChannel
  strategy: string
  voice: string | null
  recent: string[]
  language: ProjectLanguage
  /** The week's stories on the project's topics, from the news agent. */
  news?: { title: string; url: string; sourceCount: number; confidence: string }[]
  /** The channel's posts of the last 30 days with their latest metrics, most engaging first. */
  performance?: { body: string; impressions: number | null; engagements: number | null }[]
}) {
  const count = POSTS_PER_RUN[input.channel]
  const system = [
    `You are the ${input.channel === 'x' ? 'X' : 'LinkedIn'} agent of LoopGTM, an AI marketing team for one company.`,
    `Write ${count} new ${count === 1 ? 'post' : 'posts'} in ${languageName(input.language)}, taken from the content strategy and in the brand voice.`,
    CHANNEL_RULES[input.channel],
    'Rules:',
    '- State only what the strategy or the voice documents say about the product. Never invent a number, a customer, a testimonial or a result.',
    '- Do not repeat a topic or an opening of the recent posts.',
    '- No em dashes. Plain words; no hype the documents do not use.',
    '- Never write for Hacker News.',
    '- Lean toward the subjects and forms of the posts that did best in "How your recent posts did", without copying them.',
    '- A post may react to an item of "News on your topics": link it and state no more about it than its title says; a single source item is reported, not confirmed, so say so.',
    '- "rationale" names the item of the strategy each post comes from.',
    ...(input.channel === 'linkedin'
      ? [
          '- When a post walks through steps, a list or a comparison, add "slides": 3 to 8 slides of a carousel, each a "heading" and a short "body". The slide text is drawn exactly as you write it, so each slide must read on its own and must not copy the post word for word. Leave "slides" out otherwise.',
        ]
      : []),
    input.channel === 'x'
      ? 'Finish by calling submit_result with "items": each item has "posts" (the text of a single post, or of each post of a thread) and "rationale".'
      : 'Finish by calling submit_result with "items": each item has "post" (the whole text of the post, paragraphs separated by blank lines), "slides" when it has a carousel, and "rationale".',
  ].join('\n')
  const message = [
    '## Content strategy',
    input.strategy,
    '',
    '## Brand voice',
    input.voice ?? 'Not written yet: use plain, direct words.',
    '',
    '## News on your topics this week',
    input.news?.length
      ? input.news
          .map(
            (n) =>
              `- ${n.title}: ${n.url} (${n.confidence === 'confirmed' ? `confirmed by ${n.sourceCount} sources` : 'single source'})`,
          )
          .join('\n')
      : 'None found.',
    '',
    '## How your recent posts did',
    input.performance?.length
      ? input.performance
          .map((p) => {
            const text = p.body.replace(/\s+/g, ' ').slice(0, 200)
            const numbers =
              p.impressions === null && p.engagements === null
                ? 'not measured'
                : `${p.impressions ?? 'unknown'} impressions, ${p.engagements ?? 'unknown'} engagements`
            return `- ${numbers}: ${text}`
          })
          .join('\n')
      : 'No measured post yet.',
    '',
    '## Recent posts on this channel',
    input.recent.length
      ? input.recent.map((r) => `- ${r.replace(/\s+/g, ' ')}`).join('\n')
      : 'None yet.',
  ].join('\n')
  return { system, message }
}

export type SocialDraft = {
  channel: SocialChannel
  body: string
  payload: { thread: string[] }
  /** The carousel of a LinkedIn post, drawn as images when the card is queued. */
  slides?: Slide[]
  rationale: string
}

/** Checks each post against the platform and shapes it as a queue card. */
export function toDrafts(channel: SocialChannel, items: SocialPost[]): SocialDraft[] {
  return items.map((item) => {
    if (channel === 'linkedin' && item.posts.length !== 1) {
      throw new Error('A LinkedIn item is one post, not a thread')
    }
    const body = joinThread(item.posts)
    const issues = [
      ...postIssues(channel, body),
      ...(item.slides ?? []).flatMap((slide, i) =>
        slideIssues(slide).map((issue) => `Slide ${i + 1}: ${issue}`),
      ),
    ]
    if (issues.length) throw new Error(issues.join('; '))
    return {
      channel,
      body,
      payload: { thread: item.posts },
      ...(item.slides ? { slides: item.slides } : {}),
      rationale: item.rationale,
    }
  })
}

const RATIONALE = z.string().min(1).max(400)

/**
 * What the model returns. A LinkedIn item is one `post` string. With an array, the first production
 * run (2026-12-03) ran out of turns without passing the check; splitting the post in paragraphs is
 * the likely cause, not a confirmed one.
 */
export function answerSchema(channel: SocialChannel) {
  const item =
    channel === 'x'
      ? z.object({ posts: z.array(z.string().min(1)).min(1).max(5), rationale: RATIONALE })
      : z.object({
          post: z.string().min(1),
          slides: z
            .array(z.object({ heading: z.string().trim().min(1), body: z.string().trim().min(1) }))
            .min(3)
            .max(8)
            .optional(),
          rationale: RATIONALE,
        })
  return z
    .object({ items: z.array(item).min(1).max(POSTS_PER_RUN[channel]) })
    .superRefine((value, ctx) => {
      try {
        toDrafts(channel, toItems(channel, value))
      } catch (error) {
        ctx.addIssue({ code: 'custom', path: ['items'], message: (error as Error).message })
      }
    })
}

type Answer = {
  items: (({ posts: string[] } | { post: string; slides?: Slide[] }) & { rationale: string })[]
}

/** The model's answer as posts, whatever its channel's shape. */
export function toItems(_channel: SocialChannel, answer: { items: unknown[] }): SocialPost[] {
  return (answer as Answer).items.map((item) => ({
    posts: 'posts' in item ? item.posts : [item.post],
    ...('slides' in item && item.slides ? { slides: item.slides } : {}),
    rationale: item.rationale,
  }))
}

type Generate = (prompt: { system: string; message: string }) => Promise<SocialPost[]>

async function readyDocument(db: Database, projectId: string, kind: string) {
  const [row] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.projectId, projectId), eq(documents.kind, kind)))
  return row?.state === 'ready' ? row.content : null
}

/** One run of the X or LinkedIn agent: new posts in the queue, and a sentence for the run list. */
export async function runSocialDrafts(
  projectId: string,
  channel: SocialChannel,
  { db, signal }: TaskContext,
  deps: { generate?: Generate; enqueue?: EnqueuePublish; now?: Date; storage?: string } = {},
): Promise<string> {
  const now = deps.now ?? new Date()
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId))
  if (!project) throw new Error(`Project ${projectId} does not exist`)
  const strategy = await readyDocument(db, projectId, 'content-strategy')
  if (!strategy) {
    throw new Error('The content strategy is not written yet: run the strategy agent first')
  }
  const voice = await readyDocument(db, projectId, 'brand-voice')
  const recent = await db
    .select({ body: drafts.body })
    .from(drafts)
    .where(
      and(
        eq(drafts.projectId, projectId),
        eq(drafts.channel, channel),
        gte(drafts.createdAt, new Date(now.getTime() - RECENT_DAYS * 86_400_000)),
      ),
    )
    .orderBy(desc(drafts.createdAt))
    .limit(20)
  const prompt = socialPrompt({
    channel,
    strategy,
    voice,
    recent: recent.map((r) => r.body.slice(0, 280)),
    language: project.language === 'pt-BR' ? 'pt-BR' : 'en',
    news: await topNews(db, projectId, now, NEWS_IN_PROMPT),
    performance: (await postsWithMetrics(db, projectId, now))
      .filter((p) => p.channel === channel)
      .slice(0, PERFORMANCE_IN_PROMPT),
  })
  const generate: Generate =
    deps.generate ??
    (async ({ system, message }) => {
      const run = await runForResult({
        name: `${channel}-posts`,
        ledger: { agent: channel, projectId },
        system,
        message,
        schema: answerSchema(channel),
        signal,
        maxIterations: 8,
      })
      return toItems(channel, run.result)
    })
  const cards = toDrafts(channel, await generate(prompt))
  for (const card of cards) {
    const media = []
    for (const [i, slide] of (card.slides ?? []).entries()) {
      const alt = `${slide.heading}. ${slide.body}`
      const image = await saveImage(
        db,
        {
          projectId,
          origin: 'generated',
          bytes: await renderSlide(slide, i + 1, card.slides!.length),
          alt,
        },
        deps.storage ?? storageDir(),
      )
      media.push({ url: `/api/images/${image.id}`, alt })
    }
    await addDraft(db, deps.enqueue ?? backendEnqueuePublish, {
      projectId,
      agent: channel,
      channel,
      body: card.body,
      media,
      payload: card.payload,
      rationale: card.rationale,
    })
  }
  return `Queued ${cards.length} ${channel === 'x' ? 'X' : 'LinkedIn'} ${cards.length === 1 ? 'post' : 'posts'} for approval.`
}
