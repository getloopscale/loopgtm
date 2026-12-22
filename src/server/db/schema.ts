import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  bigint,
  boolean,
  customType,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

import type { ChartSpec } from '../../shared/analysis'
import type { BrandKit, BrandOrigin, BrandVersionState } from '../../shared/brand'
import type { BotLook } from '../../shared/bot-look'
import type { TrendBrief } from '../../shared/trend-brief'
import type { MetricQuery, MetricResult } from '../analysis/catalog'
import type { MetricResult as AnyResult } from '../../shared/analysis'
import type { ToolDecision } from '../bots/runtime-turn'
import type { RoutineDestination } from '../bots/routine-delivery'
import type { MmmResultView } from '../../shared/panel'
import type { WeekStep, WeekSummary } from '../../shared/week'
import type { VideoVoice } from '../../shared/video-voice'
import type { ScreenLanguage } from '../../shared/video-screens'
import type {
  ActionKickoff,
  ActionOutcome,
  ActionState,
  MeetingAgenda,
  MeetingDocument,
  MeetingOrigin,
  MeetingState,
  MeetingTrigger,
  TurnState,
} from '../../shared/meetings'
import type { PackOrigin } from '../meetings/pack/sources'

/** A site LoopGTM works on. A workspace holds several; every other table hangs from one. */
export const projects = pgTable(
  'projects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    /** The site's origin with a trailing slash, for example `https://www.getloopscale.com/`. */
    siteUrl: text('site_url').notNull(),
    /** The language of the interface, the agents' messages and new content: `en` or `pt-BR`. */
    language: text('language').notNull().default('en'),
    /**
     * The language of the project's LinkedIn posts, when it differs from `language`: a founder may
     * post on LinkedIn in their own language while the product speaks English. Null follows
     * `language`.
     */
    linkedinLanguage: text('linkedin_language'),
    /**
     * The LinkedIn company page the bots post on from their browser, by the id or name in its
     * address (`144213261`). Null posts on the profile signed in on the bot's Chrome.
     */
    linkedinPage: text('linkedin_page'),
    /**
     * Whether each published article becomes a LinkedIn post on its own. Off, the LinkedIn
     * specialist picks which articles to post about in its week plan (decided 2026-12-14).
     */
    linkedinArticleSummaries: boolean('linkedin_article_summaries').notNull().default(true),
    /**
     * The signed-in app the video agent films besides the site, and the shared browser profile
     * the owner signed in to it with (ops/browser login mode). Both or neither.
     */
    videoAppUrl: text('video_app_url'),
    videoAppProfile: text('video_app_profile'),
    /**
     * Where a promo video sends people at the end, such as the waitlist; null ends on the site.
     */
    videoCtaUrl: text('video_cta_url'),
    /** The narration of the project's videos (voice, and a score under it); null makes them silent. */
    videoVoice: jsonb('video_voice').$type<NonNullable<VideoVoice>>(),
    /**
     * The Cloudflare D1 database of the site's waiting list, read for sign ups on Analytics. Null
     * when the project has no sign up source connected.
     */
    signupsDatabaseId: text('signups_database_id'),
    /**
     * How the project's bots work, in the owner's words, read by every bot before each turn. Null
     * keeps LoopGTM's default rules; an empty text means no team rules at all.
     */
    teamRules: text('team_rules'),
    /**
     * The team works alone: blog cards publish without approval and their pull request reaches
     * the live site, while every social card goes to the owner in Slack and waits for a tap.
     */
    autopilot: boolean('autopilot').notNull().default(false),
    /**
     * The project's own GitHub repository, where its articles and code fixes go as pull requests.
     * Null until the owner connects one in Setup; LoopGTM reaches it through its GitHub App.
     */
    siteRepoOwner: text('site_repo_owner'),
    siteRepoName: text('site_repo_name'),
    /** The branch those pull requests go into. */
    siteRepoBase: text('site_repo_base').default('workspace'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('projects_site_url_idx').on(t.siteUrl)],
)

