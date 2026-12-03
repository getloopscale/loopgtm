// Adapted from getloopscale/aifactory (Apache-2.0), src/app/components/shell/active.ts. See NOTICE.
import { useLocation } from 'react-router'

import { useConversations } from '../../hooks/use-conversations'

/** How the item of the menu the owner is in looks: clearly lighter than a hover, and heavier in weight. */
export const ACTIVE = 'bg-muted text-foreground font-medium'

/** The places of the menu that lead to a page of their own. */
export type Place = 'projects' | 'strategy' | 'queue' | 'calendar' | 'setup'

/** The place a path belongs to: a page inside a place (a project) belongs to it. */
export function placeFor(pathname: string): Place | undefined {
  if (pathname === '/projects' || pathname.startsWith('/projects/')) return 'projects'
  if (pathname === '/strategy' || pathname.startsWith('/strategy/')) return 'strategy'
  if (pathname === '/queue' || pathname.startsWith('/queue/')) return 'queue'
  if (pathname === '/calendar' || pathname.startsWith('/calendar/')) return 'calendar'
  if (pathname === '/setup' || pathname.startsWith('/setup/')) return 'setup'
  return undefined
}

/** The place the owner is in, which is the one to mark in the menu. */
export function usePlace(): Place | undefined {
  return placeFor(useLocation().pathname)
}

/** Whether the owner is on the chat page, whichever conversation it shows. */
export function useOnChat(): boolean {
  return useLocation().pathname === '/'
}

/** Whether the owner is on the empty conversation, the one "New chat" leads to, and not on a saved one. */
export function useOnNewChat(): boolean {
  const onChat = useOnChat()
  const { conversations, activeId } = useConversations()
  return onChat && !conversations.some((c) => c.id === activeId)
}
