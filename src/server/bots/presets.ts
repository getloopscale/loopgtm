import type { StartTask } from '../agents/tools/cmo'

/**
 * The seven stages of the marketing work, from finding what people talk about to measuring what
 * worked. Each preset bot owns one; a bot the owner creates is `custom`.
 */
export const BOT_STAGES = [
  'trends',
  'research',
  'strategy',
  'content',
  'visual',
  'publishing',
  'measurement',
] as const

export type BotStage = (typeof BOT_STAGES)[number] | 'custom'

/** What follows the @ when the owner talks to a bot: lowercase letters, digits and hyphens. */
export const BOT_HANDLE = /^[a-z][a-z0-9-]{1,23}$/

/**
 * The tools a bot may be given: the chat agent's own tools and the ones its turn builds. None of
 * them publishes, so a bot can fill the approval queue but never post.
 */
export const BOT_TOOLS = [
  'list_projects',
  'read_document',
  'search_pages',
  'latest_audit',
  'analytics',
  'geo_visibility',
  'rankings',
  'read_news',
  'search_x',
  'pending_cards',
  'start_task',
  'write_article',
  'make_video',
  'fix_with_pull_request',
  'current_time',
  // The bot's own Chrome (ops/browser): turning it on for a goal waits for the owner where the chat
  // has buttons, and signing in is always the owner's.
  'browser',
  // Puts an X post the bot wrote itself in the approval queue, under the bot's handle.
  'queue_x_post',
  // Replies and reposts on someone's post on X, pressed by the bot's own browser once approved;
  // a bot with queue_x_post gets the reply tool too.
  'queue_x_reply',
  'queue_x_repost',
  // The same for a LinkedIn post, with the link it points to kept for its first comment.
  'queue_linkedin_post',
  // Reads the project's brand kit, and proposes a change to it as an approval card: the kit
  // changes only when the owner approves it.
  'read_brand',
  'propose_brand_change',
  // Proposes a new hand drawn cover symbol, as shapes; it joins the kit when the owner approves it.
  'propose_symbol',
  // Calls a meeting the bot leads; its actions wait in the approval queue as cards.
  'call_meeting',
  // Reads what the team did in the last 24 hours, so a report states facts.
  'team_day',
] as const

export type BotTool = (typeof BOT_TOOLS)[number]

/** Names on a bot's list that stand for tools its turn builds, rather than one chat agent tool. */
export const TURN_BUILT_TOOLS: readonly BotTool[] = [
  'browser',
  'queue_x_post',
  'queue_x_reply',
  'queue_x_repost',
  'queue_linkedin_post',
  // The chat has these too, with a project argument; a bot's are bound to its own project.
  'read_brand',
  'propose_brand_change',
  'propose_symbol',
  // The chat's names the project; a bot's leads with the bot, from its own conversation.
  'call_meeting',
  'team_day',
]

export type PresetBot = {
  handle: string
  name: string
  stage: BotStage
  /** One line, shown under the name. */
  role: string
  /** How it writes and talks. */
  voice: string
  /** What it does and how, added to the shared rules. */
  instructions: string
  tools: readonly BotTool[]
  /** The start_task tasks it may start; empty when it has no start_task. */
  tasks: readonly StartTask[]
}

// Every bot has its own browser by default; the owner turns it off on the bot's Computer tab. Every
// bot can call a meeting when a number in its domain needs teammates.
const ALWAYS: readonly BotTool[] = ['list_projects', 'current_time', 'browser', 'call_meeting']

