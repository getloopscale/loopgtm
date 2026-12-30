import type { BotFaceActivity } from 'loopzero-ui/bot-face'

/** What a bot is busy with while it answers, and how its face acts it out. */
export const DOING_FACE = {
  searching: 'search',
  reading: 'read',
  browsing: 'search',
  numbers: 'records',
  writing: 'document',
  tasks: 'tasks',
  meeting: 'call',
  handoff: 'message',
  routine: 'routine',
  code: 'code',
  video: 'progress',
} as const satisfies Record<string, BotFaceActivity>

export type BotDoing = keyof typeof DOING_FACE

/** The bots of a project that are running a tool now, by handle. */
export type TeamDoing = Record<string, BotDoing>
