// Types of mix.mjs for the app's tests.
export type Soundtrack = {
  /** Each spoken line, a file in the render folder, and when it starts in seconds. */
  voice: { file: string; at: number }[]
  /** A score that plays under the lines, a file in the render folder. */
  music?: string
}

export class SoundtrackError extends Error {}

export function mixSoundtrack(opts: {
  video: string
  soundtrack: Soundtrack
  dir: string
  output: string
}): Promise<void>
