// The soundtrack of a video, mixed into the silent render with FFmpeg: each spoken line at its time
// when it is narrated, a score under them that ducks while a line plays, the synthesized sounds of
// what happens on screen, and the whole mix brought to -14 LUFS with peaks under -1 dBTP, the
// loudness the short-video feeds play at. A video with no narration gets the synthesized score.
import { execFile } from 'node:child_process'
import { rename, rm, unlink } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'

import { ScoreError, writeScore } from './score.mjs'

const run = promisify(execFile)

/** Seconds the score fades out over at the end of the video. */
const MUSIC_FADE_OUT = 1.5
/**
 * The limiter's ceiling as a linear level: -3 dBFS. AAC adds up to 1.6 dB on short loud bursts,
 * so the encoded file stays under -1 dBTP, the ceiling the feeds ask for.
 */
const PEAK_LIMIT = 0.7
/**
 * The voice and the score are each brought to their own loudness before they meet, whatever level
 * ElevenLabs gave them, so the score sits 11 LU under the voice even in a pause. With a fixed gain
 * the score of the first narrated render swelled to the voice's level between lines (-13 to -16 dB
 * against -15 to -20 under the voice), which read as pumping. Under a line it ducks a few dB more.
 */
const VOICE_LUFS = -16
const SCORE_LUFS = -27
/** The sounds of a narrated video with its own score: under the voice, over the score. */
const EFFECTS_UNDER_VOICE_LUFS = -24

/** A soundtrack the mix cannot place: a missing or misnamed file, or a line past the end. */
export class SoundtrackError extends Error {
  name = 'SoundtrackError'
}

/** The integrated loudness of the short-video feeds, in LUFS. */
const TARGET_LUFS = -14

/** A file's integrated loudness (EBU R128), in LUFS. */
async function integratedLoudness(file) {
  const { stderr } = await run(
    'ffmpeg',
    ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128', '-f', 'null', '-'],
    {
      maxBuffer: 8 << 20,
    },
  )
  const summary = stderr.split('Summary:')[1] ?? ''
  const found = /I:\s+(-?[\d.]+) LUFS/.exec(summary)
  if (!found)
    throw new SoundtrackError(`Could not measure the loudness of the mix: ${stderr.slice(-300)}`)
  const lufs = Number(found[1])
  if (!Number.isFinite(lufs) || lufs < -70) throw new SoundtrackError('The mix is silent')
  return lufs
}

async function durationOf(file) {
  const { stdout } = await run('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'csv=p=0',
    file,
  ])
  return Number(stdout.trim())
}

/** How many inputs an FFmpeg argument list opens. */
const countInputs = (args) => args.filter((a) => a === '-i').length

/** A file name inside the render folder, never a path out of it. */
function inside(dir, file) {
  if (typeof file !== 'string' || file !== basename(file) || file.startsWith('.')) {
    throw new SoundtrackError(`Sound file "${file}" must be a plain file name in the render folder`)
  }
  return join(dir, file)
}

/**
 * Mixes `soundtrack` ({ voice?: [{ file, at }], music?: file, cues?: { [ratio]: Cue[] } }, files in
 * `dir`) into the `ratio` render `video` and writes `output`. The cues of the ratio are synthesized
 * into a score: with the music under them when the soundtrack has no music file, alone otherwise.
 * The video stream is copied, so the picture is the render's, frame for frame.
 */
