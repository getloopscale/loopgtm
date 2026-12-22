/**
 * What the server answers and the interface reads, typed once for both. Dates travel as ISO 8601 strings,
 * because that is what JSON carries.
 */
import type { ChartSpec, MetricResult } from './analysis'
import type { BrandProposalView } from './brand'
import type { BotLook } from './bot-look'
import type { MeetingActionCardView } from './meetings'
import type { MmmCurve } from './mmm'
import type { Story } from './story'

/** A site LoopGTM works on, as `GET /api/projects` lists it. */
export type ProjectView = {
  id: string
  name: string
  /** The site with a trailing slash: an origin, or a path under a shared host. */
  siteUrl: string
  /** The language of the interface, the agents' messages and new content. */
  language: 'en' | 'pt-BR'
  /** The language of its LinkedIn posts when it differs from `language`; null follows it. */
  linkedinLanguage: 'en' | 'pt-BR' | null
  /** The LinkedIn company page the bots post on, by the id or name in its address. */
  linkedinPage: string | null
  /** Whether each published article becomes a LinkedIn post on its own. */
  linkedinArticleSummaries: boolean
  /** What the signed-in person may do on it. */
  role: 'owner' | 'editor' | 'viewer'
  /** Whether the marketing team lives in this project; one team works for every project. */
  team: boolean
  createdAt: string
}

/** A GitHub login invited to a project. */
export type MemberView = {
  projectId: string
  login: string
  role: 'viewer' | 'editor'
  invitedAt: string
}

/** The Telegram groups linked to a project, and the bot people mention there. */
export type TelegramGroupsView = {
  /** False while the server has no TELEGRAM_BOT_TOKEN: no group can be linked then. */
  configured: boolean
  /** The bot's username, without the @; null while it is not configured. */
  botUsername: string | null
  groups: { chatId: number; title: string; linkedAt: string }[]
}

/** A one-time link that adds the bot to a group and links that group to the project. */
export type TelegramInviteView = { url: string; expiresAt: string }

/** The Slack workspaces whose members talk to a project's bots. */
export type SlackWorkspacesView = {
  /** False while the server has no Slack app credentials: no workspace can add the app then. */
  configured: boolean
  /** Where the owner starts adding the app to a workspace for this project. */
  connectPath: string
  workspaces: {
    teamId: string
    name: string
    /** The one channel the team answers in, or null for any channel and direct messages. */
    answerChannelId: string | null
    /** Where the posts waiting for the owner and the new articles go, or null for direct messages. */
    publishChannelId: string | null
    installedAt: string
  }[]
}

/** The Discord servers whose members talk to a project's bots. */
export type DiscordGuildsView = {
  /** False while the server has no Discord bot credentials: no server can add the bot then. */
  configured: boolean
  /** Where the owner starts adding the bot to a server for this project. */
  connectPath: string
  guilds: {
    guildId: string
    name: string
    /** The one channel the team answers in, with its threads, or null for any channel. */
    answerChannelId: string | null
    installedAt: string
  }[]
}

/** One page of a project's sitemap, as the last crawl that reached it saw it. */
export type PageView = {
  id: string
  url: string
  /** The HTTP status of the last fetch, or null when the fetch itself failed. */
  status: number | null
  title: string | null
  description: string | null
  headingCount: number
  /** Why the last fetch failed, when it did. */
  error: string | null
  lastCrawledAt: string
}

/** The state of a crawl run, as the crawl job writes it. */
export type CrawlState = 'running' | 'done' | 'failed'

/** One crawl of a project, with what it found. */
export type CrawlRunView = {
  id: string
  state: CrawlState
  startedAt: string
  finishedAt: string | null
  error: string | null
  pagesFound: number
  pagesNew: number
  pagesChanged: number
  pagesUnchanged: number
  pagesFailed: number
}

/** What `GET /api/projects/:id/pages` answers: every crawled page and the last crawl run, if any. */
export type ProjectPagesView = {
  pages: PageView[]
  lastRun: CrawlRunView | null
}

/** Where the device login of the ChatGPT subscription is. */
export type ChatgptLogin =
  | { status: 'idle' }
  | { status: 'waiting'; userCode: string; verificationUri: string }
  | { status: 'error'; message: string }

