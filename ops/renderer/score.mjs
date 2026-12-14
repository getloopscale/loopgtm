// The score and sound effects of a video, synthesized from its cues: a bed that plays from the first
// frame and resolves on the close card, and a sound for each thing that happens on screen (the
// opening hit, a cut, a camera move, a press, each typed key, the close). A video is never silent,
// narrated or not, and every sound is tied to something the viewer sees. In a blind review of render
// 5442f85f the silent file scored 0 on sound, and the launch films it was measured against put a
// sound on each visible event.
//
// Plain Node, no dependency: the same cues always give the same samples (a seeded noise source).
import { writeFile } from 'node:fs/promises'

export const RATE = 48000

/** What a cue marks on screen. */
export const CUE_KINDS = ['open', 'cut', 'move', 'press', 'key', 'close']

/** Cues the score cannot place: an unknown kind, a time outside the video, a bad length. */
export class ScoreError extends Error {
  name = 'ScoreError'
}

const TAU = 2 * Math.PI
/** 112 beats a minute: the tempo of a brisk product film, a bar of four beats in about 2.1 s. */
const BEAT = 60 / 112
/** The score fades out over the last this many seconds, so the file never ends on a click. */
const FADE_OUT = 0.6

const hz = (note) => 440 * 2 ** ((note - 69) / 12)

