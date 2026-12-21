/**
 * The X and LinkedIn agents (modules 14 and 15): each run reads the project's content
 * strategy and brand voice and puts new posts in the approval queue. Nothing here publishes; a card
 * goes out only after the owner approves it or an automation covers it (module 13).
 */
import { and, desc, eq, gte } from 'drizzle-orm'
import twitter from 'twitter-text'
import { z } from 'zod'

import type { TaskContext } from '../automations/tasks'
import { brandStyle } from '../brand/style'
import type { Database } from '../db'
import { documents, drafts, projects, videos } from '../db/schema'
import { saveImage, storageDir } from '../images/library'
import { renderSlide, slideIssues, type Slide } from '../images/slide'
import { runForResult } from '../models/run'
import { topNews } from '../news/store'
import { addDraft, recordRefused } from '../queue/store'
import { followedCard } from './x-follow'
import { STORY_FIELD, storyMethod } from '../story/method'
import { StoryRefusedError, storyReviewer, writeReviewed, type ReviewStory } from '../story/review'
import { storySources } from '../story/sources'
import { languageName } from '../team/language'
import { withTeamRules } from '../team/rules'
import type { ProjectLanguage } from '../team/store'

import { videoMediaUrl, type VideoRatio } from '../../shared/card-media'
import { joinThread, postIssues } from '../../shared/limits'
import { storySchema, type Story } from '../../shared/story'
import { xStatus } from '../../shared/x-status'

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
  x: 'X: each item is a single post or a thread of up to 5 posts, each post at most 280 characters, written for an American audience.',
  linkedin:
    "LinkedIn: each item is one post of at most 3000 characters, in the founder's first person, opening with a line that makes the reader stop. Short paragraphs. 2 or 3 hashtags at the end.",
}

/**
 * How a post wins on X, from the study of 124 videos of an X growth creator (research kept out of
 * the repository): the first line decides the read, generic text that anyone could post is ignored,
 * links in the first post lose reach, and more than one hashtag reads as spam.
 */
export const X_WRITING_RULES = [
  '- Open with a hook of fewer than 10 words that says what the post gives the reader, and pay it off in the body.',
  '- One idea per post. One sentence or list item per line, a blank line between blocks; never a wall of text, never a line broken in the middle of a sentence.',
  '- Write from what the company did, learned or measured, as the documents tell it. If any company could have posted the same text, rewrite it.',
  '- No hashtag, or one for a live event. Tag at most one account. Few emoji or none.',
  '- Never put a link in the first post: make the item a thread and put the link alone in its last post, which goes out as a reply.',
  '- No hype and no rage bait. A contrarian take only when the documents hold that view.',
].join('\n')

/** Hashtags one X post may carry: none, or one for a live event. */
const X_MAX_HASHTAGS = 1

/** Why an X item breaks the writing rules that code can check; empty when it keeps them. */
export function xRuleIssues(posts: string[]): string[] {
  const issues = posts.flatMap((post, i) => {
    const count = twitter.extractHashtags(post).length
    return count > X_MAX_HASHTAGS
      ? [`Post ${i + 1} has ${count} hashtags; X posts carry at most ${X_MAX_HASHTAGS}`]
      : []
  })
  if (posts[0] && twitter.extractUrls(posts[0]).length > 0) {
    issues.push('The first post has a link; put it alone in the last post of a thread instead')
  }
  return issues
}

/**
 * How a post wins on LinkedIn, from a study of videos from LinkedIn creators (research kept out of
 * the repository) and the owner's own rules, which win where they differ: the first two lines
 * decide the read, proof beats advice, the post asks the reader something, a link in the body loses
 * reach so it goes in the first comment, and 2 or 3 hashtags close it.
 */
export const LINKEDIN_WRITING_RULES = [
  '- Open with two lines that say the subject, who it is for and the proof (a number, a date, something that happened), specific to this company. Prefer "How I" or "How we" to "How to".',
  '- About 150 to 200 words. Short sentences of about 8 words, one sentence per line, paragraphs of 1 to 3 lines with a blank line between them.',
  '- Write from what the founder did, saw or measured, as the documents tell it. If any company could have posted the same text, rewrite it.',
  '- Close with one question to the reader, then 2 or 3 hashtags on the last line.',
  '- No link in the body: LoopGTM posts the link as the first comment.',
  '- Cut every mark of generated text: em dashes, "game changer", "let that sink in", "I\'m humbled", "in today\'s fast-paced world", rocket and fire emoji, and any sentence that sounds impressive but says nothing. If a line is not something the founder would say out loud to a friend, rewrite it.',
].join('\n')