/** A GitHub account the owner invited to one project, as a viewer or an editor (module 22). */
export const projectMembers = pgTable(
  'project_members',
  {
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** The GitHub login, lower case. */
    login: text('login').notNull(),
    role: text('role').$type<'viewer' | 'editor'>().notNull(),
    invitedAt: timestamp('invited_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.login] }),
    index('project_members_login_idx').on(t.login),
  ],
)

export type Heading = { level: number; text: string }

/** One page of a project's sitemap, as the last crawl that reached it saw it. */
export const pages = pgTable(
  'pages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    /** The HTTP status of the last fetch, or null when the fetch itself failed. */
    status: integer('status'),
    title: text('title'),
    description: text('description'),
    headings: jsonb('headings')
      .$type<Heading[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    text: text('text').notNull().default(''),
    /** Why the last fetch failed, when it did. */
    error: text('error'),
    /** A hash of status, title, description, headings and text: equal hashes mean nothing changed. */
    contentHash: text('content_hash').notNull(),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
    lastCrawledAt: timestamp('last_crawled_at', { withTimezone: true }).notNull().defaultNow(),
    changedAt: timestamp('changed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('pages_project_url_idx').on(t.projectId, t.url)],
)

/** One crawl of a project, with what it found. */
export const crawlRuns = pgTable(
  'crawl_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    /** `running`, `done` or `failed`. */
    state: text('state').notNull().default('running'),
    error: text('error'),
    pagesFound: integer('pages_found').notNull().default(0),
    pagesNew: integer('pages_new').notNull().default(0),
    pagesChanged: integer('pages_changed').notNull().default(0),
    pagesUnchanged: integer('pages_unchanged').notNull().default(0),
    pagesFailed: integer('pages_failed').notNull().default(0),
  },
  (t) => [index('crawl_runs_project_idx').on(t.projectId, t.startedAt)],
)

/**
 * One strategy document of a project. `content` is Markdown whose citations link the page or search
 * result each claim came from; the owner may edit it. `sourceHashes` holds the content hash of every
 * cited page when the document was written, which is how a later crawl finds it stale.
 */
export const documents = pgTable(
  'documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    /** `writing`, `ready`, `failed` or `blocked` (a source it needs is not configured). */
    state: text('state').notNull().default('writing'),
    content: text('content').notNull().default(''),
    sources: jsonb('sources')
      .$type<{ ref: string; url: string }[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    sourceHashes: jsonb('source_hashes')
      .$type<Record<string, string>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    error: text('error'),
    model: text('model'),
    costUsd: text('cost_usd'),
    generatedAt: timestamp('generated_at', { withTimezone: true }),
    editedAt: timestamp('edited_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('documents_project_kind_idx').on(t.projectId, t.kind)],
)

/**
 * A card in the approval queue: one draft from one agent for one channel. Nothing leaves LoopGTM
 * without a card that was approved or an automation rule that covers it (`queue/rules.ts`).
 */
export const drafts = pgTable(
  'drafts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** The agent that wrote it, for example `x` or `writer`. */
    agent: text('agent').notNull(),
    /** Where it goes: `x`, `linkedin`, `blog`, `reddit`, ... */
    channel: text('channel').notNull(),
    title: text('title'),
    body: text('body').notNull(),
    media: jsonb('media')
      .$type<{ url: string; alt: string }[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** Why the agent wrote it, shown on the card. */
    rationale: text('rationale'),
    /** What the channel's publisher needs besides the text, such as the article a blog card publishes. */
    payload: jsonb('payload')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    status: text('status').notNull().default('draft'),
    version: integer('version').notNull().default(1),
    scheduledFor: timestamp('scheduled_for', { withTimezone: true }),
    approvedBy: text('approved_by'),
    skipReason: text('skip_reason'),
    publishAttempts: integer('publish_attempts').notNull().default(0),
    externalUrl: text('external_url'),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    /** When the card went to the owner's Telegram with its Approve and Skip buttons. */
    telegramSentAt: timestamp('telegram_sent_at', { withTimezone: true }),
    /** When the card went to the owner in Slack with its Publish and Skip buttons. */
    slackSentAt: timestamp('slack_sent_at', { withTimezone: true }),
    /** When the owner was reminded in Slack of the card, which happens once. */
    slackRemindedAt: timestamp('slack_reminded_at', { withTimezone: true }),
    /** The Slack message that shows the card, so it can be updated and the reminder goes under it. */
    slackChannelId: text('slack_channel_id'),
    slackTs: text('slack_ts'),
    /** The `status:version` that message shows; when the card moves on, the message is updated. */
    slackShown: text('slack_shown'),
  },
  (t) => [
    index('drafts_status_idx').on(t.status, t.createdAt),
    index('drafts_project_idx').on(t.projectId),
  ],
)

/** Per agent and channel, when the agent runs by itself. What it writes waits in the approval queue. */
export const automationRules = pgTable(
  'automation_rules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    agent: text('agent').notNull(),
    channel: text('channel').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    /** A five field cron expression; null means the agent only runs when asked. */
    schedule: text('schedule'),
    timezone: text('timezone').notNull().default('UTC'),
    /** The last fire time already dispatched, so a fire time runs once. */
    lastFiredAt: timestamp('last_fired_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('automation_rules_scope_idx').on(t.projectId, t.agent, t.channel)],
)

/** One scheduled run of an automation and its result. */
export const automationRuns = pgTable(
  'automation_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ruleId: uuid('rule_id')
      .notNull()
      .references(() => automationRules.id, { onDelete: 'cascade' }),
    scheduledFor: timestamp('scheduled_for', { withTimezone: true }).notNull(),
    /** queued, running, done or failed. */
    state: text('state').notNull().default('queued'),
    result: text('result'),
    error: text('error'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('automation_runs_fire_idx').on(t.ruleId, t.scheduledFor),
    index('automation_runs_recent_idx').on(t.ruleId, t.scheduledFor),
  ],
)

/**
 * One press of "Run the week": the agents of `WEEK_STEP_KEYS` run one after the other and each step
 * keeps its state and result here. At most one run per project is queued or running at a time.
 */
export const weekRuns = pgTable(
  'week_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** queued, running, done or failed. */
    state: text('state').notNull().default('queued'),
    steps: jsonb('steps').$type<WeekStep[]>().notNull(),
    summary: jsonb('summary').$type<WeekSummary>(),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Every change of a step moves it, so a run that stopped moving can be told apart. */
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    index('week_runs_project_idx').on(t.projectId, t.createdAt),
    uniqueIndex('week_runs_active_idx')
      .on(t.projectId)
      .where(sql`${t.state} in ('queued', 'running')`),
  ],
)

/** One SEO audit of a project's site. */
export const auditRuns = pgTable(
  'audit_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** running, done or failed. */
    state: text('state').notNull().default('running'),
    pages: integer('pages'),
    linksChecked: integer('links_checked'),
    linksSkipped: integer('links_skipped'),
    /** Links whose site refused a robot (401, 403, 429), so nobody knows whether they work. */
    linksUnverified: jsonb('links_unverified')
      .$type<{ url: string; status: number }[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** Why speed scores are missing, when they are. */
    speedNote: text('speed_note'),
    error: text('error'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [index('audit_runs_project_idx').on(t.projectId, t.startedAt)],
)

/** One problem the audit found on one page, with the change that fixes it. */
export const auditFindings = pgTable(
  'audit_findings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    runId: uuid('run_id')
      .notNull()
      .references(() => auditRuns.id, { onDelete: 'cascade' }),
    pageUrl: text('page_url').notNull(),
    kind: text('kind').notNull(),
    detail: text('detail').notNull(),
    fix: text('fix').notNull(),
    /** The pull request that applies the fix (module 12), once opened. */
    pullRequestUrl: text('pull_request_url'),
  },
  (t) => [index('audit_findings_run_idx').on(t.runId)],
)

/** PageSpeed Insights scores of one page in one audit. */
export const pageSpeedResults = pgTable(
  'page_speed_results',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    runId: uuid('run_id')
      .notNull()
      .references(() => auditRuns.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    strategy: text('strategy').notNull().default('mobile'),
    performance: integer('performance'),
    accessibility: integer('accessibility'),
    bestPractices: integer('best_practices'),
    seo: integer('seo'),
    lcpMs: integer('lcp_ms'),
    cls: real('cls'),
    tbtMs: integer('tbt_ms'),
    error: text('error'),
  },
  (t) => [index('page_speed_run_idx').on(t.runId)],
)

/** A question a buyer asks an AI assistant, tracked for whether the answer cites the site. */
export const geoPrompts = pgTable(
  'geo_prompts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    prompt: text('prompt').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('geo_prompts_project_prompt_idx').on(t.projectId, t.prompt)],
)

/** How GEO tracking recognises the brand and its competitors in an answer. */
export const geoProfiles = pgTable('geo_profiles', {
  projectId: uuid('project_id')
    .primaryKey()
    .references(() => projects.id, { onDelete: 'cascade' }),
  brandTerms: jsonb('brand_terms').$type<string[]>().notNull(),
  competitors: jsonb('competitors').$type<{ name: string; domain: string }[]>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

/** One assistant's answer to one prompt at one time, and what it says about the site. */
export const geoAnswers = pgTable(
  'geo_answers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    promptId: uuid('prompt_id')
      .notNull()
      .references(() => geoPrompts.id, { onDelete: 'cascade' }),
    engine: text('engine').notNull(),
    askedAt: timestamp('asked_at', { withTimezone: true }).notNull().defaultNow(),
    answer: text('answer'),
    citations: jsonb('citations')
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    domainCited: boolean('domain_cited'),
    brandMentioned: boolean('brand_mentioned'),
    competitorsCited: jsonb('competitors_cited')
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    competitorsMentioned: jsonb('competitors_mentioned')
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    otherDomains: jsonb('other_domains')
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** What to change on the site so the next answer cites it; set when the site was not cited. */
    fix: text('fix'),
    /** The pull request the coding agent opened for the fix. */
    pullRequestUrl: text('pull_request_url'),
    error: text('error'),
  },
  (t) => [index('geo_answers_prompt_idx').on(t.promptId, t.askedAt)],
)

/** An image in a project's library: generated by an agent or uploaded. The file is on disk. */
export const images = pgTable(
  'images',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** generated or upload. */
    origin: text('origin').notNull(),
    prompt: text('prompt'),
    alt: text('alt'),
    mimeType: text('mime_type').notNull(),
    /** The file name inside the storage directory. */
    fileName: text('file_name').notNull(),
    width: integer('width'),
    height: integer('height'),
    bytes: integer('bytes').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('images_project_idx').on(t.projectId, t.createdAt)],
)

/** An article the writer wrote, in each language it is published in. */
export const articles = pgTable(
  'articles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    topic: text('topic').notNull(),
    plan: text('plan'),
    /** writing, ready or failed. */
    state: text('state').notNull().default('writing'),
    slug: text('slug'),
    versions:
      jsonb('versions').$type<
        Record<string, { title: string; description: string; body: string; coverAlt: string }>
      >(),
    sources: jsonb('sources')
      .$type<{ title: string; url: string }[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    coverImageId: uuid('cover_image_id').references(() => images.id, { onDelete: 'set null' }),
    /** The figures of a technical article, in the order the bodies number them. */
    figureImageIds: jsonb('figure_image_ids')
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** Slugs of the site's topics (`content/blog/topics.json`) the article belongs to. */
    topics: jsonb('topics')
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** The approval queue card that publishes it. */
    draftId: uuid('draft_id'),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    /** When Google was told the sitemap changed, once the article was online. */
    indexSubmittedAt: timestamp('index_submitted_at', { withTimezone: true }),
    /** When the article's pages were checked in Google's index, a while after the submission. */
    indexCheckedAt: timestamp('index_checked_at', { withTimezone: true }),
  },
  (t) => [index('articles_project_idx').on(t.projectId, t.createdAt)],
)

/** A fix the coding agent made on the site's repository for an audit finding or a GEO gap. */
export const codeFixes = pgTable(
  'code_fixes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** audit (an audit finding) or geo (a GEO answer that did not cite the site). */
    source: text('source').notNull(),
    sourceId: uuid('source_id').notNull(),
    /** working, opened, no_change or failed. */
    state: text('state').notNull().default('working'),
    summary: text('summary'),
    pullRequestUrl: text('pull_request_url'),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [index('code_fixes_source_idx').on(t.source, t.sourceId)],
)

/** A search query whose Google position is tracked for a project. */
export const trackedKeywords = pgTable(
  'tracked_keywords',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    keyword: text('keyword').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('tracked_keywords_project_keyword_idx').on(t.projectId, t.keyword)],
)

/** One day of a tracked keyword in Google: average position, clicks and impressions. */
export const keywordPositions = pgTable(
  'keyword_positions',
  {
    keywordId: uuid('keyword_id')
      .notNull()
      .references(() => trackedKeywords.id, { onDelete: 'cascade' }),
    day: date('day', { mode: 'string' }).notNull(),
    position: real('position').notNull(),
    clicks: integer('clicks').notNull(),
    impressions: integer('impressions').notNull(),
    /** Where the number came from: `search-console` for now. */
    source: text('source').notNull(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.keywordId, t.day] })],
)

/**
 * One model call or paid API call: which agent made it, for which project, and what it cost.
 * `costUsd` is null when the price is unknown, as on the ChatGPT subscription, so an unpriced call is
 * never added up as free.
 */
export const usageEvents = pgTable(
  'usage_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    agent: text('agent').notNull(),
    /** `model` for a language model run, `api` for a paid API call such as a grounded search. */
    kind: text('kind').notNull(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    costUsd: doublePrecision('cost_usd'),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('usage_events_at_idx').on(t.at),
    index('usage_events_project_idx').on(t.projectId, t.at),
  ],
)

/**
 * A creator the outreach agent found for a project (module 19), on X or LinkedIn. `sourceUrl` is the
 * search result the row came from; contact details are not stored here.
 */
export const creators = pgTable(
  'creators',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    platform: text('platform').$type<'x' | 'linkedin'>().notNull(),
    /** The handle on X, or the profile slug on LinkedIn, in lower case. */
    handle: text('handle').notNull(),
    name: text('name'),
    profileUrl: text('profile_url').notNull(),
    /** Which persona they reach and why, in the agent's words. */
    fit: text('fit').notNull(),
    sourceUrl: text('source_url').notNull(),
    foundAt: timestamp('found_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('creators_project_platform_handle').on(t.projectId, t.platform, t.handle)],
)

/** One campaign with one creator, moved from brief to paid by a person (module 19). */
export const creatorCampaigns = pgTable(
  'creator_campaigns',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    creatorId: uuid('creator_id')
      .notNull()
      .references(() => creators.id, { onDelete: 'cascade' }),
    brief: text('brief').notNull(),
    state: text('state')
      .$type<'brief' | 'agreed' | 'published' | 'paid' | 'dropped'>()
      .notNull()
      .default('brief'),
    /** The creator's post, once published. */
    postUrl: text('post_url'),
    /** What was agreed, in US dollars; the payment itself is made by a person, outside LoopGTM. */
    feeUsd: doublePrecision('fee_usd'),
    notes: text('notes'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('creator_campaigns_project_idx').on(t.projectId)],
)

/** One rendered file of a short video. */
export type VideoVariant = {
  ratio: '9:16' | '1:1' | '16:9'
  file: string
  bytes: number
  /** What the render service measured on the file; absent on videos made before the checks. */
  checks?: { check: string; status: 'pass' | 'warn' | 'fail' | 'skip'; detail: string }[]
}

/**
 * A short video the video agent made (module 18): its script and one MP4 per aspect ratio, rendered
 * from screenshots of the project's own site. The files are on disk, in a folder named by the id.
 */
/**
 * What the trend check read in the project's field: the brief a model wrote and the signals it was
 * written from, so a promo video is planned on the conversation of the week.
 */
export const trendBriefs = pgTable(
  'trend_briefs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    brief: jsonb('brief').$type<TrendBrief>().notNull(),
    /** The news and X search text the brief was written from. */
    signals: text('signals').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('trend_briefs_recent_idx').on(t.projectId, t.createdAt)],
)

export const videos = pgTable(
  'videos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** What the person asked the video to be about, when they said. */
    topic: text('topic'),
    /**
     * The language this version is written and voiced in, `en` or `pt-BR`: every request makes one
     * version per language. Null on videos made before versions, which follow the project's.
     */
    language: text('language').$type<'en' | 'pt-BR'>(),
    state: text('state').$type<'making' | 'ready' | 'failed'>().notNull().default('making'),
    title: text('title'),
    persona: text('persona'),
    brief: text('brief'),
    /** The script the agent wrote: hook, scenes, closing line and, without a brand kit, palette and font. */
    script: jsonb('script'),
    variants: jsonb('variants')
      .$type<VideoVariant[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    error: text('error'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('videos_project_idx').on(t.projectId, t.createdAt)],
)

/**
 * One complete week (starting Monday, UTC) of a project's marketing history, for the marketing mix
 * model: the sign ups and the items published per channel. Kept here because Cloudflare answers at
 * most 13 weeks of visits per request and the model needs one to two years. `visits` and
 * `searchClicks` are context for the page, not inputs of the model, and are null when the source
 * was not configured or had no data for the week.
 */
export const marketingWeeks = pgTable(
  'marketing_weeks',
  {
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    week: date('week', { mode: 'string' }).notNull(),
    signups: integer('signups').notNull(),
    /** Items published per channel that week, `{ blog: 4, x: 2 }`. */
    published: jsonb('published').$type<Record<string, number>>().notNull().default({}),
    visits: integer('visits'),
    searchClicks: integer('search_clicks'),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.week] })],
)