/** One place the approved cards of a project go out to, as the top of Setup lists it. */
export type PublishingAccount = {
  platform: 'x' | 'linkedin' | 'blog'
  /** `@acme`, the company page or the site; null when the platform does not tell the name. */
  name: string | null
  url: string | null
  /** How it goes out: the connection of Setup, a bot's browser, or the site's repository. */
  via: 'connection' | 'browser' | 'repository'
  /** The browser profile that holds the sign-in. */
  profile: string | null
  /** Who uses it, by bot name, and for what. */
  bots: { name: string; use: 'posts' | 'replies' | 'browses' }[]
  /** `blocked` is connected and never used, because the project posts elsewhere. */
  status: 'ready' | 'signed_out' | 'not_connected' | 'blocked' | 'unknown'
  lastPost: { url: string | null; at: string } | null
  /** Where to sign in again, when that is what it needs. */
  fixPath: string | null
}

/** A bot that browses X as one account and may post as that one or as the connected one. */
export type XPostingChoice = {
  handle: string
  name: string
  browserAccount: string
  withConnection: boolean
}

export type PublishingAccountsView = {
  accounts: PublishingAccount[]
  /** The account of the X connection, such as `acme`; null when it could not be read. */
  xConnection: string | null
  choices: XPostingChoice[]
}

/** What `GET /api/panel/chatgpt` answers. */
export type ChatgptConnection = { connected: boolean; login: ChatgptLogin }

/** The things LoopGTM needs before it can work, in the order the setup page lists them. */
export type SetupItemId = 'chatgpt' | 'project'

export type SetupItem = { id: SetupItemId; status: 'ok' | 'missing' }

export type SetupReport = { ready: boolean; items: SetupItem[] }

/**
 * The six strategy documents, in the order the interface lists them. The server's own list, with what
 * each one covers, lives in `src/server/strategy/kinds.ts`; a test keeps the two in step.
 */
export const DOCUMENT_KINDS = [
  'product',
  'marketing-strategy',
  'competitors',
  'brand-voice',
  'content-strategy',
  'design-guide',
] as const

export type DocumentKind = (typeof DOCUMENT_KINDS)[number]

/** `blocked` means a source the document needs (web search, stylesheets) is not configured. */
export type DocumentState = 'writing' | 'ready' | 'failed' | 'blocked'

/** A page or search result a document cites, under the reference its Markdown uses (`P3`). */
export type DocumentSource = { ref: string; url: string }

/** One row of `GET /api/projects/:id/documents`. A kind never written has no row. */
export type DocumentView = {
  id: string
  projectId: string
  kind: DocumentKind
  state: DocumentState
  /** Markdown whose citations are links such as `[[P3]](https://...)`. */
  content: string
  sources: DocumentSource[]
  /** Why the last run failed or was blocked. A failed run keeps the content written before it. */
  error: string | null
  model: string | null
  costUsd: string | null
  generatedAt: string | null
  /** When the owner last saved an edit, or null when the content is the agent's own. */
  editedAt: string | null
  /** Cited page addresses whose content changed, or that the last crawl no longer found, since it was written. */
  changedSources: string[]
}

/**
 * Where a card of the approval queue is. `needs_check` means a publish may or may not have reached the
 * platform, so the owner looks at the channel before anything else happens to it.
 */
export type DraftStatus =
  | 'draft'
  | 'approved'
  | 'scheduled'
  | 'publishing'
  | 'published'
  | 'skipped'
  | 'failed'
  | 'needs_check'
  /** The owner posts it outside LoopGTM, on a date: shown on the calendar, never published from here. */
  | 'planned'
  /** The owner posted it outside LoopGTM; the card records where and when. */
  | 'posted'

/** One card an agent wrote: a row of the `drafts` table as the server sends it. */
export type DraftView = {
  id: string
  projectId: string
  /** The agent that wrote it, for example `x` or `writer`. */
  agent: string
  /** Where it goes: `x`, `linkedin`, `blog`, `reddit`, ... */
  channel: string
  title: string | null
  body: string
  media: { url: string; alt: string }[]
  /** Why the agent wrote it. */
  rationale: string | null
  status: DraftStatus
  version: number
  scheduledFor: string | null
  /** `owner`, or `automation:<rule id>` when a rule approved it without a person. */
  approvedBy: string | null
  skipReason: string | null
  publishAttempts: number
  externalUrl: string | null
  error: string | null
  createdAt: string
  decidedAt: string | null
  publishedAt: string | null
}

