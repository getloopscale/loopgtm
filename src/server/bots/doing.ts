/**
 * What each bot is doing while it answers: the tool it is running, in a word the panel can show.
 * Kept in this process, where the turns run, and gone with it: it describes the present only.
 */
import type { BotDoing, TeamDoing } from '../../shared/bot-doing'

/** A tool with no word here leaves the bot thinking, which is always true. */
const TOOL_DOING: Record<string, BotDoing> = {
  read_news: 'searching',
  search_x: 'searching',
  search_pages: 'searching',
  keyword_research: 'searching',
  read_document: 'reading',
  read_brand: 'reading',
  latest_audit: 'reading',
  skill_read: 'reading',
  browser_start: 'browsing',
  browser_open: 'browsing',
  browser_read: 'browsing',
  browser_click: 'browsing',
  browser_type: 'browsing',
  analytics: 'numbers',
  rankings: 'numbers',
  geo_visibility: 'numbers',
  query_metric: 'numbers',
  make_chart: 'numbers',
  write_article: 'writing',
  queue_x_post: 'writing',
  queue_x_reply: 'writing',
  queue_linkedin_post: 'writing',
  propose_brand_change: 'writing',
  start_task: 'tasks',
  pending_cards: 'tasks',
  team_day: 'tasks',
  call_meeting: 'meeting',
  hand_off: 'handoff',
  schedule_routine: 'routine',
  list_routines: 'routine',
  remind_me: 'routine',
  fix_with_pull_request: 'code',
  make_video: 'video',
}

/** How long a tool that ended stays on show: most end before the panel asks once. */
const LINGER_MS = 5_000

type Turn = {
  projectId: string
  handle: string
  running: string[]
  last: { tool: string; endedAt: number } | null
}

const turns = new Set<Turn>()

function doingOf(turn: Turn): BotDoing | undefined {
  const running = turn.running.filter((tool) => Object.hasOwn(TOOL_DOING, tool)).at(-1)
  if (running) return TOOL_DOING[running]
  if (!turn.last || Date.now() - turn.last.endedAt >= LINGER_MS) return undefined
  return Object.hasOwn(TOOL_DOING, turn.last.tool) ? TOOL_DOING[turn.last.tool] : undefined
}

/** Follows one turn of a bot. `finished` must run however the turn ends. */
export function startDoing(projectId: string, handle: string) {
  const turn: Turn = { projectId, handle, running: [], last: null }
  turns.add(turn)
  return {
    toolStarted(tool: string) {
      turn.running.push(tool)
    },
    toolEnded(tool: string) {
      const at = turn.running.lastIndexOf(tool)
      if (at < 0) return
      turn.running.splice(at, 1)
      turn.last = { tool, endedAt: Date.now() }
    },
    finished() {
      turns.delete(turn)
    },
  }
}

/** The bots of a project that are running a tool, or ended one a moment ago. */
export function teamDoing(projectId: string): TeamDoing {
  const team: TeamDoing = {}
  for (const turn of turns) {
    const doing = turn.projectId === projectId ? doingOf(turn) : undefined
    if (doing) team[turn.handle] = doing
  }
  return team
}