/** The last marketing mix model fitted for a project, refitted each week once the history allows. */
export const marketingModels = pgTable('marketing_models', {
  projectId: uuid('project_id')
    .primaryKey()
    .references(() => projects.id, { onDelete: 'cascade' }),
  /** How many weeks of history the model was fitted on. */
  weeks: integer('weeks').notNull(),
  result: jsonb('result').$type<MmmResultView>().notNull(),
  fittedAt: timestamp('fitted_at', { withTimezone: true }).notNull().defaultNow(),
})

/**
 * Where the news agent reads stories for a project: an RSS or Atom feed the owner added, or the
 * Hacker News and Reddit searches over the strategy's topics. `failures` counts reads that failed
 * in a row, so a broken source is reported instead of going quiet.
 */
export const newsSources = pgTable(
  'news_sources',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** `rss`, `hn` or `reddit`. */
    kind: text('kind').notNull(),
    /** The feed address for `rss`; `topics` for a search over the strategy's topics. */
    target: text('target').notNull(),
    failures: integer('failures').notNull().default(0),
    lastError: text('last_error'),
    lastReadAt: timestamp('last_read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('news_sources_project_target_idx').on(t.projectId, t.kind, t.target)],
)

/** One story the news agent read, by its canonical address, once per source and project. */
export const newsItems = pgTable(
  'news_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    title: text('title').notNull(),
    summary: text('summary').notNull().default(''),
    /** Where it was read: `hn`, `reddit` or `rss:<host of the feed>`. */
    source: text('source').notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('news_items_project_source_url_idx').on(t.projectId, t.source, t.url),
    index('news_items_recent_idx').on(t.projectId, t.publishedAt),
  ],
)