/** One row of `GET /api/queue`. */
export type QueueEntry = {
  draft: DraftView
  projectName: string
  /** For a blog card, where the site serves its article in each language once it is deployed. */
  articleUrls?: string[]
  /** For a LinkedIn card, the link its bot posts as the first comment once it is published. */
  firstComment?: string
  /** For an X reply, the address of the post it answers. */
  replyTo?: string
  /** For an X repost, the address of the post it reposts. */
  repostOf?: string
  /** For an X reply or repost, the card whose post it waits for, when the post has no address yet. */
  afterCard?: string
  /** The story a post or an article tells, as its writer stated it. */
  story?: Story
  /** For a brand card, the kit change it proposes and its renders before and after. */
  brand?: BrandProposalView
  /** For a meeting card, the action behind it. */
  meeting?: MeetingActionCardView
}

/** What the owner can do to a waiting card, as `POST /api/queue/:id` takes it. */
export type QueueDecision =
  | { action: 'approve' }
  | { action: 'edit'; body: string }
  | { action: 'skip'; reason: string }
  | { action: 'confirm-published'; url: string }
  | { action: 'confirm-not-published' }
  | { action: 'try-again' }

/** The statuses a card can be moved from, as `POST /api/queue/:id/reschedule` accepts. */
export const MOVABLE: readonly DraftStatus[] = ['draft', 'approved', 'scheduled', 'planned']

/** One row of `GET /api/calendar`: a card at its publish time, or its scheduled time. */
export type CalendarItem = {
  id: string
  projectId: string
  agent: string
  channel: string
  title: string | null
  body: string
  status: DraftStatus
  externalUrl: string | null
  at: string
}

/** The channel of an agent whose work is not a post: it reads, writes documents or stores data. */
export const NO_CHANNEL = 'none'

/** An agent an automation can run, and the channels its drafts go to (none for one that posts nothing). */
export type AgentView = { name: string; label: string; channels: string[] }

/** The state of one run of an automation. */
export type AutomationRunState = 'queued' | 'running' | 'done' | 'failed'

/** One scheduled run of an automation, with the sentence the agent returned or why it failed. */
export type AutomationRunView = {
  id: string
  ruleId: string
  scheduledFor: string
  state: AutomationRunState
  result: string | null
  error: string | null
  startedAt: string | null
  finishedAt: string | null
}

/** One automation: which agent, on which channel, and when it runs. */
export type AutomationView = {
  id: string
  projectId: string
  agent: string
  channel: string
  /** A five field cron expression; null means the agent only runs when asked. */
  schedule: string | null
  timezone: string
  enabled: boolean
  lastFiredAt: string | null
  createdAt: string
  label: string
  /** The latest runs, newest first. */
  runs: AutomationRunView[]
}

/** `GET /api/projects/:id/automations`. */
export type AutomationsView = { agents: AgentView[]; automations: AutomationView[] }

/** What `PUT /api/projects/:id/automations` takes: the automation of one agent and channel. */
export type AutomationInput = {
  agent: string
  channel: string
  schedule: string | null
  timezone: string
  enabled: boolean
}

/** Every problem the SEO audit looks for. */
export const FINDING_KINDS = [
  'bad_status',
  'missing_title',
  'long_title',
  'duplicate_title',
  'missing_description',
  'long_description',
  'duplicate_description',
  'missing_h1',
  'multiple_h1',
  'duplicate_h1',
  'missing_canonical',
  'image_missing_alt',
  'broken_link',
  'outside_sitemap',
] as const

export type FindingKind = (typeof FINDING_KINDS)[number]

