// Adapted from getloopscale/loopfactory (Apache-2.0), src/app/lib/commands.ts. See NOTICE.
import type { Copy } from './copy/en'

/** The key that follows `G` to go to each place, as a person reads a keyboard: `G` then `P` is Projects. */
export const GO_KEYS: Record<string, string> = {
  p: '/projects',
  b: '/bots',
  m: '/meetings',
  d: '/strategy',
  q: '/queue',
  a: '/calendar',
  o: '/seo',
  g: '/geo',
  n: '/analytics',
  i: '/influencers',
  v: '/videos',
  u: '/automations',
  s: '/setup',
  c: '/chat',
  h: '/',
}

export type Command = {
  id: string
  label: string
  hint?: string
  group: string
}

/** What choosing a command does: go to an address, open a saved chat, or one of the palette's own actions. */
export type CommandTarget =
  { to: string } | { chat: string } | { action: 'theme' | 'language' } | undefined

const ACTIONS = ['theme', 'language'] as const

/** `go:/projects`, `chat:<id>`, `act:theme`: the id says what the command does, so nothing else keeps it. */
export function targetOf(id: string): CommandTarget {
  const [kind, ...rest] = id.split(':')
  const value = rest.join(':')
  if (kind === 'go') return { to: value }
  if (kind === 'chat') return { chat: value }
  const action = ACTIONS.find((a) => kind === 'act' && a === value)
  return action ? { action } : undefined
}

const keyOf = (path: string) => Object.keys(GO_KEYS).find((key) => GO_KEYS[key] === path)

/** A saved conversation, as the palette lists it. */
export type ChatEntry = { id: string; title: string }

/**
 * Everything the palette offers, in the order it shows it: the places of the menu with their keys, what the
 * owner can do from anywhere, and the saved conversations.
 */
export function commands(a: { t: Copy; dark: boolean; chats?: ChatEntry[] }): Command[] {
  const { t } = a
  const place = (path: string, label: string): Command => {
    const key = keyOf(path)
    return {
      id: `go:${path}`,
      label,
      group: t.palette.places,
      hint: key ? t.palette.goKey(key.toUpperCase()) : undefined,
    }
  }
  return [
    place('/', t.places.overview),
    place('/projects', t.places.projects),
    place('/bots', t.places.bots),
    place('/meetings', t.places.meetings),
    place('/strategy', t.places.strategy),
    place('/queue', t.places.queue),
    place('/calendar', t.places.calendar),
    place('/seo', t.places.seo),
    place('/geo', t.places.geo),
    place('/analytics', t.places.analytics),
    place('/influencers', t.places.influencers),
    place('/videos', t.places.videos),
    place('/automations', t.places.automations),
    place('/setup', t.places.setup),
    place('/chat', t.places.chat),
    {
      id: 'act:theme',
      label: a.dark ? t.topBar.lightTheme : t.topBar.darkTheme,
      group: t.palette.actions,
    },
    { id: 'act:language', label: t.topBar.switchLanguage, group: t.palette.actions },
    ...(a.chats ?? []).map((chat) => ({
      id: `chat:${chat.id}`,
      label: chat.title || t.palette.untitledChat,
      group: t.palette.chats,
    })),
  ]
}
