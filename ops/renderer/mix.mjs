// The soundtrack of a narrated video, mixed into the silent render with FFmpeg: each spoken line at
// its time, an optional score under them that ducks while a line plays, and the whole mix brought to
// -14 LUFS with peaks under -1 dBTP, the loudness the short-video feeds play at.
import { execFile } from 'node:child_process'
import { rename } from 'node:fs/promises'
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
/** The score's level under the narration, before ducking. */
const MUSIC_GAIN = 0.35

/** A soundtrack the mix cannot place: a missing or misnamed file, or a line past the end. */
export class SoundtrackError extends Error {
  name = 'SoundtrackError'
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
    `${lines}amix=inputs=${voice.length}:normalize=0:duration=longest,apad,atrim=0:${total}[voice]`,
  )
  let mixed = '[voice]'
  if (soundtrack.music) {
    const m = voice.length + 1
    inputs.push('-stream_loop', '-1', '-i', inside(dir, soundtrack.music))
    const fadeAt = Math.max(0, total - MUSIC_FADE_OUT)
    parts.push(
      `[voice]asplit=2[say][key]`,
      `[${m}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${total},volume=${MUSIC_GAIN},afade=t=out:st=${fadeAt}:d=${MUSIC_FADE_OUT}[bed]`,
      `[bed][key]sidechaincompress=threshold=0.02:ratio=8:attack=20:release=400[ducked]`,
      `[say][ducked]amix=inputs=2:normalize=0:duration=first[both]`,
    )
    mixed = '[both]'
  }
  // loudnorm alone lets short loud syllables through (-1.2 dBFS on a real narration, against its
  // -1.5 target), so a limiter at 4x the sample rate, to see the peaks between samples, holds them
  // under with room for AAC.
  parts.push(
    `${mixed}loudnorm=I=-14:TP=-1.5:LRA=11,aresample=192000,alimiter=limit=${PEAK_LIMIT}:attack=1:release=50:level=disabled,aresample=48000[out]`,
  )
  const tmp = `${output}.mixing.mp4`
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
  await rename(tmp, output)
}