/** One SEO audit of a project's site. */
export type AuditRunView = {
  id: string
  projectId: string
  state: 'running' | 'done' | 'failed'
  pages: number | null
  linksChecked: number | null
  linksSkipped: number | null
  /** Links whose site refused a robot (401, 403, 429), so nobody knows whether they work. */
  linksUnverified: { url: string; status: number }[]
  /** Why speed scores are missing, when they are. */
  speedNote: string | null
  error: string | null
  startedAt: string
  finishedAt: string | null
}

/** One problem the audit found on one page, with the change that fixes it. */
export type AuditFindingView = {
  id: string
  runId: string
  pageUrl: string
  kind: FindingKind
  detail: string
  fix: string
  pullRequestUrl: string | null
}

/** One request to the coding agent for a fix, as `GET /api/projects/:id/fixes` lists it. */
export type CodeFixView = {
  id: string
  source: 'audit' | 'geo'
  /** The audit finding or the GEO answer the fix is for. */
  sourceId: string
  state: 'working' | 'opened' | 'no_change' | 'failed'
  summary: string | null
  pullRequestUrl: string | null
  /** Why the attempt failed, as the job wrote it. */
  error: string | null
  createdAt: string
  finishedAt: string | null
}

/** PageSpeed Insights scores of one page, from 0 to 100, or why they are missing. */
export type PageSpeedView = {
  id: string
  url: string
  performance: number | null
  accessibility: number | null
  bestPractices: number | null
  seo: number | null
  lcpMs: number | null
  cls: number | null
  tbtMs: number | null
  error: string | null
}

/** `GET /api/projects/:id/audit`: the latest audit, or null before the first one. */
export type AuditView = {
  audit: null | { run: AuditRunView; findings: AuditFindingView[]; speed: PageSpeedView[] }
}

/** An AI assistant GEO tracking asks. */
export type EngineView = { name: string; label: string }

/** How GEO tracking recognises the brand and its competitors in an answer. */
export type GeoProfileView = {
  brandTerms: string[]
  competitors: { name: string; domain: string }[]
  updatedAt: string
}

/** One assistant's answer to one prompt at one time, and what it says about the site. */
export type GeoAnswerView = {
  id: string
  promptId: string
  engine: string
  askedAt: string
  answer: string | null
  citations: string[]
  /** Null when the assistant could not be asked. */
  domainCited: boolean | null
  brandMentioned: boolean | null
  competitorsCited: string[]
  competitorsMentioned: string[]
  otherDomains: string[]
  /** What to change on the site so the next answer cites it; set when the site was not cited. */
  fix: string | null
  /** The pull request the coding agent opened for the fix. */
  pullRequestUrl: string | null
  error: string | null
}

/** A question a buyer asks an AI assistant, with its answers, newest first. */
export type GeoPromptView = {
  id: string
  projectId: string
  prompt: string
  enabled: boolean
  createdAt: string
  answers: GeoAnswerView[]
}

/** `GET /api/projects/:id/geo`. */
export type GeoView = {
  engines: EngineView[]
  profile: GeoProfileView | null
  prompts: GeoPromptView[]
}

/** One week of the site's traffic and sign ups (module 20). `week` is the Monday it starts on. */
export type AnalyticsWeekView = {
  week: string
  /** Null for a week older than Cloudflare keeps visits (about six months). */
  visits: number | null
  pageViews: number | null
  /** Null when the project has no sign up source connected. */
  signups: number | null
  bySource: Record<string, number>
  /**
   * Sign ups divided by visits; null in a week without visits, with visits no longer kept, or with
   * no sign up source.
   */
  conversion: number | null
}

/** Clicks by people on the short links of one post in a week, counted by the site itself. */
export type ShortLinkWeekView = {
  week: string
  /** Where the link was posted: devto, x, linkedin... */
  channel: string
  /** The site page the link opens. */
  page: string
  /** The post that carried the link. */
  piece: string
  clicks: number
}

/** How many items an agent published on a channel in a week. */
export type PublishedWeekView = { week: string; agent: string; channel: string; published: number }

/** Clicks and impressions on Google in a week; position is the impression weighted average. */
export type SearchWeekView = {
  week: string
  clicks: number
  impressions: number
  position: number | null
}

