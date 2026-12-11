/**
 * A bot's computer as the owner sees it: whether its Chrome is on, who holds it, and the screen to
 * watch. The owner turns it on to watch, takes it over to sign in or solve what the bot cannot, and
 * gives it back.
 */
import { and, eq } from 'drizzle-orm'

import type { ComputerView } from '../../shared/panel'
import type { Database } from '../db'
import { bots } from '../db/schema'
import { BotNotFoundError } from '../bots/store'
import type { BrowserService, BrowserSession } from './service'

export type ComputerState = ComputerView

export type ComputerAction = 'watch' | 'take' | 'release' | 'stop'

/** The noVNC page for a viewer base, with the WebSocket path that base implies. */
export function viewerPage(base: string, viewOnly: boolean): string {
  const root = base.endsWith('/') ? base : `${base}/`
  const path = new URL(root, 'http://panel').pathname.replace(/^\//, '')
  const query = new URLSearchParams({
    autoconnect: '1',
    reconnect: '1',
    reconnect_delay: '1000',
    resize: 'scale',
    view_only: viewOnly ? '1' : '0',
    path: `${path}websockify`,
  })
  return `${root}vnc.html?${query}`
}

async function botOf(db: Database, projectId: string, handle: string) {
  const [bot] = await db
    .select({
      id: bots.id,
      name: bots.name,
      handle: bots.handle,
      browserProfile: bots.browserProfile,
    })
    .from(bots)
    .where(and(eq(bots.projectId, projectId), eq(bots.handle, handle)))
  if (!bot) throw new BotNotFoundError(projectId, handle)
  return bot
}

async function stateOf(
  db: Database,
  botId: string,
  session: BrowserSession,
  viewerUrl: string,
): Promise<ComputerState> {
  if (session.state === 'off') return { state: 'off' }
  if (session.botId !== botId) {
    const [other] = await db
      .select({ handle: bots.handle, name: bots.name })
      .from(bots)
      .where(eq(bots.id, session.botId))
    return { state: 'busy', botHandle: other?.handle ?? null, botName: other?.name ?? null }
  }
  return session.mode === 'login'
    ? { state: 'owner', viewerUrl: viewerPage(viewerUrl, false), since: session.startedAt }
    : { state: 'watching', viewerUrl: viewerPage(viewerUrl, true), since: session.startedAt }
}

export async function computerState(
  db: Database,
  service: BrowserService,
  projectId: string,
  handle: string,
): Promise<ComputerState> {
  const bot = await botOf(db, projectId, handle)
  return stateOf(db, bot.id, await service.current(), service.viewerUrl)
}

/**
 * Applies the owner's action and returns the new state. `watch` and `release` turn Chrome on for
 * the bot, `take` turns it on for the owner, and `stop` turns it off when it is this bot's. A
 * Chrome another bot has is left alone and comes back as `busy`.
 */
export async function actOnComputer(
  db: Database,
  service: BrowserService,
  projectId: string,
  handle: string,
  action: ComputerAction,
): Promise<ComputerState> {
  const bot = await botOf(db, projectId, handle)
  const session = await service.current()
  if (session.state === 'on' && session.botId !== bot.id) {
    return stateOf(db, bot.id, session, service.viewerUrl)
  }
  if (action === 'stop') {
    if (session.state === 'on') await service.stop()
    return { state: 'off' }
  }
  const mode = action === 'take' ? 'login' : 'agent'
  return stateOf(
    db,
    bot.id,
    await service.start(bot.id, mode, bot.browserProfile),
    service.viewerUrl,
  )
}

/**
 * Whether the bots' screen may open now, for an owner the policy already let in: only while a
 * bot's Chrome is on, so a stale tab shows nothing once it is off. Each pass counts as use.
 */
export async function viewerAccess(service: BrowserService): Promise<{ open: boolean }> {
  const session = await service.current()
  if (session.state === 'off') return { open: false }
  await service.touch()
  return { open: true }
}
