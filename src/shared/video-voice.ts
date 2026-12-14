import { z } from 'zod'

/**
 * The ElevenLabs voices a project may narrate with: premade voices of the library, read on
 * 2026-12-14, chosen for explaining a product. The multilingual model speaks each in Portuguese too.
 */
export const VOICES = [
  { id: 'XrExE9yKIg1WjnnlVkGX', name: 'Matilda', note: 'knowledgeable, professional' },
  { id: 'cjVigY5qzO86Huf0OWal', name: 'Eric', note: 'smooth, trustworthy' },
  { id: 'Xb7hH8MSUJpSbSDYk0k2', name: 'Alice', note: 'clear, engaging educator' },
  { id: 'onwK4e9ZLuTAKqWW03F9', name: 'Daniel', note: 'steady broadcaster' },
  { id: 'pqHfZKP75CvOlQylNhV4', name: 'Bill', note: 'wise, mature, made for ads' },
  { id: 'cgSgspJ2msm6clMCkdW9', name: 'Jessica', note: 'playful, bright, warm' },
] as const

const voiceIds = VOICES.map((v) => v.id) as [string, ...string[]]

/** A project's narration: the voice its videos speak in, and whether a score plays under it. Null has no voice. */
export const videoVoiceSchema = z
  .object({
    voiceId: z.enum(voiceIds),
    music: z.boolean(),
  })
  .nullable()

export type VideoVoice = z.infer<typeof videoVoiceSchema>