/** `GET /api/projects/:id/analytics`. */
export type AnalyticsView = {
  from: string
  cloudflare:
    | { state: 'ok'; signupsConnected: boolean; weeks: AnalyticsWeekView[] }
    | { state: 'not_configured'; missing: string[] }
    /** Web Analytics has no page load for the project's hosts in the period. */
    | { state: 'no_data'; hosts: string[] }
    | { state: 'failed'; error: string }
  searchConsole:
    | { state: 'ok'; site: string; weeks: SearchWeekView[] }
    | { state: 'not_configured'; missing: string[] }
    | { state: 'not_connected' }
    | { state: 'no_property' }
    | { state: 'failed'; error: string }
  /**
   * Short link clicks, from the `short_link_clicks` table of the sign up database. `not_tracked`
   * when that database has no such table, `not_connected` when the project has no sign up database.
   */
  shortLinks:
    | { state: 'ok'; weeks: ShortLinkWeekView[] }
    | { state: 'not_connected' }
    | { state: 'not_tracked' }
    | { state: 'failed'; error: string }
  published: PublishedWeekView[]
  /** Set when the numbers are sample data, never a real reading; citations carry it. */
  sample?: string
}

/** A tracked keyword with its Google position per day, oldest first. */
export type KeywordRankView = {
  id: string
  keyword: string
  days: { day: string; clicks: number; impressions: number; position: number }[]
}

/** Each agent's calls in a month; `costUsd` adds up the priced calls, `unpriced` counts the rest. */
export type UsageMonthView = {
  month: string
  agents: {
    agent: string
    calls: number
    inputTokens: number
    outputTokens: number
    costUsd: number
    unpriced: number
  }[]
}

/** A social platform an account connects to with OAuth, from the Setup page. */
export type SocialPlatform = 'linkedin' | 'x' | 'tiktok'

/** A creator the outreach agent found (module 19), with the search result it came from. */
export type CreatorView = {
  id: string
  platform: 'x' | 'linkedin'
  handle: string
  name: string | null
  profileUrl: string
  fit: string
  sourceUrl: string
  foundAt: string
}

export type CampaignState = 'brief' | 'agreed' | 'published' | 'paid' | 'dropped'

/** One campaign with one creator, moved from brief to paid by a person. */
export type CampaignView = {
  id: string
  creatorId: string
  brief: string
  state: CampaignState
  postUrl: string | null
  feeUsd: number | null
  notes: string | null
  updatedAt: string
  createdAt: string
}

/** A short video the video agent made, with the aspect ratios it was rendered in. */
export type VideoView = {
  id: string
  state: 'making' | 'ready' | 'failed'
  topic: string | null
  /** The language of this version; null on videos made before versions. */
  language: 'en' | 'pt-BR' | null
  title: string | null
  persona: string | null
  brief: string | null
  error: string | null
  ratios: ('9:16' | '1:1' | '16:9')[]
  createdAt: string
}

/** Whether there is enough history to fit the marketing mix model, and what is still missing. */
export type MmmReadinessView = {
  /** Complete weeks in the history. */
  weeks: number
  /** Weeks the model needs before it shows anything. */
  required: number
  outcomeTotal: number
  outcomeRequired: number
  channels: { channel: string; activeWeeks: number; usable: boolean }[]
  /** Weeks with items a channel needs before it enters the model. */
  activeWeeksRequired: number
  ready: boolean
  /** Ready, but with less than a year of weeks: the page marks the result as preliminary. */
  preliminary: boolean
}

/** One channel of the fitted model: its curve and what it added over the history. */
export type MmmChannelView = MmmCurve & {
  contribution: number
  contributionLow: number
  contributionHigh: number
  /** Contribution divided by all the sign ups of the history. */
  share: number
  /** Sign ups per week one more item a week would add, at the recent pace. */
  marginal: number
  /** Items per week over the last weeks, the pace the marginal is measured at. */
  recentPerWeek: number
  /**
   * The channel never went quiet long enough for its effect to fade, so part of it cannot be told
   * apart from the base: its contribution may be underestimated.
   */
  neverPaused: boolean
}

export type MmmResultView = {
  r2: number
  /** Mean absolute error per week on held out blocks of weeks. */
  holdoutError: number
  baseTotal: number
  outcomeTotal: number
  base: number
  baseDraws: number[]
  channels: MmmChannelView[]
  weeks: { week: string; outcome: number; fitted: number; base: number }[]
}

