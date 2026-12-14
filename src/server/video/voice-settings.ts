/** A project's narration setting, and what this instance spent on voice this month. */
import { eq } from 'drizzle-orm'

import type { VideoVoice } from '../../shared/video-voice'
import type { Database } from '../db'
import { projects } from '../db/schema'
import { spentThisMonth } from './month-spend'
import { voiceConfig } from './voice'

/** The project's narration, null when silent, or undefined when the project does not exist. */
export async function readVideoVoice(
  db: Database,
  projectId: string,
): Promise<VideoVoice | undefined> {
  const [row] = await db
    .select({ voice: projects.videoVoice })
    .from(projects)
    .where(eq(projects.id, projectId))
  if (!row) return undefined
  return row.voice ?? null
}

/** Sets the project's narration, or makes its videos silent with null. False without the project. */
export async function setVideoVoice(db: Database, projectId: string, voice: VideoVoice) {
  const rows = await db
    .update(projects)
    .set({ videoVoice: voice })
    .where(eq(projects.id, projectId))
    .returning({ id: projects.id })
  return rows.length > 0
}

/**
 * Whether this instance can narrate (it has an ElevenLabs key), and the month's voice spend against
 * its cap, for every project together since they share the key.
 */
export async function voiceBudget(db: Database, env: NodeJS.ProcessEnv = process.env) {
  const config = voiceConfig(env)
  if ('off' in config) return { available: false as const }
  return {
    available: true as const,
    spentUsd: await spentThisMonth(db, 'elevenlabs'),
    capUsd: config.monthlyCapUsd,
  }
}
