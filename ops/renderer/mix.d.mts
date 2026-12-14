// Types of mix.mjs for the app's tests.
import type { Cue } from './score.mjs'

export type Soundtrack = {
  /** Each spoken line, a file in the render folder, and when it starts in seconds. */
  voice?: { file: string; at: number }[]
  /** A score that plays under the lines, a file in the render folder. */
  music?: string
  /** What happens on screen in each ratio's render (keyed "9x16"), synthesized into a score. */
  cues?: Record<string, Cue[]>
}

export class SoundtrackError extends Error {}

export function mixSoundtrack(opts: {
  video: string
  soundtrack: Soundtrack
  dir: string
  output: string
  /** The ratio folder of the render ("9x16"), which picks its cues. */
  ratio?: string
}): Promise<void>