/** The marketing mix model of a project: sign ups explained by what each channel published. */
export type MmmView = {
  readiness: MmmReadinessView
  result: MmmResultView | null
}

/** A story of the week on the project's topics, with every source that carries it. */
export type NewsStoryView = {
  title: string
  summary: string
  url: string
  sources: string[]
  publishedAt: string
  relevance: number
  heat: number
  sourceCount: number
  confidence: 'confirmed' | 'single source'
}

/** The news block of the strategy page. */
export type NewsView = {
  strategyReady: boolean
  stories: NewsStoryView[]
  sources: {
    id: string
    kind: string
    target: string
    failures: number
    lastError: string | null
    lastReadAt: string | null
  }[]
}

/** The published posts block of the analytics page. */
export type PostMetricsView = {
  posts: {
    draftId: string
    channel: string
    body: string
    url: string
    publishedAt: string
    day: string
    impressions: number | null
    engagements: number | null
    /** Followers the LinkedIn page gained from the post; null on X. */
    followers: number | null
  }[]
}

/** A bot of a project's team, as `GET /api/projects/:id/bots` lists it. */
export type BotView = {
  id: string
  handle: string
  name: string
  stage: string
  role: string
  voice: string
  instructions: string
  tools: string[]
  tasks: string[]
  preset: boolean
  enabled: boolean
  /** The face the owner picked; null draws the one its handle and stage give it. */
  look: BotLook | null
  /** The shared browser profile it signs in with, such as `x-acme`; null uses its own. */
  browserProfile: string | null
  /** The newest message of its conversation, from any channel. */
  lastMessage: { role: 'owner' | 'bot'; text: string; createdAt: string } | null
  /** Its replies since the owner last opened the conversation. */
  unread: number
}

/**
 * A bot's computer as the panel shows it: its Chrome off, on with the bot driving and the screen
 * only showing, on with the owner holding keyboard and mouse, or taken by another bot.
 */
export type ComputerView =
  /** This server runs no browser for its bots. */
  | { state: 'unavailable' }
  | { state: 'off' }
  | { state: 'watching'; viewerUrl: string; since: string }
  | { state: 'owner'; viewerUrl: string; since: string }
  | { state: 'busy'; botHandle: string | null; botName: string | null }

/** A teammate the New bot window suggests, with its job written already. */
export type BotTemplateView = { id: string; name: string; role: string; look: BotLook }

export type BotsView = { bots: BotView[]; tools: string[]; templates: BotTemplateView[] }

/** One message of a conversation with a bot. */
export type BotMessageView = {
  id: string
  role: 'owner' | 'bot'
  channel: string
  /** On a hand-off, the teammate that asked; null when the owner did. */
  fromHandle: string | null
  text: string
  createdAt: string
  /** The answer cites metrics: the panel shows it from its stored results, numbers linked. */
  analyzed?: boolean
}

/** One run of a bot routine, on its schedule or as a test. */
export type BotRoutineRunView = {
  id: string
  routineId: string
  scheduledFor: string
  trigger: 'schedule' | 'test'
  state: AutomationRunState
  result: string | null
  error: string | null
  startedAt: string | null
  finishedAt: string | null
}

/** A bot routine: an instruction the bot runs on a schedule, with its latest runs. */
export type BotRoutineView = {
  id: string
  botId: string
  instruction: string
  schedule: string
  timezone: string
  enabled: boolean
  lastFiredAt: string | null
  createdAt: string
  runs: BotRoutineRunView[]
}

/** `GET /api/projects/:id/bots/:handle/routines`. */
export type BotRoutinesView = { routines: BotRoutineView[] }

/** The owner's Google connection on Setup (`GET /api/google/status`). */
export type GooglePermissions = { searchConsole: boolean; analytics: boolean; ads: boolean }

export type GoogleStatus =
  | { state: 'not_configured'; missing: string[] }
  | { state: 'not_connected'; connectPath: string }
  | { state: 'connected'; connectPath: string; permissions: GooglePermissions }
  | { state: 'failed'; connectPath: string; error: string }