/**
 * What a published post showed on its platform on one day, read from the platform's API. A count
 * the platform did not return is null, never zero.
 */
export const postMetrics = pgTable(
  'post_metrics',
  {
    draftId: uuid('draft_id')
      .notNull()
      .references(() => drafts.id, { onDelete: 'cascade' }),
    day: date('day', { mode: 'string' }).notNull(),
    impressions: integer('impressions'),
    likes: integer('likes'),
    replies: integer('replies'),
    reposts: integer('reposts'),
    quotes: integer('quotes'),
    bookmarks: integer('bookmarks'),
    /** Clicks on the post, which LinkedIn counts and X does not. */
    clicks: integer('clicks'),
    /** Followers the page gained from the post, read on LinkedIn only. */
    followers: integer('followers'),
    readAt: timestamp('read_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.draftId, t.day] })],
)

/**
 * A member of a project's marketing team: a name, a voice and the tools it may use. Every project
 * starts with the preset team (`bots/presets.ts`); the owner can change it.
 */
export const bots = pgTable(
  'bots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** What follows the @, unique in the project. */
    handle: text('handle').notNull(),
    name: text('name').notNull(),
    /** One of the seven stages, or `custom`. */
    stage: text('stage').notNull(),
    role: text('role').notNull(),
    voice: text('voice').notNull(),
    instructions: text('instructions').notNull(),
    tools: jsonb('tools').$type<string[]>().notNull(),
    /** The start_task tasks it may start. */
    tasks: jsonb('tasks').$type<string[]>().notNull(),
    /** True for a bot that came with the project. */
    preset: boolean('preset').notNull().default(false),
    enabled: boolean('enabled').notNull().default(true),
    /** The face the owner picked; null draws the face its handle and stage give it. */
    look: jsonb('look').$type<BotLook>(),
    /**
     * The shared browser profile the bot uses instead of its own, named after the account signed in
     * there (`x-luisgutenberg`), so one sign-in serves every bot that names it. Null keeps its own.
     */
    browserProfile: text('browser_profile'),
    /**
     * True for a bot that browses X as one account and posts as another: its posts go out with the
     * X connection of Setup. False posts them as the account of its browser profile.
     */
    postsWithXConnection: boolean('posts_with_x_connection').notNull().default(false),
    /** When the owner last opened the conversation: later replies count as unread. */
    lastReadAt: timestamp('last_read_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('bots_handle_idx').on(t.projectId, t.handle)],
)

/** One message of a conversation with a bot, kept so the interface can show it again. */
export const botMessages = pgTable(
  'bot_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    botId: uuid('bot_id')
      .notNull()
      .references(() => bots.id, { onDelete: 'cascade' }),
    /** `owner` or `bot`. */
    role: text('role').notNull(),
    /** Where it was said: `app`, `telegram`, `routine` or `handoff`. */
    channel: text('channel').notNull(),
    /** On a hand-off, the teammate that asked; null when the owner did. */
    fromHandle: text('from_handle'),
    /**
     * The chat the message was said in, such as a Telegram group and forum topic as
     * `telegram:<chat>[:<topic>]`; null for the owner's own conversation, which the app and the
     * private chat share.
     */
    chatKey: text('chat_key'),
    /** Who wrote it in a group, by their name in the chat app; null for the owner. */
    author: text('author'),
    /**
     * The id the chat app gave the message the bot sent, so a reply to it reaches the same bot. It
     * is text because each app has its own kind: a number on Telegram, a timestamp on Slack.
     */
    platformMessageId: text('platform_message_id'),
    text: text('text').notNull(),
    /**
     * For an answer that cites metrics: the answer with its tokens (`[[q1.last.visits]]`, `[[c1]]`)
     * and the numbers that were sent unverified. Its results and charts hang from this message.
     */
    analysis: jsonb('analysis').$type<{ template: string; unverified: string[] }>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('bot_messages_bot_idx').on(t.botId, t.createdAt),
    index('bot_messages_chat_idx').on(t.chatKey, t.platformMessageId),
  ],
)

/**
 * One metric a bot read for an answer, kept as it was read: the query, the rows, the period and the
 * source. Every number the answer cites points here, so the owner can see where it came from.
 */
export const analysisResults = pgTable(
  'analysis_results',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    botMessageId: uuid('bot_message_id')
      .notNull()
      .references(() => botMessages.id, { onDelete: 'cascade' }),
    /** The name the answer cites it by: `q1`, `q2`... */
    ref: text('ref').notNull(),
    query: jsonb('query').$type<MetricQuery>().notNull(),
    result: jsonb('result').$type<MetricResult>().notNull(),
    readAt: timestamp('read_at', { withTimezone: true }).notNull(),
  },
  (t) => [uniqueIndex('analysis_results_message_ref_idx').on(t.botMessageId, t.ref)],
)

/** A chart or table a bot drew for an answer, from one of its results. */
export const analysisCharts = pgTable(
  'analysis_charts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    botMessageId: uuid('bot_message_id')
      .notNull()
      .references(() => botMessages.id, { onDelete: 'cascade' }),
    /** The name the answer places it by: `c1`, `c2`... */
    ref: text('ref').notNull(),
    spec: jsonb('spec').$type<ChartSpec>().notNull(),
  },
  (t) => [uniqueIndex('analysis_charts_message_ref_idx').on(t.botMessageId, t.ref)],
)

