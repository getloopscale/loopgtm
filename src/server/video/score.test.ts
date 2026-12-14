import { describe, expect, it } from 'vitest'

import { RATE, ScoreError, synthesize, type Cue } from '../../../ops/renderer/score.mjs'

/** Root mean square of both channels between two times, in seconds. */
function rms(score: { left: Float32Array; right: Float32Array }, from: number, to: number) {
  let sum = 0
  const a = Math.round(from * RATE)
  const b = Math.round(to * RATE)
  for (let i = a; i < b; i++) sum += score.left[i]! ** 2 + score.right[i]! ** 2
  return Math.sqrt(sum / (2 * (b - a)))
}

const cues: Cue[] = [
  { at: 0, kind: 'open' },
  { at: 3, kind: 'cut' },
  { at: 4, kind: 'move', seconds: 1 },
  { at: 6, kind: 'press' },
  { at: 8, kind: 'close' },
]

describe('the synthesized score of a video', () => {
  it('lasts exactly the video', () => {
    expect(synthesize({ total: 10, cues, bed: true }).left.length).toBe(10 * RATE)
  })

  it('gives the same samples for the same cues', () => {
    const a = synthesize({ total: 10, cues, bed: true })
    const b = synthesize({ total: 10, cues, bed: true })
    expect(Buffer.from(a.left.buffer).equals(Buffer.from(b.left.buffer))).toBe(true)
  })

  it('plays the bed under the whole video, with no silent stretch', () => {
    const score = synthesize({ total: 10, cues, bed: true })
    for (let at = 0; at < 9; at += 0.5) expect(rms(score, at, at + 0.5)).toBeGreaterThan(0.005)
  })

  it('makes a sound on a press where the effects alone were quiet', () => {
    const score = synthesize({ total: 10, cues, bed: false })
    expect(rms(score, 6, 6.08)).toBeGreaterThan(10 * rms(score, 5.6, 5.9))
  })

  it('makes a sound for each typed key', () => {
    const keys: Cue[] = [
      { at: 0, kind: 'open' },
      ...[5, 5.1, 5.2].map((at) => ({ at, kind: 'key' as const })),
    ]
    const score = synthesize({ total: 8, cues: keys, bed: false })
    expect(rms(score, 5.1, 5.13)).toBeGreaterThan(10 * rms(score, 4.6, 4.9))
  })

  it('stays under full scale and fades to silence on the last frame', () => {
    const { left, right } = synthesize({ total: 10, cues, bed: true })
    const peak = [...left, ...right].reduce((m, v) => Math.max(m, Math.abs(v)), 0)
    expect(peak).toBeLessThanOrEqual(0.85 + 1e-6)
    expect(Math.abs(left[left.length - 1]!)).toBeLessThan(0.001)
  })

  it('refuses a cue after the video ends', () => {
    expect(() => synthesize({ total: 10, cues: [{ at: 10, kind: 'open' }], bed: true })).toThrow(
      ScoreError,
    )
  })

  it('refuses a cue of an unknown kind', () => {
    const bad = [{ at: 1, kind: 'boom' }] as unknown as Cue[]
    expect(() => synthesize({ total: 10, cues: bad, bed: true })).toThrow(/kind "boom"/)
  })

  it('refuses a camera move without a length', () => {
    expect(() => synthesize({ total: 10, cues: [{ at: 1, kind: 'move' }], bed: true })).toThrow(
      /positive "seconds"/,
    )
  })
})