/** Hashtags a LinkedIn post closes with (owner decision, 2026-12-10). */
const LINKEDIN_HASHTAGS = { min: 2, max: 3 }

/** Marks of generated text the brutal editor of the study cuts, as code can find them. */
const LINKEDIN_BANNED = [
  '\u2014',
  '\u2013',
  'game changer',
  'game-changer',
  'let that sink in',
  "i'm humbled",
  "in today's fast-paced world",
  '\u{1F680}',
  '\u{1F525}',
]

/** Why a LinkedIn post breaks the writing rules that code can check; empty when it keeps them. */
export function linkedinRuleIssues(post: string): string[] {
  const issues: string[] = []
  // twitter-text knows only the TLDs on its list; an address with a scheme is a link either way.
  if (/https?:\/\/\S/i.test(post) || twitter.extractUrls(post).length > 0) {
    issues.push(
      'The post has a link; LoopGTM puts the link in the first comment, so leave it out of the body',
    )
  }
  const count = twitter.extractHashtags(post).length
  if (count < LINKEDIN_HASHTAGS.min || count > LINKEDIN_HASHTAGS.max) {
    issues.push(
      `The post has ${count} ${count === 1 ? 'hashtag' : 'hashtags'}; a LinkedIn post ends with ${LINKEDIN_HASHTAGS.min} or ${LINKEDIN_HASHTAGS.max}`,
    )
  }
  const lower = post.toLowerCase().replace(/\u2019/g, "'")
  for (const mark of LINKEDIN_BANNED) {
    if (lower.includes(mark)) issues.push(`The post uses "${mark}"; rewrite it without it`)
  }
  return issues
}

/** A release as the X and LinkedIn agents see it. */
export type ReleaseInput = {
  repo: string
  tag: string
  name: string | null
  url: string
  notes: string
  description: string | null
}

/** A blog article of the project's site, published, as the X agent sums it up. */
export type ArticleInput = { title: string; url: string; description: string; body: string }

/** Article text past this length is cut: the summary needs the argument, not every paragraph. */
const ARTICLE_CHARS = 6000

/** Release notes past this length are cut: the agent needs what changed, not the whole changelog. */
const RELEASE_NOTES_CHARS = 4000