/** One thing on the overview that waits for the owner (`GET /api/projects/:id/overview`). */
export type OverviewNeed =
  | { kind: 'cards'; count: number }
  | { kind: 'failed_cards'; count: number }
  | { kind: 'failed_runs'; count: number }
  | { kind: 'chatgpt' }
  | { kind: 'connect'; platform: SocialPlatform }
  | { kind: 'google'; reason: 'not_connected' | 'missing_permission' | 'failed' }

/** One thing an agent did, is doing or is about to do. */
export type OverviewActivity = {
  id: string
  source: 'automation' | 'routine' | 'crawl' | 'audit' | 'draft'
  /** The agent, bot or job, as the owner knows it: `writer`, `Quill`, `crawl`. */
  who: string
  state: 'queued' | 'running' | 'done' | 'failed'
  /** What it was about: a card title, a routine instruction, the pages a crawl found. */
  subject: string | null
  /** The channel a card or an automation writes for, as stored: `x`, `linkedin`, `blog`. */
  channel: string | null
  error: string | null
  at: string
}

export type OverviewSource<T> = { state: 'ok'; value: T } | { state: 'missing'; reason: string }

/** How many items went out on one channel (`blog`, `x`, `linkedin`, as stored). */
export type OverviewChannelCount = { channel: string; count: number }

/** The status of one area of the diagnosis. A missing source is `unknown`, never `good`. */
export type OverviewStatus = 'good' | 'warn' | 'bad' | 'unknown'

export type OverviewArea = 'visits' | 'signups' | 'google' | 'ai' | 'site'

/**
 * The state of each area, with the numbers behind it. `recent` is the last 7 complete days and
 * `previous` the 7 before them; `change` is the change between the two as a fraction (-0.65 is a
 * fall of 65%), null when the previous window is too small to compare.
 */
export type OverviewAreas = {
  visits: {
    status: OverviewStatus
    code: 'falling' | 'rising' | 'steady' | 'low' | 'missing'
    recent: number | null
    previous: number | null
    change: number | null
  }
  signups: {
    status: OverviewStatus
    code: 'stalled' | 'coming' | 'missing'
    recent: number | null
    /** Sign ups over the 28 days. */
    total: number | null
  }
  google: {
    status: OverviewStatus
    code: 'showing' | 'low_ctr' | 'position_worse' | 'not_showing' | 'missing'
    impressions: number | null
    previousImpressions: number | null
    change: number | null
    /** Clicks over the 28 days, and their share of the impressions over the same days. */
    clicks: number | null
    ctr: number | null
    /** Average position weighted by impressions; lower is better. */
    position: number | null
    previousPosition: number | null
  }
  ai: {
    status: OverviewStatus
    code: 'cited' | 'absent' | 'missing'
    cited: number | null
    asked: number | null
    engines: { engine: string; cited: number; asked: number }[]
  }
  site: {
    status: OverviewStatus
    code: 'clean' | 'fixes' | 'broken' | 'missing'
    /** Findings of the latest finished audit with no pull request opened for them yet. */
    open: number | null
    /** Of those, pages that answer an error or links that lead nowhere. */
    broken: number | null
  }
}

/** One fact of the diagnosis, as a code with its numbers: the panel writes the sentence. */
export type OverviewFinding =
  | { code: 'failed_runs'; count: number }
  | { code: 'failed_cards'; count: number }
  | { code: 'agents_offline' }
  | { code: 'cards_waiting'; count: number }
  | { code: 'visits_fell'; percent: number; recent: number; previous: number }
  | { code: 'visits_rose'; percent: number; recent: number; previous: number }
  | { code: 'no_publications'; previous: number }
  | { code: 'no_signups'; visits: number }
  | { code: 'low_ctr'; impressions: number; clicks: number }
  | { code: 'position_worse'; previous: number; recent: number }
  | { code: 'ai_not_cited'; asked: number }
  | { code: 'audit_open'; count: number }
  | { code: 'source_missing'; area: OverviewArea }
  | { code: 'all_clear' }

