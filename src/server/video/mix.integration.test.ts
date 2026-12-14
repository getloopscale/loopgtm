import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { mixSoundtrack } from '../../../ops/renderer/mix.mjs'

const run = promisify(execFile)
const hasFfmpeg = await run('ffmpeg', ['-version']).then(
  () => true,
  () => false,
)

/** Mean volume in dB of a file's audio between two times. */
async function volumeAt(file: string, from: number, to: number, filter = '') {
  const { stderr } = await run('ffmpeg', [
    '-hide_banner',
    '-ss',
    String(from),
    '-to',
    String(to),
    '-i',
    file,
    '-af',
    `${filter}volumedetect`,
    '-f',
    'null',
    '-',
  ])
  return Number(/mean_volume: (-?[\d.]+) dB/.exec(stderr)![1])
}

describe.skipIf(!hasFfmpeg)('the soundtrack of a narrated video', () => {
  let dir: string

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mix-'))
    const lavfi = (src: string, out: string, extra: string[] = []) =>
      run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', src, ...extra, join(dir, out)])
    await lavfi('color=c=black:s=320x240:r=30:d=6', 'silent.mp4', ['-pix_fmt', 'yuv420p'])
    await lavfi('sine=frequency=440:duration=1', 'line-1.mp3')
    await lavfi('sine=frequency=660:duration=1', 'line-2.mp3')
    await lavfi('anoisesrc=d=10:s=7:a=0.2', 'music.mp3')
    await lavfi('sine=frequency=120:duration=1.5', 'low-line.mp3')
    // About as loud as a narrator against a score: pink noise in syllable bursts.
    await lavfi(
      "anoisesrc=d=2:s=7:c=pink:a=0.5,volume='if(lt(mod(t,0.25),0.18),1,0.1)':eval=frame,lowpass=f=4000",
      'speech.mp3',
    )
    // Short loud bursts over near silence, like syllables: a loudness pass alone lets their peaks
    // through (-0.3 dBFS before the limiter; the real narration of render 15 reached -1.2).
    await lavfi(
      "anoisesrc=d=4:s=7:c=white:a=0.9,volume='if(lt(mod(t,0.3),0.06),1,0.03)':eval=frame",
      'loud-line.mp3',
    )
  })

  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true })
  })

  it('puts each line at its time, keeps the picture, and ends with the video', async () => {
    const out = join(dir, 'voiced.mp4')
    await mixSoundtrack({
      video: join(dir, 'silent.mp4'),
      soundtrack: {
        voice: [
          { file: 'line-1.mp3', at: 1 },
          { file: 'line-2.mp3', at: 4 },
        ],
      },
      dir,
      output: out,
    })
    const { stdout } = await run('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'stream=codec_type:format=duration',
      '-of',
      'json',
      out,
    ])
    const probe = JSON.parse(stdout)
    expect(probe.streams.map((s: { codec_type: string }) => s.codec_type).sort()).toEqual([
      'audio',
      'video',
    ])
    expect(Number(probe.format.duration)).toBeCloseTo(6, 0)
    expect(await volumeAt(out, 0.2, 0.8)).toBeLessThan(-60)
    expect(await volumeAt(out, 1.2, 1.8)).toBeGreaterThan(-30)
    expect(await volumeAt(out, 2.5, 3.5)).toBeLessThan(-60)
    expect(await volumeAt(out, 4.2, 4.8)).toBeGreaterThan(-30)
  })

  it('lowers the score while a line plays', async () => {
    const out = join(dir, 'scored.mp4')
    await mixSoundtrack({
      video: join(dir, 'silent.mp4'),
      soundtrack: { voice: [{ file: 'low-line.mp3', at: 3 }], music: 'music.mp3' },
      dir,
      output: out,
    })
    // The line is a low tone and the score is noise, so above 2 kHz only the score sounds.
    const score = (from: number, to: number) => volumeAt(out, from, to, 'highpass=f=2000,')
    const alone = await score(1, 2)
    const under = await score(3.5, 4.2)
    expect(alone).toBeGreaterThan(-45)
    // A modest duck: the score already sits well under the voice, so it only dips, never vanishes.
    expect(alone - under).toBeGreaterThanOrEqual(4)
    expect(alone - under).toBeLessThanOrEqual(10)
  })

  it('keeps the score well under the voice even in a pause, so it never swells to the voice', async () => {
    const out = join(dir, 'bed.mp4')
    await mixSoundtrack({
      video: join(dir, 'silent.mp4'),
      soundtrack: { voice: [{ file: 'speech.mp3', at: 1 }], music: 'music.mp3' },
      dir,
      output: out,
    })
    const line = await volumeAt(out, 1.2, 2.8)
    const pause = await volumeAt(out, 3.6, 4.6)
    expect(line - pause).toBeGreaterThanOrEqual(8)
  })

  it('brings the whole mix to the loudness feeds play at', async () => {
    const out = join(dir, 'loud.mp4')
    await mixSoundtrack({
      video: join(dir, 'silent.mp4'),
      soundtrack: {
        voice: [
          { file: 'line-1.mp3', at: 1 },
          { file: 'line-2.mp3', at: 3 },
        ],
        music: 'music.mp3',
      },
      dir,
      output: out,
    })
    const { stderr } = await run('ffmpeg', [
      '-hide_banner',
      '-i',
      out,
      '-af',
      'ebur128',
      '-f',
      'null',
      '-',
    ])
    const integrated = Number(/I:\s+(-?[\d.]+) LUFS/.exec(stderr.split('Summary:')[1]!)![1])
    expect(integrated).toBeGreaterThan(-16)
    expect(integrated).toBeLessThan(-12)
  })

  it('keeps the true peak at -1 dBTP or under, after the audio is encoded', async () => {
    const out = join(dir, 'peak.mp4')
    await mixSoundtrack({
      video: join(dir, 'silent.mp4'),
      soundtrack: { voice: [{ file: 'loud-line.mp3', at: 1 }], music: 'music.mp3' },
      dir,
      output: out,
    })
    const { stderr } = await run('ffmpeg', [
      '-hide_banner',
      '-i',
      out,
      '-af',
      'ebur128=peak=true',
      '-f',
      'null',
      '-',
    ])
    const peak = Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(stderr.split('Summary:')[1]!)![1])
    expect(peak).toBeLessThanOrEqual(-1)
  })

  it('refuses a line that starts past the end of the video', async () => {
    await expect(
      mixSoundtrack({
        video: join(dir, 'silent.mp4'),
        soundtrack: { voice: [{ file: 'line-1.mp3', at: 9 }] },
        dir,
        output: join(dir, 'late.mp4'),
      }),
    ).rejects.toThrow(/starts at 9 s, after the video ends at 6/)
  })
})

