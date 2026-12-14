// Types of score.mjs for the app's tests.
export type CueKind = 'open' | 'cut' | 'move' | 'press' | 'key' | 'close'
/** Something the viewer sees happen, `at` seconds in; a camera move lasts `seconds`. */
export type Cue = { at: number; kind: CueKind; seconds?: number }

export const RATE: number
export const CUE_KINDS: CueKind[]
export class ScoreError extends Error {}
export function checkCues(cues: unknown, total: number): Cue[]
export function synthesize(opts: { total: number; cues: Cue[]; bed: boolean }): {
  left: Float32Array
  right: Float32Array
}
export function writeScore(
  file: string,
  opts: { total: number; cues: Cue[]; bed: boolean },
): Promise<void>
