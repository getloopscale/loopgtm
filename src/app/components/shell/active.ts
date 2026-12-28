// Adapted from getloopscale/loopfactory (Apache-2.0), src/app/components/shell/active.ts. See NOTICE.
import { useLocation } from 'react-router'

import { useConversations } from '../../hooks/use-conversations'
import { CHAT_PATH } from '../../lib/paths'

/** How the item of the menu the owner is in looks: clearly lighter than a hover, and heavier in weight. */
export const ACTIVE = 'bg-muted text-foreground font-medium'

/** The places of the menu that lead to a page of their own. */
export type Place =
  | 'overview'
  | 'projects'
  | 'bots'
  | 'meetings'
  | 'strategy'
  | 'brand'
  | 'queue'
  | 'calendar'
  | 'seo'
  | 'geo'
  | 'analytics'
  | 'influencers'
  | 'videos'
  | 'automations'
  | 'setup'

const PLACES: readonly Place[] = [
  'projects',
  'bots',
  'meetings',
  'strategy',
  'brand',
  'queue',
  'calendar',
  'seo',
  'geo',
  'analytics',
  'influencers',
  'videos',
  'automations',
  'setup',
]

/** The place a path belongs to: a page inside a place (a project) belongs to it. */
export function placeFor(pathname: string): Place | undefined {
  if (pathname === '/') return 'overview'
  return PLACES.find((place) => pathname === `/${place}` || pathname.startsWith(`/${place}/`))
}

/** The place the owner is in, which is the one to mark in the menu. */
export function usePlace(): Place | undefined {
  return placeFor(useLocation().pathname)
}

/** Whether the owner is on the chat page, whichever conversation it shows. */
export function useOnChat(): boolean {
  return useLocation().pathname === CHAT_PATH
}

/** Whether the owner is on the empty conversation, the one "New chat" leads to, and not on a saved one. */
export function useOnNewChat(): boolean {
  const onChat = useOnChat()
  const { conversations, activeId } = useConversations()
  return onChat && !conversations.some((c) => c.id === activeId)
}