/** A Telegram group the owner linked to a project, whose members can talk to its bots. */
export const telegramChats = pgTable('telegram_chats', {
  /** Telegram's id of the group. */
  chatId: bigint('chat_id', { mode: 'number' }).primaryKey(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  /** The Telegram account that linked it: the owner, who may change the bots from the group. */
  linkedBy: bigint('linked_by', { mode: 'number' }).notNull(),
  linkedAt: timestamp('linked_at', { withTimezone: true }).notNull().defaultNow(),
})

/** A one-time code that links the Telegram group it is sent in to a project. */
export const telegramInvites = pgTable('telegram_invites', {
  code: text('code').primaryKey(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  /** Set when a group used it; a used code links nothing again. */
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

/**
 * A Slack workspace that added the LoopGTM app from a project's Setup block, whose members can talk
 * to that project's bots. The workspace's bot token is a secret and lives in the credential store,
 * not here.
 */
export const slackWorkspaces = pgTable('slack_workspaces', {
  /** Slack's id of the workspace (`team_id`). */
  teamId: text('team_id').primaryKey(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  /** The app's bot user in this workspace, which people mention as `<@id>`. */
  botUserId: text('bot_user_id').notNull(),
  /**
   * The one channel the team answers in, or null to answer in any channel the app is in and in
   * direct messages. Set it when the workspace has people who must not reach the team.
   */
  answerChannelId: text('answer_channel_id'),
  /**
   * The channel that gets what goes out to the public: the posts waiting for the owner and the
   * articles that went online. Null sends the posts to the owner's direct messages.
   */
  publishChannelId: text('publish_channel_id'),
  installedAt: timestamp('installed_at', { withTimezone: true }).notNull().defaultNow(),
})

/**
 * A Discord server the LoopGTM bot was added to from a project's Setup block. Its members talk to
 * that project's bots. One bot token serves every server, so nothing secret is kept per server.
 */
export const discordGuilds = pgTable('discord_guilds', {
  /** Discord's id of the server (`guild_id`). */
  guildId: text('guild_id').primaryKey(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  /**
   * The one channel the team answers in (and the threads opened in it), or null to answer in any
   * channel. While set, direct messages reach no project, since anyone in the server can send one.
   */
  answerChannelId: text('answer_channel_id'),
  installedAt: timestamp('installed_at', { withTimezone: true }).notNull().defaultNow(),
})

/** A bot's routine: an instruction it runs on a schedule, as if the owner had sent it. */
export const botRoutines = pgTable(
  'bot_routines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    botId: uuid('bot_id')
      .notNull()
      .references(() => bots.id, { onDelete: 'cascade' }),
    instruction: text('instruction').notNull(),
    /** A five field cron expression, at most once an hour. */
    schedule: text('schedule').notNull(),
    timezone: text('timezone').notNull().default('UTC'),
    enabled: boolean('enabled').notNull().default(true),
    /** Where each run's answer is sent besides the panel; empty keeps it in the panel only. */
    destinations: jsonb('destinations').$type<RoutineDestination[]>().notNull().default([]),
    /** The last fire time already dispatched, so a fire time runs once. */
    lastFiredAt: timestamp('last_fired_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('bot_routines_bot_idx').on(t.botId)],
)

/**
 * A bot's action waiting for the owner's tap: where the conversation was, so the answer goes back
 * there once the owner approves or denies it. The call itself waits in LoopZero's approval store and
 * in the run's session.
 */
export const botApprovals = pgTable(
  'bot_approvals',
  {
    approvalId: text('approval_id').primaryKey(),
    botId: uuid('bot_id')
      .notNull()
      .references(() => bots.id, { onDelete: 'cascade' }),
    /** The runtime session the run stopped in, which the resume continues. */
    sessionId: text('session_id').notNull(),
    toolName: text('tool_name').notNull(),
    /** What the model asked the tool to do, shown to the owner in the request. */
    input: jsonb('input').$type<Record<string, unknown>>().notNull(),
    channel: text('channel').notNull(),
    /** The group thread the conversation is in, or null for the owner's own conversation. */
    chatKey: text('chat_key'),
    /** The answer to this request, kept while other requests of the same turn still wait for theirs. */
    decision: jsonb('decision').$type<ToolDecision>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('bot_approvals_bot_idx').on(t.botId)],
)

/** One run of a routine, on its schedule or as a test, and its result. */
export const botRoutineRuns = pgTable(
  'bot_routine_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    routineId: uuid('routine_id')
      .notNull()
      .references(() => botRoutines.id, { onDelete: 'cascade' }),
    scheduledFor: timestamp('scheduled_for', { withTimezone: true }).notNull(),
    /** schedule or test. */
    trigger: text('trigger').notNull().default('schedule'),
    /** queued, running, done or failed. */
    state: text('state').notNull().default('queued'),
    result: text('result'),
    error: text('error'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('bot_routine_runs_fire_idx').on(t.routineId, t.scheduledFor),
    index('bot_routine_runs_recent_idx').on(t.routineId, t.scheduledFor),
  ],
)

/** A GitHub repository the project follows: its releases become posts and its numbers are read daily. */
export const githubRepos = pgTable(
  'github_repos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** `owner/name`, lower case. */
    fullName: text('full_name').notNull(),
    /**
     * Why the last daily read had no traffic numbers, such as a token without the Administration
     * read permission; null when the traffic was read.
     */
    trafficError: text('traffic_error'),
    /** Whether a new release becomes posts; off, the repository only has its numbers read. */
    releasePosts: boolean('release_posts').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('github_repos_project_name_idx').on(t.projectId, t.fullName)],
)

/**
 * A release of a followed repository that LoopGTM has seen. `draftedAt` is set once its posts are in
 * the approval queue, or when it was too old to write about, so a release never becomes posts twice.
 */
export const githubReleases = pgTable(
  'github_releases',
  {
    repoId: uuid('repo_id')
      .notNull()
      .references(() => githubRepos.id, { onDelete: 'cascade' }),
    /** GitHub's numeric id of the release. */
    releaseId: bigint('release_id', { mode: 'number' }).notNull(),
    tag: text('tag').notNull(),
    url: text('url').notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
    draftedAt: timestamp('drafted_at', { withTimezone: true }),
    /**
     * `posts` when its cards were queued, `too-old` when it was seen after the window to write, and
     * `superseded` when a newer release of the same repository got the posts instead.
     */
    outcome: text('outcome').$type<'posts' | 'internal' | 'too-old' | 'superseded'>(),
  },
  (t) => [primaryKey({ columns: [t.repoId, t.releaseId] })],
)

/**
 * One day of a followed repository. Stars and forks are the count when it was read; views and
 * clones are GitHub's numbers for that day, which its traffic API keeps for 14 days only, so each
 * daily read stores them before they are gone. They stay null when the token cannot read traffic.
 */
export const githubRepoDays = pgTable(
  'github_repo_days',
  {
    repoId: uuid('repo_id')
      .notNull()
      .references(() => githubRepos.id, { onDelete: 'cascade' }),
    day: date('day', { mode: 'string' }).notNull(),
    stars: integer('stars'),
    forks: integer('forks'),
    views: integer('views'),
    viewers: integer('viewers'),
    clones: integer('clones'),
    cloners: integer('cloners'),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.repoId, t.day] })],
)

/** GitHub's top referring sites of a repository over the 14 days before `day`, as read that day. */
export const githubReferrers = pgTable(
  'github_referrers',
  {
    repoId: uuid('repo_id')
      .notNull()
      .references(() => githubRepos.id, { onDelete: 'cascade' }),
    day: date('day', { mode: 'string' }).notNull(),
    referrer: text('referrer').notNull(),
    views: integer('views').notNull(),
    viewers: integer('viewers').notNull(),
  },
  (t) => [primaryKey({ columns: [t.repoId, t.day, t.referrer] })],
)

/** Raw bytes, stored as they came: Postgres `bytea`, read back as a Buffer. */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => 'bytea',
})

/** The sample renders of one kit version, as `images` ids, shown beside a proposal. */
export type BrandPreviews = {
  cover: string | null
  /** The symbol the cover draws; absent on covers drawn before it was kept, which draw the first. */
  coverSymbol?: string
  figure: string | null
  videoFrame: string | null
  /** Why the video frame could not be rendered, when it could not. */
  videoFrameError?: string
}

/**
 * One version of a project's brand kit: colours, fonts, logos, cover symbols and imagery rules.
 * Versions are never edited; a change is a new version. The partial unique index keeps at most one
 * active version per project, so the database itself answers "which kit is live".
 */
export const brandVersions = pgTable(
  'brand_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** 1, 2, 3 ... within the project. */
    number: integer('number').notNull(),
    kit: jsonb('kit').$type<BrandKit>().notNull(),
    state: text('state').$type<BrandVersionState>().notNull(),
    origin: text('origin').$type<BrandOrigin>().notNull(),
    /** The version that was active when this one was made; activation refuses it once another is. */
    baseVersionId: uuid('base_version_id'),
    /** The version a restore copied. */
    restoredFromId: uuid('restored_from_id'),
    /** The change list shown in the history. */
    summary: text('summary').notNull(),
    /** `owner`, `bot:<handle>`, `chat` or `import`. */
    author: text('author').notNull(),
    /** The approval card of a proposal. */
    draftId: uuid('draft_id').references(() => drafts.id, { onDelete: 'set null' }),
    previews: jsonb('previews').$type<BrandPreviews>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    activatedAt: timestamp('activated_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('brand_versions_number_idx').on(t.projectId, t.number),
    uniqueIndex('brand_versions_one_active_idx')
      .on(t.projectId)
      .where(sql`${t.state} = 'active'`),
  ],
)

/**
 * A font, logo or licence text a kit refers to. The bytes live in Postgres, so they are backed up
 * with the versions that point at them, and are never re-encoded. One file is stored once per
 * project, whatever it is called.
 */
export const brandAssets = pgTable(
  'brand_assets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<'font' | 'logo' | 'licence-text'>().notNull(),
    /** Hex SHA-256 of `bytes`. */
    sha256: text('sha256').notNull(),
    mimeType: text('mime_type').notNull(),
    fileName: text('file_name').notNull(),
    size: integer('size').notNull(),
    bytes: bytea('bytes').notNull(),
    licence: text('licence'),
    sourceUrl: text('source_url'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('brand_assets_sha256_idx').on(t.projectId, t.sha256)],
)

/**
 * A real screen of the product the owner approved for films: the studio shows these instead of
 * redrawing the product, and the caption is a fact the planner may build a scene on.
 */
export const videoScreens = pgTable(
  'video_screens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    caption: text('caption').notNull(),
    /** The language of the words on the screen; null when it has none, so any film may show it. */
    language: text('language').$type<ScreenLanguage>(),
    /** The text the screen shows, so a number on it counts as a fact the film may show. */
    words: text('words'),
    mimeType: text('mime_type').$type<'image/png' | 'image/jpeg'>().notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    size: integer('size').notNull(),
    bytes: bytea('bytes').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('video_screens_name_idx').on(t.projectId, t.name)],
)

