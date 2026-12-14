// The soundtrack of a narrated video, mixed into the silent render with FFmpeg: each spoken line at
// its time, an optional score under them that ducks while a line plays, and the whole mix brought to
// -14 LUFS with peaks under -1 dBTP, the loudness the short-video feeds play at.
import { execFile } from 'node:child_process'
import { rename, unlink } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'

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

/** A file name inside the render folder, never a path out of it. */
function inside(dir, file) {
  if (typeof file !== 'string' || file !== basename(file) || file.startsWith('.')) {
    throw new SoundtrackError(`Sound file "${file}" must be a plain file name in the render folder`)
  }
  return join(dir, file)
}

/**
 * Mixes `soundtrack` ({ voice: [{ file, at }], music?: file }, files in `dir`) into `video` and
 * writes `output`. The video stream is copied, so the picture is the render's, frame for frame.
 */
export async function mixSoundtrack({ video, soundtrack, dir, output }) {
  const voice = soundtrack?.voice ?? []
  if (!Array.isArray(voice) || voice.length === 0) {
    throw new SoundtrackError('A soundtrack needs at least one spoken line')
  }
  const total = await durationOf(video)
  const inputs = ['-i', video]
  const parts = []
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
  const lines = voice.map((_, i) => `[v${i}]`).join('')
  parts.push(
    `${lines}amix=inputs=${voice.length}:normalize=0:duration=longest,loudnorm=I=${VOICE_LUFS}:TP=-2,aresample=48000,apad,atrim=0:${total}[voice]`,
  )
  let mixed = 'voice'
  if (soundtrack.music) {
    const m = voice.length + 1
    inputs.push('-stream_loop', '-1', '-i', inside(dir, soundtrack.music))
    const fadeAt = Math.max(0, total - MUSIC_FADE_OUT)
    parts.push(
      `[voice]asplit=2[say][key]`,
      `[${m}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${total},loudnorm=I=${SCORE_LUFS}:TP=-2,aresample=48000,afade=t=out:st=${fadeAt}:d=${MUSIC_FADE_OUT}[bed]`,
      `[bed][key]sidechaincompress=threshold=0.03:ratio=4:attack=30:release=600[ducked]`,
      `[say][ducked]amix=inputs=2:normalize=0:duration=first[both]`,
    )
    mixed = 'both'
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