export async function mixSoundtrack({ video, soundtrack, dir, output, ratio }) {
  const voice = soundtrack?.voice ?? []
  if (!Array.isArray(voice)) throw new SoundtrackError('"voice" must be a list of spoken lines')
  const cues = soundtrack?.cues?.[ratio]
  if (voice.length === 0 && !cues) {
    throw new SoundtrackError(`A soundtrack needs spoken lines or cues for ${ratio}`)
  }
  if (voice.length === 0 && soundtrack.music) {
    throw new SoundtrackError('A score file plays under spoken lines; this soundtrack has none')
  }
  const total = await durationOf(video)
  const inputs = ['-i', video]
  const parts = []
  const made = []
  try {
    return await mix()
  } finally {
    for (const file of made) await rm(file, { force: true })
  }

  async function mix() {
    voice.forEach((line, i) => {
      if (!(typeof line.at === 'number' && line.at >= 0 && line.at < total)) {
        throw new SoundtrackError(
          `Line ${i + 1} starts at ${line.at} s, after the video ends at ${Math.round(total * 10) / 10} s`,
        )
      }
      inputs.push('-i', inside(dir, line.file))
      const ms = Math.round(line.at * 1000)
      parts.push(
        `[${i + 1}:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${ms}:all=1[v${i}]`,
      )
    })
    // The synthesized score of the ratio: the music and the sounds when the soundtrack brings no
    // music of its own, only the sounds otherwise. Its level is measured, then set by one gain.
    let synth
    if (cues) {
      const file = `${output}.score.wav`
      made.push(file)
      try {
        await writeScore(file, { total, cues, bed: !soundtrack.music })
      } catch (error) {
        if (error instanceof ScoreError) throw new SoundtrackError(error.message)
        throw error
      }
      inputs.push('-i', file)
      synth = { input: countInputs(inputs) - 1, level: await integratedLoudness(file) }
    }
    const synthAt = (lufs) =>
      `[${synth.input}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${(lufs - synth.level).toFixed(2)}dB`

    let mixed
    if (voice.length === 0) {
      // No narration: the synthesized score is the soundtrack; the second pass sets its loudness.
      parts.push(`${synthAt(synth.level)},atrim=0:${total}[score]`)
      mixed = 'score'
    } else {
      const lines = voice.map((_, i) => `[v${i}]`).join('')
      parts.push(
        `${lines}amix=inputs=${voice.length}:normalize=0:duration=longest,loudnorm=I=${VOICE_LUFS}:TP=-2,aresample=48000,apad,atrim=0:${total}[voice]`,
      )
      mixed = 'voice'
      let bed
      if (soundtrack.music) {
        const m = countInputs(inputs)
        inputs.push('-stream_loop', '-1', '-i', inside(dir, soundtrack.music))
        const fadeAt = Math.max(0, total - MUSIC_FADE_OUT)
        parts.push(
          `[${m}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${total},loudnorm=I=${SCORE_LUFS}:TP=-2,aresample=48000,afade=t=out:st=${fadeAt}:d=${MUSIC_FADE_OUT}[bed]`,
        )
        bed = 'bed'
      } else if (synth) {
        parts.push(`${synthAt(SCORE_LUFS)},apad,atrim=0:${total}[bed]`)
        bed = 'bed'
      }
      if (bed) {
        parts.push(
          `[voice]asplit=2[say][key]`,
          `[bed][key]sidechaincompress=threshold=0.03:ratio=4:attack=30:release=600[ducked]`,
          `[say][ducked]amix=inputs=2:normalize=0:duration=first[both]`,
        )
        mixed = 'both'
      }
      if (synth && soundtrack.music) {
        parts.push(
          `${synthAt(EFFECTS_UNDER_VOICE_LUFS)},apad,atrim=0:${total}[sounds]`,
          `[${mixed}][sounds]amix=inputs=2:normalize=0:duration=first[all]`,
        )
        mixed = 'all'
      }
    }
    // First pass: the mix alone, as a WAV beside the output, so its loudness can be measured.
    const raw = `${output}.mix.wav`
    await run(
      'ffmpeg',
      [
        '-v',
        'error',
        '-y',
        ...inputs,
        '-filter_complex',
        parts.join(';'),
        '-map',
        `[${mixed}]`,
        '-t',
        String(total),
        raw,
      ],
      {
        timeout: 300_000,
        maxBuffer: 8 << 20,
      },
    )
    // Second pass: one gain to the target, measured on the whole mix, then a limiter at 4x the sample
    // rate (to see the peaks between samples) for the peaks the gain pushes up. A single loudnorm pass
    // missed its target by a decibel or more on short mixes, and let syllables through to -1.2 dBFS.
    const gain = TARGET_LUFS - (await integratedLoudness(raw))
    const tmp = `${output}.mixing.mp4`
    try {
      await run(
        'ffmpeg',
        [
          '-v',
          'error',
          '-y',
          '-i',
          video,
          '-i',
          raw,
          '-filter_complex',
          `[1:a]volume=${gain.toFixed(2)}dB,aresample=192000,alimiter=limit=${PEAK_LIMIT}:attack=1:release=50:level=disabled,aresample=48000[out]`,
          '-map',
          '0:v',
          '-map',
          '[out]',
          '-c:v',
          'copy',
          '-c:a',
          'aac',
          '-b:a',
          '160k',
          '-t',
          String(total),
          '-movflags',
          '+faststart',
          tmp,
        ],
        { timeout: 300_000, maxBuffer: 8 << 20 },
      )
    } finally {
      await unlink(raw)
    }
    await rename(tmp, output)
  }
}
