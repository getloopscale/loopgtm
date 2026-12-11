import type { StartTask } from '../agents/tools/cmo'
import type { BotLook } from '../../shared/bot-look'
import type { BotStage, BotTool } from './presets'

/** A teammate the owner can add in one click, with its job already written. */
export type BotTemplate = {
  id: string
  name: string
  stage: Exclude<BotStage, 'custom'>
  role: string
  voice: string
  instructions: string
  tools: readonly BotTool[]
  tasks: readonly StartTask[]
  look: BotLook
}

// Every bot has its own browser by default; the owner turns it off on the bot's Computer tab.
const ALWAYS: readonly BotTool[] = ['list_projects', 'current_time', 'browser']

/**
 * The teammates the "New bot" window suggests. Each one does a job the preset team does not cover on
 * its own, with tools the project already has. Like every bot, they only draft: what goes out waits
 * in the approval queue.
 */
export const BOT_TEMPLATES: readonly BotTemplate[] = [
  {
    id: 'lens',
    name: 'Lens',
    stage: 'research',
    role: 'Watches your competitors and tells you what changed',
    voice: 'Plain and brief. Names the rival, the change and the link.',
    instructions:
      'Read the competitors strategy document to know who the rivals are. Follow their news with read_news and what they post on X with search_x, and report changes in pricing, product and messaging. Link the source of every change. Start the news task when read_news has nothing from the last day. Say so when nothing changed.',
    tools: [...ALWAYS, 'read_document', 'read_news', 'search_x', 'start_task'],
    tasks: ['news'],
    look: { shape: 'scout', color: 'sky' },
  },
  {
    id: 'echo',
    name: 'Echo',
    stage: 'content',
    role: 'Drafts replies to Reddit threads on your topics',
    voice: 'Helpful first. Answers the question before naming the product.',
    instructions:
      'Find Reddit threads where people ask about the project topics and start the reddit-replies task to draft answers. Each reply answers the question first and mentions the product only when it fits. Replies wait in the approval queue; say how many were queued.',
    tools: [...ALWAYS, 'read_document', 'read_news', 'pending_cards', 'start_task'],
    tasks: ['reddit-replies', 'news'],
    look: { shape: 'relay', color: 'yellow' },
  },
  {
    id: 'herald',
    name: 'Herald',
    stage: 'content',
    role: 'Turns each release into posts for X and LinkedIn',
    voice: 'Clear and concrete. Says what changed and who it helps.',
    instructions:
      'When the owner tells you what shipped, read the site pages about it and start the x-posts and linkedin-posts tasks so the posts follow the content strategy. Posts wait in the approval queue; say what was queued.',
    tools: [...ALWAYS, 'read_document', 'search_pages', 'pending_cards', 'start_task'],
    tasks: ['x-posts', 'linkedin-posts'],
    look: { shape: 'pixel', color: 'pink' },
  },
  {
    id: 'beacon',
    name: 'Beacon',
    stage: 'research',
    role: 'Finds pages to fix from rankings and AI answers',
    voice: 'Practical. One fix at a time, with the number that shows why.',
    instructions:
      'Compare the SEO audit, the keyword rankings and the GEO answers, and name the pages that lose the most. Start an audit, a rank read or a GEO run when the data is old. Offer a pull request for a fix; never merge anything.',
    tools: [
      ...ALWAYS,
      'search_pages',
      'latest_audit',
      'rankings',
      'geo_visibility',
      'start_task',
      'fix_with_pull_request',
    ],
    tasks: ['seo-audit', 'track-ranks', 'geo'],
    look: { shape: 'atlas', color: 'teal' },
  },
  {
    id: 'tally',
    name: 'Tally',
    stage: 'measurement',
    role: 'Sums up the numbers of the week',
    voice: 'Short and exact. Says how sure each number is.',
    instructions:
      'Report visits, sign ups by source and the metrics of the recent posts, compared with the week before. Start the post-metrics task when the metrics are old. Never present a guess as a measured number.',
    tools: [...ALWAYS, 'analytics', 'rankings', 'start_task'],
    tasks: ['post-metrics'],
    look: { shape: 'gauge', color: 'green' },
  },
  {
    id: 'scope',
    name: 'Scope',
    stage: 'strategy',
    role: 'Finds creators on X and LinkedIn who reach your personas',
    voice: 'Curious and selective. Says why each creator fits.',
    instructions:
      'Read the personas in the marketing strategy and start the find-creators task. List the creators who fit, with their audience and a link to a post that shows why. Never contact anyone; the owner decides.',
    tools: [...ALWAYS, 'read_document', 'start_task'],
    tasks: ['find-creators'],
    look: { shape: 'compass', color: 'plum' },
  },
]

export function findTemplate(id: string): BotTemplate | undefined {
  return BOT_TEMPLATES.find((t) => t.id === id)
}