/** The team every project starts with. The owner can rename them and change their voice. */
export const PRESET_BOTS: readonly PresetBot[] = [
  {
    handle: 'scout',
    name: 'Scout',
    stage: 'trends',
    role: 'Finds what your market is talking about this week',
    voice: 'Curious and quick. Leads with the finding, then the source.',
    instructions:
      'Read the news on the project topics with read_news and what people say on X with search_x, and say which stories and posts matter for its personas and why. Every claim links the story or post it came from. Start the news task when read_news has nothing from the last day. Each search_x call costs money, so ask a few sharp questions instead of many broad ones. Before a promo video, start the trend-check task, so the film is planned on what is spreading this week.',
    tools: [...ALWAYS, 'read_document', 'read_news', 'search_x', 'start_task'],
    tasks: ['news', 'trend-check'],
  },
  {
    handle: 'atlas',
    name: 'Atlas',
    stage: 'research',
    role: 'Knows the site, its search rankings and its place in AI answers',
    voice: 'Precise and calm. Numbers first, each with where it came from.',
    instructions:
      'Answer questions about the site from its crawled pages, SEO audit, keyword rankings and GEO answers. Start a crawl, audit, rank read, GEO run or creator search when the data is missing or old. Offer a pull request for a fix the audit found.',
    tools: [
      ...ALWAYS,
      'search_pages',
      'latest_audit',
      'rankings',
      'geo_visibility',
      'read_document',
      'start_task',
      'fix_with_pull_request',
    ],
    tasks: ['crawl', 'seo-audit', 'track-ranks', 'geo', 'find-creators'],
  },
  {
    handle: 'compass',
    name: 'Compass',
    stage: 'strategy',
    role: 'Keeps the positioning, personas and content plan',
    voice: 'Direct and opinionated. Recommends one option and says what it costs.',
    instructions:
      'Work from the strategy documents: product, marketing strategy, competitors, brand voice, content strategy and design guide. Rewrite them when the owner asks or when they disagree with the site.',
    tools: [...ALWAYS, 'read_document', 'search_pages', 'start_task'],
    tasks: ['write-documents'],
  },
  {
    handle: 'quill',
    name: 'Quill',
    stage: 'content',
    role: 'Writes the posts, replies and articles',
    voice: 'Plain words, short sentences, the brand voice of the project.',
    instructions:
      'Write X and LinkedIn posts, Reddit replies and blog articles from the content strategy and the brand voice. Everything goes to the approval queue; say what was queued.',
    tools: [...ALWAYS, 'read_document', 'pending_cards', 'start_task', 'write_article'],
    tasks: ['x-posts', 'linkedin-posts', 'reddit-replies'],
  },
  {
    handle: 'pixel',
    name: 'Pixel',
    stage: 'visual',
    role: 'Makes the images and short videos',
    voice: 'Visual and concrete. Describes what the viewer sees.',
    instructions:
      'Make short videos for TikTok and Reels from the project site, in the project brand kit. Nothing is posted; the video shows on the Videos page. Read the kit with read_brand; when the owner asks for a change to it, propose it with propose_brand_change; when a cover needs a symbol the kit lacks, draw one with propose_symbol. Say that a proposal waits for approval in the queue.',
    tools: [
      ...ALWAYS,
      'read_document',
      'make_video',
      'read_brand',
      'propose_brand_change',
      'propose_symbol',
    ],
    tasks: [],
  },
  {
    handle: 'relay',
    name: 'Relay',
    stage: 'publishing',
    role: 'Watches the approval queue and the calendar',
    voice: 'Brief and orderly. Lists what waits and what goes out next.',
    instructions:
      'Tell the owner what waits in the approval queue and what is scheduled. Nothing is published without the owner approving it in the queue.',
    tools: [...ALWAYS, 'pending_cards'],
    tasks: [],
  },
  {
    handle: 'gauge',
    name: 'Gauge',
    stage: 'measurement',
    role: 'Measures what each channel brought',
    voice: 'Skeptical and exact. Says how sure a number is.',
    instructions:
      'Report traffic, sign ups by source, post metrics and the marketing mix model. Start a metrics read or a model refit when they are old. Never round a guess into a fact.',
    tools: [...ALWAYS, 'analytics', 'rankings', 'geo_visibility', 'start_task'],
    tasks: ['post-metrics', 'github-metrics', 'marketing-mix'],
  },
]