/** A seeded uniform source (mulberry32), so a cue list always gives the same file. */
function seeded(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A second-order filter (RBJ cookbook) run over `x` in place. */
function biquad(x, kind, freq) {
  const w = (TAU * freq) / RATE
  const cos = Math.cos(w)
  const alpha = Math.sin(w) / (2 * Math.SQRT1_2)
  const b1 = kind === 'low' ? 1 - cos : -(1 + cos)
  const b0 = kind === 'low' ? (1 - cos) / 2 : (1 + cos) / 2
  const a0 = 1 + alpha
  const [c0, c1, c2, d1, d2] = [b0 / a0, b1 / a0, b0 / a0, (-2 * cos) / a0, (1 - alpha) / a0]
  let [x1, x2, y1, y2] = [0, 0, 0, 0]
  for (let i = 0; i < x.length; i++) {
    const y = c0 * x[i] + c1 * x1 + c2 * x2 - d1 * y1 - d2 * y2
    x2 = x1
    x1 = x[i]
    y2 = y1
    y1 = y
    x[i] = y
  }
  return x
}

/** The stereo buses a video's sounds are summed on: dry, and a send to the echo. */
class Mix {
  constructor(total, seed) {
    this.n = Math.round(total * RATE)
    this.left = new Float32Array(this.n)
    this.right = new Float32Array(this.n)
    this.sendLeft = new Float32Array(this.n)
    this.sendRight = new Float32Array(this.n)
    this.random = seeded(seed)
  }

  /** A sound of `length` seconds made by `wave(t)`, placed at `at`, panned from -1 to 1. */
  put(at, length, wave, { gain, pan = 0, send = 0.1 }) {
    const from = Math.round(at * RATE)
    const count = Math.min(Math.round(length * RATE), this.n - from)
    const ramp = Math.max(1, Math.min(480, Math.floor(count / 3)))
    const l = gain * Math.sqrt((1 - pan) / 2) * Math.SQRT2
    const r = gain * Math.sqrt((1 + pan) / 2) * Math.SQRT2
    for (let i = Math.max(0, -from); i < count; i++) {
      const v = wave(i / RATE, i) * (i > count - ramp ? (count - i) / ramp : 1)
      this.left[from + i] += v * l
      this.right[from + i] += v * r
      this.sendLeft[from + i] += v * l * send
      this.sendRight[from + i] += v * r * send
    }
  }

  /** `length` seconds of noise between two frequencies, at unit level. */
  noise(length, low, high) {
    const x = new Float32Array(Math.max(1, Math.round(length * RATE)))
    for (let i = 0; i < x.length; i++) x[i] = this.random() * 2 - 1
    biquad(biquad(x, 'high', low), 'low', high)
    let sum = 0
    for (const v of x) sum += v * v
    const rms = Math.sqrt(sum / x.length) || 1
    for (let i = 0; i < x.length; i++) x[i] /= rms
    return x
  }

  kick(at, gain) {
    const snap = this.noise(0.02, 1500, 5000)
    this.put(
      at,
      0.45,
      (t, i) => {
        const body = Math.sin(TAU * (48 * t - 1.6 * Math.exp(-40 * t)))
        const click = i < snap.length ? 0.08 * snap[i] : 0
        return Math.tanh(1.4 * (body + click)) * Math.exp(-9 * t) * (1 - Math.exp(-1200 * t))
      },
      { gain, send: 0.02 },
    )
  }

  tick(at, gain, pan = 0, decay = 70) {
    const hiss = this.noise(0.15, 6000, 14000)
    this.put(at, 0.15, (t, i) => hiss[i] * Math.exp(-decay * t), { gain, pan, send: 0.15 })
  }

  rim(at, gain, pan = 0) {
    const snap = this.noise(0.2, 1200, 8000)
    this.put(
      at,
      0.2,
      (t, i) =>
        Math.sin(TAU * 196 * t) * Math.exp(-26 * t) +
        0.6 * Math.sin(TAU * 372 * t) * Math.exp(-45 * t) +
        0.3 * snap[i] * Math.exp(-45 * t),
      { gain, pan, send: 0.2 },
    )
  }

  /** A struck tone with a bright attack that settles to its fundamental. */
  bell(at, note, gain, pan = 0, length = 0.9) {
    const f = hz(note)
    this.put(
      at,
      length,
      (t) => {
        const phase = TAU * f * t
        const tone =
          Math.sin(phase + 0.7 * Math.exp(-18 * t) * Math.sin(2 * phase)) +
          0.3 * Math.sin(3.01 * phase) * Math.exp(-14 * t)
        return tone * (1 - Math.exp(-500 * t)) * Math.exp((-4.5 * t) / length)
      },
      { gain, pan, send: 0.45 },
    )
  }

  pad(at, notes, length, gain) {
    notes.forEach((note, k) => {
      const f = hz(note)
      this.put(
        at,
        length,
        (t) => {
          const u = t / length
          const env = Math.min(1, t / 0.25) * (1 - u) ** 1.2
          return (Math.sin(TAU * f * t) + 0.4 * Math.sin(TAU * f * 1.004 * t)) * env
        },
        { gain, pan: k % 2 ? 0.5 : -0.5, send: 0.35 },
      )
    })
  }

  bass(at, note, length, gain) {
    const f = hz(note)
    this.put(
      at,
      length,
      (t) =>
        Math.tanh(1.5 * Math.sin(TAU * f * t) + 0.3 * Math.sin(2 * TAU * f * t)) *
        (1 - Math.exp(-40 * t)) *
        Math.exp((-1.5 * t) / length),
      { gain, send: 0 },
    )
  }

  /** Air rising into `end`, the sound of a cut landing. */
  rise(end, length, gain) {
    const air = this.noise(length, 300, 3000)
    for (const pan of [-0.7, 0.7]) {
      this.put(end - length, length, (t, i) => air[i] * (t / length) ** 3, {
        gain: gain / 2,
        pan,
        send: 0.4,
      })
    }
  }

  /** A soft pass of air over a camera move, loudest in its middle. */
  whoosh(at, length, gain) {
    const air = this.noise(length, 200, 1800)
    this.put(at, length, (t, i) => air[i] * Math.sin((Math.PI * t) / length) ** 2, {
      gain,
      send: 0.2,
    })
  }

  /** The echo: the send bus, delayed three eighths of a beat and crossed between the sides. */
  echo() {
    const lag = Math.round(BEAT * 0.75 * RATE)
    for (let k = 1; k <= 3; k++) {
      const g = 0.42 ** k
      const shift = lag * k
      for (let i = shift; i < this.n; i++) {
        const fromLeft = k % 2 ? this.sendRight : this.sendLeft
        const fromRight = k % 2 ? this.sendLeft : this.sendRight
        this.left[i] += fromLeft[i - shift] * g
        this.right[i] += fromRight[i - shift] * g
      }
    }
  }
}

/** Am, F, C, G: the bass root and the pad of each bar. */
const BARS = [
  { root: 33, pad: [57, 60, 64] },
  { root: 29, pad: [57, 60, 65] },
  { root: 36, pad: [55, 60, 64] },
  { root: 31, pad: [55, 59, 62] },
]
/** The bell line over the groove, one note per bar on the off beats. */
const LINE = [76, 72, 79, 74]

/** The bed: four bars that loop from the first frame until the close card, then a resolve. */
function bed(mix, total, closeAt) {
  const end = closeAt ?? total
  const bar = 4 * BEAT
  for (let at = 0, b = 0; at < end - 0.05; at += bar, b++) {
    const { root, pad } = BARS[b % BARS.length]
    mix.pad(at, pad, Math.min(bar + 0.3, end - at + 0.3), 0.035)
    for (const [beat, length, up] of [
      [0, 0.55, 0],
      [1.5, 0.25, 12],
      [2.5, 0.4, 0],
    ]) {
      if (at + beat * BEAT < end) mix.bass(at + beat * BEAT, root + 12 + up, length, 0.16)
    }
    for (let e = 0; e < 8; e++) {
      const t = at + e * (BEAT / 2)
      if (t >= end) break
      mix.tick(t, e % 2 ? 0.02 : 0.01, e % 2 ? 0.35 : -0.35, e % 2 ? 50 : 110)
      if (e === 0 || e === 4) mix.kick(t, e === 0 ? 0.42 : 0.3)
      if (e === 2 || e === 6) mix.rim(t, 0.09, 0.08)
      if (e === 3 || e === 7)
        mix.bell(t, LINE[(b + e) % LINE.length], 0.035, e === 3 ? -0.4 : 0.4, 0.5)
    }
  }
  if (closeAt !== undefined) {
    const ring = total - closeAt
    mix.kick(closeAt, 0.45)
    mix.bass(closeAt, 45, Math.max(0.6, ring), 0.2)
    mix.pad(closeAt, [57, 64, 69, 72], ring + 0.2, 0.04)
  }
}

/** Each cue's sound. */
function cue(mix, { at, kind, seconds }) {
  switch (kind) {
    case 'open':
      mix.kick(at, 0.5)
      mix.bell(at, 81, 0.1, 0, 1.2)
      mix.bell(at + BEAT / 2, 76, 0.06, -0.3, 1)
      return
    case 'cut':
      mix.rise(at, Math.min(0.45, at), 0.08)
      mix.kick(at, 0.22)
      return
    case 'move':
      mix.whoosh(at, seconds, 0.035)
      return
    case 'press':
      mix.rim(at, 0.14, 0.1)
      mix.tick(at, 0.05, 0.1, 40)
      return
    case 'key':
      mix.tick(at, 0.045 + 0.02 * mix.random(), (mix.random() - 0.5) * 0.3, 140)
      return
    case 'close':
      mix.rise(at, Math.min(0.5, at), 0.07)
      ;[69, 76, 81, 88].forEach((note, k) =>
        mix.bell(at + k * (BEAT / 4), note, 0.08, -0.45 + 0.3 * k, 1.6),
      )
      return
  }
}

/** The cues of a video, checked: each a known kind at a time inside the video. */
export function checkCues(cues, total) {
  if (!Array.isArray(cues) || cues.length === 0)
    throw new ScoreError('A score needs at least one cue')
  return cues.map((c, i) => {
    if (!c || !CUE_KINDS.includes(c.kind)) {
      throw new ScoreError(`Cue ${i + 1} has kind "${c?.kind}", not one of ${CUE_KINDS.join(', ')}`)
    }
    if (!(typeof c.at === 'number' && c.at >= 0 && c.at < total)) {
      throw new ScoreError(`Cue ${i + 1} (${c.kind}) is at ${c.at} s, outside the ${total} s video`)
    }
    if (c.kind === 'move' && !(typeof c.seconds === 'number' && c.seconds > 0)) {
      throw new ScoreError(`Cue ${i + 1} (move) needs a positive "seconds"`)
    }
    return c
  })
}

/**
 * The score of a `total`-second video as stereo samples: a sound for each cue and, when `bed` is
 * set, the music under them (a narrated video with its own score takes only the cues).
 */
export function synthesize({ total, cues, bed: withBed }) {
  if (!(typeof total === 'number' && total > 0 && total <= 600)) {
    throw new ScoreError(`A score lasts more than 0 and at most 600 s, not ${total}`)
  }
  const checked = checkCues(cues, total)
  const mix = new Mix(total, 1042)
  if (withBed) bed(mix, total, checked.find((c) => c.kind === 'close')?.at)
  for (const c of checked) cue(mix, c)
  mix.echo()
  let peak = 0
  for (let i = 0; i < mix.n; i++) {
    mix.left[i] = Math.tanh(1.5 * mix.left[i])
    mix.right[i] = Math.tanh(1.5 * mix.right[i])
    peak = Math.max(peak, Math.abs(mix.left[i]), Math.abs(mix.right[i]))
  }
  const scale = peak > 0 ? 0.85 / peak : 0
  const fade = Math.round(FADE_OUT * RATE)
  for (let i = 0; i < mix.n; i++) {
    const tail = i >= mix.n - fade ? (mix.n - i) / fade : 1
    mix.left[i] *= scale * tail
    mix.right[i] *= scale * tail
  }
  return { left: mix.left, right: mix.right }
}

/** Writes a score as a 16-bit stereo WAV file. */
export async function writeScore(file, options) {
  const { left, right } = synthesize(options)
  const data = Buffer.alloc(left.length * 4)
  for (let i = 0; i < left.length; i++) {
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, left[i])) * 32767), i * 4)
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, right[i])) * 32767), i * 4 + 2)
  }
  const head = Buffer.alloc(44)
  head.write('RIFF', 0)
  head.writeUInt32LE(36 + data.length, 4)
  head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(2, 22)
  head.writeUInt32LE(RATE, 24)
  head.writeUInt32LE(RATE * 4, 28)
  head.writeUInt16LE(4, 32)
  head.writeUInt16LE(16, 34)
  head.write('data', 36)
  head.writeUInt32LE(data.length, 40)
  await writeFile(file, Buffer.concat([head, data]))
}