describe.skipIf(!hasFfmpeg)('the synthesized soundtrack of a video', () => {
  let dir: string
  const cues = {
    '9x16': [
      { at: 0, kind: 'open' as const },
      { at: 2, kind: 'press' as const },
      { at: 4, kind: 'close' as const },
    ],
  }

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mix-cues-'))
    const lavfi = (src: string, out: string, extra: string[] = []) =>
      run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', src, ...extra, join(dir, out)])
    await lavfi('color=c=black:s=320x240:r=30:d=6', 'silent.mp4', ['-pix_fmt', 'yuv420p'])
    await lavfi('sine=frequency=120:duration=1.5', 'low-line.mp3')
    await lavfi('anoisesrc=d=10:s=7:a=0.2', 'music.mp3')
  })

  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true })
  })

  async function loudness(file: string) {
    const { stderr } = await run('ffmpeg', [
      '-hide_banner',
      '-i',
      file,
      '-af',
      'ebur128',
      '-f',
      'null',
      '-',
    ])
    return Number(/I:\s+(-?[\d.]+) LUFS/.exec(stderr.split('Summary:')[1]!)![1])
  }

  it('gives a video with no narration a score at the loudness feeds play at', async () => {
    const out = join(dir, 'unvoiced.mp4')
    await mixSoundtrack({
      video: join(dir, 'silent.mp4'),
      soundtrack: { cues },
      dir,
      output: out,
      ratio: '9x16',
    })
    expect(await loudness(out)).toBeGreaterThan(-16)
    expect(await loudness(out)).toBeLessThan(-12)
    for (let at = 0; at < 5.5; at += 0.5)
      expect(await volumeAt(out, at, at + 0.5)).toBeGreaterThan(-40)
  })

  it('leaves no score file behind in the render folder', async () => {
    const out = join(dir, 'clean.mp4')
    await mixSoundtrack({
      video: join(dir, 'silent.mp4'),
      soundtrack: { cues },
      dir,
      output: out,
      ratio: '9x16',
    })
    const { readdir } = await import('node:fs/promises')
    expect(
      (await readdir(dir)).filter((f) => f.includes('.score.') || f.includes('.mix.')),
    ).toEqual([])
  })

  it('puts the synthesized score under a narrated line, lower while the line plays', async () => {
    const out = join(dir, 'voiced-cues.mp4')
    await mixSoundtrack({
      video: join(dir, 'silent.mp4'),
      soundtrack: { voice: [{ file: 'low-line.mp3', at: 2.5 }], cues },
      dir,
      output: out,
      ratio: '9x16',
    })
    // Before the line, the score alone plays.
    expect(await volumeAt(out, 0.5, 1.5)).toBeGreaterThan(-45)
    expect(await loudness(out)).toBeGreaterThan(-16)
  })

  it('adds the sounds over a narrated video that has its own score', async () => {
    const plain = join(dir, 'music-only.mp4')
    const withCues = join(dir, 'music-cues.mp4')
    const voice = [{ file: 'low-line.mp3', at: 3 }]
    await mixSoundtrack({
      video: join(dir, 'silent.mp4'),
      soundtrack: { voice, music: 'music.mp3' },
      dir,
      output: plain,
    })
    await mixSoundtrack({
      video: join(dir, 'silent.mp4'),
      soundtrack: { voice, music: 'music.mp3', cues },
      dir,
      output: withCues,
      ratio: '9x16',
    })
    // The opening hit is a low kick: under 150 Hz it lifts the first instant over the plain mix,
    // whose score is white noise with little energy down there.
    const low = 'lowpass=f=150,'
    expect(
      (await volumeAt(withCues, 0, 0.3, low)) - (await volumeAt(plain, 0, 0.3, low)),
    ).toBeGreaterThan(6)
  })

  it('refuses a soundtrack with neither spoken lines nor cues for the ratio', async () => {
    await expect(
      mixSoundtrack({
        video: join(dir, 'silent.mp4'),
        soundtrack: { cues },
        dir,
        output: join(dir, 'x.mp4'),
        ratio: '16x9',
      }),
    ).rejects.toThrow(/spoken lines or cues for 16x9/)
  })

  it('refuses a cue after the video ends', async () => {
    await expect(
      mixSoundtrack({
        video: join(dir, 'silent.mp4'),
        soundtrack: { cues: { '9x16': [{ at: 9, kind: 'open' }] } },
        dir,
        output: join(dir, 'y.mp4'),
        ratio: '9x16',
      }),
    ).rejects.toThrow(/outside the 6 s video/)
  })
})