export type SocialPost = { posts: string[]; slides?: Slide[]; story: Story; rationale: string }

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
  /** A release of a followed repository: the run writes one post about it and nothing else. */
  release?: ReleaseInput
  /** A blog article just published: the run writes one X thread or LinkedIn post that sums it up. */
  article?: ArticleInput
}) {
  const count = input.release || input.article ? 1 : POSTS_PER_RUN[input.channel]
  const system = [
    `You are the ${input.channel === 'x' ? 'X' : 'LinkedIn'} agent of LoopGTM, an AI marketing team for one company.`,
    input.release
      ? `Write 1 new post in ${languageName(input.language)} about the release under "## The release", and only about it, in the brand voice and serving the content strategy.`
      : input.article
        ? input.channel === 'x'
          ? `Write 1 new X thread in ${languageName(input.language)} that sums up the blog article under "## The article", and only it, in the brand voice, so a reader who stops at the first post still learns its main point.`
          : `Write 1 new LinkedIn post in ${languageName(input.language)} that sums up the blog article under "## The article", and only it, in the brand voice, so a reader who stops at the first lines still learns its main point.`
        : `Write ${count} new ${count === 1 ? 'post' : 'posts'} in ${languageName(input.language)}, taken from the content strategy and in the brand voice.`,
    CHANNEL_RULES[input.channel],
    'Rules:',
    input.channel === 'x' ? X_WRITING_RULES : LINKEDIN_WRITING_RULES,
    '- State only what the strategy or the voice documents say about the product. Never invent a number, a customer, a testimonial or a result.',
    ...(input.release
      ? [
          input.channel === 'x'
            ? '- About the release, state only what its notes say. Lead with what a user can now do, not with the version number. Put the release address alone in the last post of the thread, once.'
            : '- About the release, state only what its notes say. Lead with what a user can now do, not with the version number. Leave the release address out of the post: LoopGTM posts it as the first comment.',
          // Owner decision 2026-12-10: launches read like Anthropic's own product announcements.
          '- Write it in the announcement register of a product launch: open with "Introducing <name>" or "<name> is available now", say in one plain sentence what it is, then the concrete capabilities in calm, declarative sentences, and close with where to get it and the address. No hype words, no exclamation marks, no rhetorical hook, no emoji. Say "today" only when the notes say it ships today.',
        ]
      : []),
    ...(input.article
      ? [
          input.channel === 'x'
            ? '- State only what the article says; take its strongest point or number for the first post, then 1 to 3 posts with its key points. Put the article address alone in the last post of the thread, once, so it goes out as a reply.'
            : '- State only what the article says; open with its strongest point or number, then its key points in short paragraphs. Leave the address out of the post: LoopGTM posts the article address as the first comment.',
        ]
      : []),
    '- Do not repeat a topic or an opening of the recent posts.',
    '- No em dashes. Plain words; no hype the documents do not use.',
    '- Never write for Hacker News.',
    '- Lean toward the subjects and forms of the posts that did best in "How your recent posts did", without copying them.',
    '- A post may react to an item of "News on your topics": link it and state no more about it than its title says; a single source item is reported, not confirmed, so say so.',
    '- "rationale" names the item of the strategy each post comes from.',
    `- ${STORY_FIELD}`,
    ...(input.channel === 'linkedin'
      ? [
          '- When a post walks through steps, a list or a comparison, add "slides": 3 to 8 slides of a carousel, each a "heading" and a short "body". The slide text is drawn exactly as you write it, so each slide must read on its own and must not copy the post word for word. Leave "slides" out otherwise.',
        ]
      : []),
    input.channel === 'x'
      ? 'Finish by calling submit_result with "items": each item has "posts" (the text of a single post, or of each post of a thread), "story" and "rationale".'
      : 'Finish by calling submit_result with "items": each item has "post" (the whole text of the post, paragraphs separated by blank lines), "slides" when it has a carousel, "story" and "rationale".',
    '',
    storyMethod('post'),
  ].join('\n')
  const message = [
    ...(input.release
      ? [
          '## The release',
          `Repository: ${input.release.repo}${input.release.description ? ` (${input.release.description})` : ''}`,
          `Version: ${input.release.tag}${input.release.name && input.release.name !== input.release.tag ? `, "${input.release.name}"` : ''}`,
          `Address: ${input.release.url}`,
          'Notes:',
          input.release.notes.trim()
            ? input.release.notes.slice(0, RELEASE_NOTES_CHARS)
            : 'No notes.',
          '',
        ]
      : []),
    ...(input.article
      ? [
          '## The article',
          `Title: ${input.article.title}`,
          `Address: ${input.article.url}`,
          `Description: ${input.article.description}`,
          'Text:',
          input.article.body.slice(0, ARTICLE_CHARS),
          '',
        ]
      : []),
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
  payload: { thread: string[]; story: Story }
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
      ...(channel === 'x' ? xRuleIssues(item.posts) : linkedinRuleIssues(body)),
      ...(item.slides ?? []).flatMap((slide, i) =>
        slideIssues(slide).map((issue) => `Slide ${i + 1}: ${issue}`),
      ),
    ]
    if (issues.length) throw new Error(issues.join('; '))
    return {
      channel,
      body,
      payload: { thread: item.posts, story: item.story },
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
      ? z.object({
          posts: z.array(z.string().min(1)).min(1).max(5),
          story: storySchema,
          rationale: RATIONALE,
        })
      : z.object({
          post: z.string().min(1),
          slides: z
            .array(z.object({ heading: z.string().trim().min(1), body: z.string().trim().min(1) }))
            .min(3)
            .max(8)
            .optional(),
          story: storySchema,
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
  items: (({ posts: string[] } | { post: string; slides?: Slide[] }) & {
    story: Story
    rationale: string
  })[]
}

/** The model's answer as posts, whatever its channel's shape. */
export function toItems(_channel: SocialChannel, answer: { items: unknown[] }): SocialPost[] {
  return (answer as Answer).items.map((item) => ({
    posts: 'posts' in item ? item.posts : [item.post],
    ...('slides' in item && item.slides ? { slides: item.slides } : {}),
    story: item.story,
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
  deps: { generate?: Generate; review?: ReviewStory; now?: Date; storage?: string } = {},
): Promise<string> {
  const count = await queueSocialPosts(db, projectId, channel, { signal, ...deps })
  return `Queued ${count} ${channel === 'x' ? 'X' : 'LinkedIn'} ${count === 1 ? 'post' : 'posts'} for approval.`
}

/**
 * Writes posts for one channel from the strategy and the voice, or about one release, and puts them
 * in the approval queue. Each post's story is reviewed; one sent back is written once more, and one
 * refused twice is kept as a skipped card instead of reaching the owner. Returns how many cards were
 * queued.
 */
export async function queueSocialPosts(
  db: Database,
  projectId: string,
  channel: SocialChannel,
  deps: {
    signal: AbortSignal
    generate?: Generate
    /** Who reads each story; the instance's model by default. */
    review?: ReviewStory
    now?: Date
    storage?: string
    release?: ReleaseInput
    /** A published blog article to sum up. */
    article?: ArticleInput
    /** The agent the cards and the model calls are counted under; the channel by default. */
    agent?: string
  },
): Promise<number> {
  const now = deps.now ?? new Date()
  const agent = deps.agent ?? channel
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
    language: postLanguage(channel, project),
    news: deps.release || deps.article ? [] : await topNews(db, projectId, now, NEWS_IN_PROMPT),
    performance: (await postsWithMetrics(db, projectId, now))
      .filter((p) => p.channel === channel)
      .slice(0, PERFORMANCE_IN_PROMPT),
    release: deps.release,
    article: deps.article,
  })
  const generate: Generate =
    deps.generate ??
    (async ({ system, message }) => {
      const run = await runForResult({
        name: `${agent}-posts`,
        ledger: { agent, projectId },
        system,
        message,
        schema: answerSchema(channel),
        signal: deps.signal,
        maxIterations: 8,
      })
      return toItems(channel, run.result)
    })
  const system = await withTeamRules(db, projectId, prompt.system)
  const review = deps.review ?? storyReviewer({ projectId, signal: deps.signal })
  const items: SocialPost[] = []
  let refused = 0
  for (const item of await generate({ system, message: prompt.message })) {
    const { written, problems } = await writeReviewed<SocialPost>({
      write: async (feedback) => {
        if (!feedback) return item
        const again = await generate({
          system,
          message: `${prompt.message}\n${feedback}\nSubmit exactly 1 item: this post, rewritten.`,
        })
        if (!again[0]) throw new Error('The rewrite of a post came back empty')
        return again[0]
      },
      piece: (post) => ({
        format: 'post',
        text: joinThread(post.posts),
        story: post.story,
        sources: prompt.message,
      }),
      review,
    })
    if (problems.length === 0) {
      items.push(written)
      continue
    }
    refused++
    await recordRefused(
      db,
      {
        projectId,
        agent,
        channel,
        body: joinThread(written.posts),
        rationale: written.rationale,
        payload: {
          thread: written.posts,
          story: written.story,
          ...(deps.release ? { release: deps.release.url } : {}),
          ...(deps.article ? { article: deps.article.url } : {}),
        },
        problems,
      },
      now,
    )
  }
  if (refused > 0) {
    console.warn(JSON.stringify({ event: 'story_refused', projectId, agent, channel, refused }))
  }
  // A post about a release or an article always carries its address: on X in the thread, on
  // LinkedIn as the first comment, which the bot posts once the card is published.
  const address = deps.release?.url ?? deps.article?.url
  const cards = toDrafts(
    channel,
    address && channel === 'x' ? items.map((item) => withAddress(item, address)) : items,
  )
  // Read once, and only when there are slides: every slide is drawn in the project's style.
  const style = cards.some((c) => c.slides?.length) ? await brandStyle(db, projectId) : null
  for (const card of cards) {
    const media = []
    for (const [i, slide] of (card.slides ?? []).entries()) {
      const alt = `${slide.heading}. ${slide.body}`
      const image = await saveImage(
        db,
        {
          projectId,
          origin: 'generated',
          bytes: await renderSlide(slide, i + 1, card.slides!.length, style!),
          alt,
        },
        deps.storage ?? storageDir(),
      )
      media.push({ url: `/api/images/${image.id}`, alt })
    }
    await addDraft(db, {
      projectId,
      agent,
      channel,
      body: card.body,
      media,
      payload: {
        ...card.payload,
        ...(deps.release ? { release: deps.release.url } : {}),
        ...(deps.article ? { article: deps.article.url } : {}),
        ...(address && channel === 'linkedin' ? { comment: address } : {}),
      },
      rationale: card.rationale,
    })
  }
  return cards.length
}

/**
 * An X post about a release or an article carries its address. When the model left it out, it goes
 * as its own last post, a reply under the announcement, so the reader can always reach it. LinkedIn
 * keeps the address out of the post and in the card's first comment instead.
 */
export function withAddress(item: SocialPost, url: string): SocialPost {
  if (item.posts.some((post) => post.includes(url))) return item
  return { ...item, posts: [...item.posts, url] }
}

/**
 * The language a channel's posts are written in: the project's, except on LinkedIn when the owner
 * set another one for it.
 */
export function postLanguage(
  channel: SocialChannel,
  project: { language: string; linkedinLanguage: string | null },
): ProjectLanguage {
  const language =
    channel === 'linkedin' ? (project.linkedinLanguage ?? project.language) : project.language
  return language === 'pt-BR' ? 'pt-BR' : 'en'
}

export type BotPostDeps = {
  review?: ReviewStory
  /** The bot already rewrote this post once: a refusal now is kept on record as a skipped card. */
  lastTry?: boolean
}

/** Throws StoryRefusedError when the reviewer sends back a post a bot wrote on its own. */
async function checkBotStory(
  db: Database,
  input: { projectId: string; agent: string; story: Story },
  card: SocialDraft,
  links: string[],
  deps: BotPostDeps,
) {
  const review = deps.review ?? storyReviewer({ projectId: input.projectId })
  const problems = await review({
    format: 'post',
    text: card.body,
    story: input.story,
    sources: await storySources(db, input.projectId, [input.story.source, card.body, ...links]),
  })
  if (problems.length === 0) return
  if (deps.lastTry) {
    await recordRefused(db, {
      projectId: input.projectId,
      agent: input.agent,
      channel: card.channel,
      body: card.body,
      rationale: card.rationale,
      payload: card.payload,
      problems,
    })
  }
  throw new StoryRefusedError(problems)
}

/** An X post a bot wrote that cannot go to the queue as it is; the message says what to fix. */
export class XPostError extends Error {
  override readonly name = 'XPostError'
}

/**
 * Puts an X post or thread a bot wrote itself in the approval queue, under the bot, after the same
 * checks the X agent's posts pass. Nothing is published: the owner approves, edits or skips it.
 */
export async function queueXPost(
  db: Database,
  input: { projectId: string; agent: string; posts: string[]; story: Story; rationale: string },
  deps: BotPostDeps = {},
) {
  let cards: SocialDraft[]
  try {
    cards = toDrafts('x', [{ posts: input.posts, story: input.story, rationale: input.rationale }])
  } catch (error) {
    throw new XPostError(error instanceof Error ? error.message : String(error))
  }
  const card = cards[0]
  if (!card) throw new XPostError('An X post needs at least one post')
  await checkBotStory(db, input, card, [], deps)
  return addDraft(db, {
    projectId: input.projectId,
    agent: input.agent,
    channel: 'x',
    body: card.body,
    payload: card.payload,
    rationale: card.rationale,
  })
}

/** An X reply a bot wrote that cannot go to the queue; the message says what to fix. */
export class XReplyError extends Error {
  override readonly name = 'XReplyError'
}

/**
 * Replies a project's bots may queue in a day, and publish (`social/x-reply.ts`): the owner accepted
 * the risk of replying from the browser with this cap (decided 2026-12-11).
 */
export const X_REPLIES_PER_DAY = 4

/**
 * Puts a reply a bot wrote to someone's post on X in the approval queue, under the bot. A reply is
 * one post with no link and no hashtag, one per post, and at most four a day. Nothing is sent here;
 * the bot's browser posts it once the owner approves (`social/x-reply.ts`).
 */
export async function queueXReply(
  db: Database,
  input: {
    projectId: string
    agent: string
    /** The post answered; or `afterCard`, an X post card of the project that is not out yet. */
    postUrl?: string
    afterCard?: string
    reply: string
    rationale: string
  },
  now = new Date(),
) {
  const target = await replyTarget(db, input)
  const text = input.reply.trim()
  const issues = [
    ...postIssues('x-reply', text),
    ...(twitter.extractUrls(text).length || /https?:\/\//i.test(text)
      ? ['A reply carries no link']
      : []),
    ...(twitter.extractHashtags(text).length ? ['A reply carries no hashtag'] : []),
  ]
  if (issues.length) throw new XReplyError(issues.join('; '))
  const recent = await db
    .select({ payload: drafts.payload, status: drafts.status })
    .from(drafts)
    .where(
      and(
        eq(drafts.projectId, input.projectId),
        eq(drafts.channel, 'x-reply'),
        gte(drafts.createdAt, new Date(now.getTime() - 86_400_000)),
      ),
    )
  const live = recent.filter((r) => r.status !== 'skipped')
  if (live.some((r) => r.payload[target.field] === target.value)) {
    throw new XReplyError(`There is already a reply to ${target.label} in the queue`)
  }
  if (live.length >= X_REPLIES_PER_DAY) {
    throw new XReplyError(
      `${X_REPLIES_PER_DAY} replies were queued in the last 24 hours, the most a day allows; pick the best ones and try tomorrow`,
    )
  }
  return addDraft(db, {
    projectId: input.projectId,
    agent: input.agent,
    channel: 'x-reply',
    title: target.title,
    body: text,
    payload: { [target.field]: target.value },
    rationale: input.rationale,
  })
}

async function replyTarget(
  db: Database,
  input: { projectId: string; postUrl?: string; afterCard?: string },
): Promise<{ field: 'replyTo' | 'afterCard'; value: string; label: string; title: string }> {
  if (input.postUrl && input.afterCard) {
    throw new XReplyError('Give the post address or the card it follows, not both')
  }
  if (input.afterCard) {
    const card = await followedCard(db, input.projectId, input.afterCard, XReplyError)
    return { ...card, title: `Reply to ${card.label}` }
  }
  const target = xStatus(input.postUrl ?? '')
  if (!target) {
    throw new XReplyError(
      `${input.postUrl ?? 'Nothing'} is not one post on X; give its address, as https://x.com/<account>/status/<id>`,
    )
  }
  return {
    field: 'replyTo',
    value: target.url,
    label: target.url,
    title: `Reply to @${target.user}`,
  }
}

/** A LinkedIn post a bot wrote that cannot go to the queue as it is; the message says what to fix. */
export class LinkedinPostError extends Error {
  override readonly name = 'LinkedinPostError'
}

/**
 * Puts a LinkedIn post a bot wrote itself in the approval queue, under the bot, after the same
 * checks the LinkedIn agent's posts pass. The link it points to, if any, is kept for the first
 * comment the bot posts once the card is published. Nothing is published here.
 */
export async function queueLinkedinPost(
  db: Database,
  input: {
    projectId: string
    agent: string
    post: string
    link?: string
    /** A ready video of the project, posted with the text; the square file unless `ratio` says. */
    video?: { id: string; ratio?: VideoRatio }
    story: Story
    rationale: string
  },
  deps: BotPostDeps = {},
) {
  const media = input.video ? [await videoMedia(db, input.projectId, input.video)] : []
  let cards: SocialDraft[]
  try {
    cards = toDrafts('linkedin', [
      { posts: [input.post], story: input.story, rationale: input.rationale },
    ])
  } catch (error) {
    throw new LinkedinPostError(error instanceof Error ? error.message : String(error))
  }
  const card = cards[0]!
  await checkBotStory(db, input, card, input.link ? [input.link] : [], deps)
  return addDraft(db, {
    projectId: input.projectId,
    agent: input.agent,
    channel: 'linkedin',
    body: card.body,
    media,
    payload: { ...card.payload, ...(input.link ? { comment: input.link } : {}) },
    rationale: card.rationale,
  })
}

/** The square file plays best in the LinkedIn feed; the others follow when a video lacks it. */
const VIDEO_PREFERENCE: VideoRatio[] = ['1:1', '16:9', '9:16']

async function videoMedia(
  db: Database,
  projectId: string,
  wanted: { id: string; ratio?: VideoRatio },
): Promise<{ url: string; alt: string }> {
  const [video] = await db
    .select()
    .from(videos)
    .where(and(eq(videos.id, wanted.id), eq(videos.projectId, projectId)))
  if (!video || video.state !== 'ready') {
    throw new LinkedinPostError(`The video ${wanted.id} is not a ready video of this project`)
  }
  const ratios = video.variants.map((v) => v.ratio)
  const ratio = wanted.ratio ?? VIDEO_PREFERENCE.find((r) => ratios.includes(r))
  if (!ratio || !ratios.includes(ratio)) {
    throw new LinkedinPostError(
      `The video ${wanted.id} has no ${wanted.ratio ?? ''} file; it has ${ratios.join(', ') || 'none'}`,
    )
  }
  return {
    url: videoMediaUrl(projectId, video.id, ratio),
    alt: video.title ?? video.topic ?? 'Video',
  }
}