/** One thing to do, with the numbers its sentence cites and the page it is done on. */
export type OverviewAction =
  | { kind: 'fix_failed_runs'; to: string; count: number }
  | { kind: 'fix_failed_cards'; to: string; count: number }
  | { kind: 'connect_chatgpt'; to: string }
  | { kind: 'review_cards'; to: string; count: number }
  /** "Run the week": the panel starts the run in place; `to` is where the posts are planned. */
  | { kind: 'publish'; to: string; previous: number }
  | {
      kind: 'connect_google'
      to: string
      reason: 'not_connected' | 'missing_permission' | 'failed'
    }
  | { kind: 'connect_cloudflare'; to: string }
  | { kind: 'get_cited'; to: string; cited: number; asked: number }
  | { kind: 'improve_search'; to: string; impressions: number; clicks: number }
  | { kind: 'fix_seo'; to: string; count: number }
  | { kind: 'check_signups'; to: string; visits: number }
  | { kind: 'connect_social'; to: string; platform: SocialPlatform }

export type OverviewDiagnosis = {
  level: 'good' | 'attention' | 'critical'
  /** The two or three most important findings, most important first. */
  headline: OverviewFinding[]
  areas: OverviewAreas
  /** At most three, by impact. */
  actions: OverviewAction[]
}

/** The home screen of one project (`GET /api/projects/:id/overview`). */
export type OverviewView = {
  projectId: string
  generatedAt: string
  /**
   * The 28 complete days the daily numbers cover, oldest first. Today is still running, so it is
   * left out; every daily array below has one entry per day here.
   */
  days: string[]
  visits: OverviewSource<{ daily: number[] }>
  signups: OverviewSource<{ daily: number[] }>
  /**
   * Google Search per day. Search Console reports a day late, so the newest days it has not
   * reported yet are null, not zero; so is the position of a day without impressions.
   */
  search: OverviewSource<{
    impressions: (number | null)[]
    clicks: (number | null)[]
    position: (number | null)[]
  }>
  published: {
    /** Only the days something went out. */
    days: { day: string; channels: OverviewChannelCount[] }[]
    /** Every week (from its Monday, UTC) that touches the 28 days, oldest first. */
    weeks: { week: string; channels: OverviewChannelCount[] }[]
  }
  /** The latest answer of each assistant to each enabled prompt. */
  geo: OverviewSource<{
    engines: string[]
    prompts: { id: string; prompt: string; cited: (boolean | null)[] }[]
    askedAt: string
  }>
  /** The open findings of the latest finished audit, by kind, most first. */
  audit: OverviewSource<{ finishedAt: string | null; findings: { kind: string; count: number }[] }>
  activity: OverviewActivity[]
  diagnosis: OverviewDiagnosis
}

/** A piece of an analyst answer: Markdown whose numbers link to `#cite-<n>`, or a placed chart. */
export type AnswerPartView = { kind: 'text'; markdown: string } | { kind: 'chart'; ref: string }

/** One number of an answer and the value of the result it was read from. */
export type CitationView = {
  result: string
  /** A row number, from 1, or the figure (`total`, `last`, `change_pct`...). */
  at: string
  column: string
  text: string
}

/** An analyst answer with every result it cites, as stored when it was sent. */
export type AnswerView = {
  messageId: string
  language: string
  bot: { handle: string; name: string }
  createdAt: string
  parts: AnswerPartView[]
  citations: CitationView[]
  unverified: string[]
  results: {
    ref: string
    query: Record<string, unknown>
    result: MetricResult
    readAt: string
  }[]
  charts: { ref: string; spec: ChartSpec }[]
}

/** A followed GitHub repository with its latest stars and its last 7 days, on the analytics page. */
export type GitHubRepoView = {
  id: string
  fullName: string
  stars: number | null
  /** Stars gained over the last 7 days; null without a count from 7 days ago. */
  starsWeek: number | null
  views: number | null
  /** The daily unique visitors added up over the 7 days. */
  viewers: number | null
  clones: number | null
  /** GitHub's top referring sites over the 14 days before the last read. */
  referrers: { referrer: string; views: number; viewers: number }[]
  /** Why traffic could not be read, such as a missing token permission; null when it was. */
  trafficError: string | null
  /** Whether a new release becomes posts in the approval queue. */
  releasePosts: boolean
}