/**
 * A meeting of bots on one project: the pack of numbers read before any model call, a round of
 * turns per stage, and the ranked actions the convener closed with. At most one is active per
 * project, which the partial unique index answers, as `week_runs` does.
 */
export const meetings = pgTable(
  'meetings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    agenda: text('agenda').$type<MeetingAgenda>().notNull(),
    /** The handle of the bot that leads it and writes the synthesis. */
    convener: text('convener').notNull(),
    trigger: text('trigger').$type<MeetingTrigger>().notNull(),
    /** `diagnosis:<day>` or `week:<YYYY-Www>`: an automatic trigger starts one meeting per key. */
    triggerKey: text('trigger_key'),
    /** `owner`, `bot:<handle>` or `cron`. */
    requestedBy: text('requested_by').notNull(),
    /** What the owner added for the meeting; numbers in it may be written, never cited. */
    context: text('context'),
    /** A launch meeting's launch day, `YYYY-MM-DD`: it bounds the actions' deadlines. */
    launchDate: date('launch_date', { mode: 'string' }),
    /**
     * The strategy documents the agenda reads, as they were when the pack was read: context the
     * bots read, never a fact they cite.
     */
    documents: jsonb('documents')
      .$type<MeetingDocument[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    origin: jsonb('origin').$type<MeetingOrigin>().notNull(),
    /** The project's language when it was called: the transcript is written in it. */
    language: text('language').notNull(),
    state: text('state').$type<MeetingState>().notNull().default('queued'),
    /** 0 while the pack is read, then the round in progress (1 to 4). */
    round: integer('round').notNull().default(0),
    /** Model calls the meeting may make, and the ones it made; a retried job never doubles them. */
    callBudget: integer('call_budget').notNull(),
    callsUsed: integer('calls_used').notNull().default(0),
    costUsd: doublePrecision('cost_usd').notNull().default(0),
    /** True once a call reported no price, as the subscription does. */
    costUnknown: boolean('cost_unknown').notNull().default(false),
    /**
     * The tokens the provider reported for the meeting's calls: what it used even when its price is
     * unknown. Cache reads are not counted, as the usage ledger does not count them.
     */
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    /** The synthesis, with its number tokens. */
    summaryTemplate: text('summary_template'),
    /** Questions the owner asked the bots by @handle; the owner's budget, outside `call_budget`. */
    questionsUsed: integer('questions_used').notNull().default(0),
    /** Ideas the owner dismissed, by id (`atlas-1`): the synthesis may not carry them out. */
    dismissedIdeas: jsonb('dismissed_ideas')
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** Set when the owner ended the meeting: the rounds not started are skipped for the synthesis. */
    endRequestedAt: timestamp('end_requested_at', { withTimezone: true }),
    /** Sources the pack could not read, with the reason. */
    packMissing: jsonb('pack_missing')
      .$type<{ source: string; reason: string }[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    error: text('error'),
    /**
     * The Slack thread the meeting is mirrored in, set once its header is posted; null when it is
     * not mirrored. The owner's replies there feed the meeting while it runs.
     */
    slackThread: jsonb('slack_thread').$type<{
      teamId: string
      channelId: string
      threadTs: string
    }>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Every turn moves it, so a meeting that stopped moving can be told apart. */
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    index('meetings_project_idx').on(t.projectId, t.createdAt),
    uniqueIndex('meetings_active_idx')
      .on(t.projectId)
      .where(sql`${t.state} in ('queued', 'preparing', 'running', 'synthesizing')`),
    uniqueIndex('meetings_trigger_idx')
      .on(t.projectId, t.triggerKey)
      .where(sql`${t.triggerKey} is not null`),
    index('meetings_cap_idx').on(t.projectId, t.trigger, t.createdAt),
  ],
)

/** Who sits in a meeting, with the name the bot had then. */
export const meetingParticipants = pgTable(
  'meeting_participants',
  {
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    handle: text('handle').notNull(),
    botId: uuid('bot_id').references(() => bots.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    role: text('role').$type<'convener' | 'guest'>().notNull(),
    position: integer('position').notNull(),
  },
  (t) => [primaryKey({ columns: [t.meetingId, t.handle] })],
)

/** One result of a meeting's pack, kept as it was read, as `analysis_results` keeps a turn's. */
export const meetingResults = pgTable(
  'meeting_results',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    /** `q1`, `q2`... in the agenda's order. */
    ref: text('ref').notNull(),
    /** How the result is read again, for the targets. */
    origin: jsonb('origin').$type<PackOrigin>().notNull(),
    result: jsonb('result').$type<AnyResult>().notNull(),
    readAt: timestamp('read_at', { withTimezone: true }).notNull(),
  },
  (t) => [uniqueIndex('meeting_results_ref_idx').on(t.meetingId, t.ref)],
)

/** One citable number of a pack: a figure or a cell of a result, under its token body. */
export const meetingFacts = pgTable(
  'meeting_facts',
  {
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    /** The token body, such as `q1.last.visits`. */
    id: text('id').notNull(),
    ref: text('ref').notNull(),
    /** A row number from 1, or the figure's key. */
    at: text('at').notNull(),
    column: text('column').notNull(),
    label: text('label').notNull(),
    value: doublePrecision('value').notNull(),
    unit: text('unit').notNull(),
    signed: boolean('signed').notNull(),
    lowerIsBetter: boolean('lower_is_better').notNull(),
    periodFrom: date('period_from').notNull(),
    periodTo: date('period_to').notNull(),
    source: text('source').notNull(),
    readAt: timestamp('read_at', { withTimezone: true }).notNull(),
    /** The source's own date is older than the agenda allows: it cannot be a baseline. */
    stale: boolean('stale').notNull(),
    /** It can be read again later and compared with a target. */
    trackable: boolean('trackable').notNull(),
  },
  (t) => [primaryKey({ columns: [t.meetingId, t.id] })],
)

/**
 * One bot's turn in one round, or its answer to an owner's question (round 0, with the message).
 * The unique indexes are what let a retried job skip stored turns and answers.
 */
export const meetingTurns = pgTable(
  'meeting_turns',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    round: integer('round').notNull(),
    handle: text('handle').notNull(),
    state: text('state').$type<TurnState>().notNull(),
    /** The turn's prose with its number tokens. */
    template: text('template'),
    payload: jsonb('payload').$type<unknown>(),
    cited: jsonb('cited')
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** The last refusal, or why the turn did not run. */
    error: text('error'),
    model: text('model'),
    cost: doublePrecision('cost'),
    /** The owner's message this turn answers; null for a turn of the rounds. */
    messageId: uuid('message_id').references((): AnyPgColumn => meetingMessages.id, {
      onDelete: 'cascade',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('meeting_turns_round_idx')
      .on(t.meetingId, t.round, t.handle)
      .where(sql`${t.messageId} is null`),
    uniqueIndex('meeting_turns_message_idx').on(t.messageId),
  ],
)

/**
 * What the owner wrote in a meeting while it ran. Every later turn reads it as context it cannot
 * cite; one that names a bot by @handle is a question, and the bot's answer is a turn.
 */
export const meetingMessages = pgTable(
  'meeting_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    text: text('text').notNull(),
    /** The handles of the participants it names; the first one answers. */
    mentions: jsonb('mentions')
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** Set while a bot answers, so a second run of the answer waits instead of calling twice. */
    answerClaimedAt: timestamp('answer_claimed_at', { withTimezone: true }),
    answerTurn: uuid('answer_turn').references((): AnyPgColumn => meetingTurns.id, {
      onDelete: 'set null',
    }),
    /**
     * The chat message it came from, such as `slack:<ts>`, so a delivery the platform repeats is
     * stored once; null for a message written on the panel.
     */
    sourceKey: text('source_key'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('meeting_messages_meeting_idx').on(t.meetingId, t.createdAt),
    uniqueIndex('meeting_messages_source_idx')
      .on(t.meetingId, t.sourceKey)
      .where(sql`${t.sourceKey} is not null`),
  ],
)

/**
 * One message a meeting posted in its Slack thread, by key (`meeting:<id>:header`,
 * `meeting:<id>:turn:<turnId>`). The key is taken before the post, so a turn is posted once even
 * when two runs reach it; `ts` is Slack's id of the message once it went out.
 */
export const meetingSlackPosts = pgTable('meeting_slack_posts', {
  key: text('key').primaryKey(),
  meetingId: uuid('meeting_id')
    .notNull()
    .references(() => meetings.id, { onDelete: 'cascade' }),
  ts: text('ts'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

/** One action a meeting closed with, ranked by ICE, and its card in the approval queue. */
export const meetingActions = pgTable(
  'meeting_actions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    rank: integer('rank').notNull(),
    title: text('title').notNull(),
    ownerHandle: text('owner_handle').notNull(),
    baselineFact: text('baseline_fact').notNull(),
    /** Copied from the fact, never from the model. */
    baselineValue: doublePrecision('baseline_value').notNull(),
    metricLabel: text('metric_label').notNull(),
    unit: text('unit').notNull(),
    lowerIsBetter: boolean('lower_is_better').notNull(),
    targetValue: doublePrecision('target_value').notNull(),
    /** Days from the approval, when `deadline_at` is set. */
    deadlineDays: integer('deadline_days').notNull(),
    deadlineAt: timestamp('deadline_at', { withTimezone: true }),
    impact: integer('impact').notNull(),
    confidence: integer('confidence').notNull(),
    ease: integer('ease').notNull(),
    ice: real('ice').notNull(),
    kickoff: jsonb('kickoff').$type<ActionKickoff>().notNull(),
    rationaleTemplate: text('rationale_template').notNull(),
    cited: jsonb('cited')
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    fromIdeas: jsonb('from_ideas')
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    draftId: uuid('draft_id').references(() => drafts.id, { onDelete: 'set null' }),
    state: text('state').$type<ActionState>().notNull(),
    stateReason: text('state_reason'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    jobId: text('job_id'),
    /** Where the target is read again: the result's origin and the cell. */
    tracker: jsonb('tracker').$type<{ origin: PackOrigin; at: string; column: string }>(),
    currentValue: doublePrecision('current_value'),
    currentReadAt: timestamp('current_read_at', { withTimezone: true }),
    outcome: text('outcome').$type<ActionOutcome>(),
    /** Why the outcome is unknown: the source that could not be read after the grace days. */
    outcomeReason: text('outcome_reason'),
    outcomeAt: timestamp('outcome_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('meeting_actions_rank_idx').on(t.meetingId, t.rank),
    index('meeting_actions_project_idx').on(t.projectId, t.state),
    index('meeting_actions_deadline_idx').on(t.state, t.deadlineAt),
    uniqueIndex('meeting_actions_draft_idx').on(t.draftId),
  ],
)

/**
 * The tracked value of a started action, one per UTC day: the sparkline on the meeting page, and
 * what makes the daily read idempotent.
 */
export const meetingActionReadings = pgTable(
  'meeting_action_readings',
  {
    actionId: uuid('action_id')
      .notNull()
      .references(() => meetingActions.id, { onDelete: 'cascade' }),
    day: date('day', { mode: 'string' }).notNull(),
    value: doublePrecision('value').notNull(),
    readAt: timestamp('read_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.actionId, t.day] })],
)
