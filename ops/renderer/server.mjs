// The render service for short videos (module 18); ./Dockerfile says why it runs apart.
//
// It runs beside the app with its own memory limit, reachable only on the compose network, and
// works inside one folder shared with the app (VIDEOS_DIR). Two calls:
//   POST /shots  { folder, url, count }  a page at phone size, down to `count` screens, as one
//                                        tall capture with the boxes of its blocks of text
//   POST /render { folder, ratio }       renders <folder>/<ratio>/index.html to <folder>/<ratio>.mp4
//                                        and checks the file for its feed (validate_demo.py)
//   POST /frame  { folder, ratio, at }   one still of <folder>/<ratio>/index.html at `at` seconds,
//                                        written to <folder>/<ratio>-frame.png (brand previews)
//   POST /stills { folder, ratio, ats }  stills of <folder>/<ratio>/index.html at each time in `ats`,
//                                        written to <folder>/<ratio>-still-<n>.jpg (the video agent's
//                                        review before the full render)
// One job runs at a time; a second call waits for the first.
import { execFile } from 'node:child_process'
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

import puppeteer from 'puppeteer-core'

import { MAX_ELEMENTS, PHONE, collectPage, flattenPage, toShot } from './collect.mjs'
import { SoundtrackError, mixSoundtrack } from './mix.mjs'

const run = promisify(execFile)
const require = createRequire(import.meta.url)
const ROOT = resolve(process.env.VIDEOS_DIR ?? '/videos')
const PORT = Number(process.env.PORT ?? 8090)
const RATIOS = new Set(['9x16', '1x1', '16x9'])
// The CLI installed with this package, at the version package-lock.json pins.
const HF = join(import.meta.dirname, 'node_modules', '.bin', 'hyperframes')
const quiet = {
  ...process.env,
  HYPERFRAMES_TELEMETRY: '0',
  DO_NOT_TRACK: '1',
  HYPERFRAMES_SKIP_SKILLS: '1',
  CI: '1',
}
// The page is captured down to this many phone screens, as one tall picture.
const MAX_SCREENS = 6
// The pixel size of each ratio folder, as the app's compositions declare it.
const SIZES = { '9x16': [1080, 1920], '1x1': [1080, 1080], '16x9': [1920, 1080] }
// No composition is longer than this, so a later time is a mistake.
const MAX_FRAME_SECONDS = 60
// A review takes one still per part of a video: a hook, up to eight scenes and a close.
const MAX_STILLS = 12
// The camera draws a capture at no more than its own pixels, so 3x keeps body text sharp when a
// scene frames one element of it.
const VIEWPORT = { ...PHONE, isMobile: true, hasTouch: true }

/** A folder name the app chose, kept inside ROOT. */
function folderOf(name) {
  if (typeof name !== 'string' || !/^[0-9a-f-]{36}$/.test(name))
    throw new HttpError(400, 'folder must be a video id')
  const dir = resolve(ROOT, name)
  if (!dir.startsWith(ROOT + sep))
    throw new HttpError(400, 'folder is outside the videos directory')
  return dir
}

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

let queue = Promise.resolve()
const oneAtATime = (task) => {
  const next = queue.then(task, task)
  queue = next.catch(() => {})
  return next
}

async function chromePath() {
  const { stdout } = await run(HF, ['browser', 'path'], { env: quiet })
  return stdout.trim().split('\n').at(-1)
}

async function shots({ folder, url, count }) {
  const dir = folderOf(folder)
  const target = new URL(url)
  if (target.protocol !== 'https:' && target.protocol !== 'http:')
    throw new HttpError(400, 'url must be http or https')
  const screens = Math.min(Math.max(Number(count) || 4, 1), MAX_SCREENS)
  await mkdir(dir, { recursive: true })
  const browser = await puppeteer.launch({
    executablePath: await chromePath(),
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  })
  try {
    const page = await browser.newPage()
    await page.setViewport(VIEWPORT)
    // Reduced motion stops rotating headlines and reveal effects on sites that honour it, so the
    // capture shows text at rest (the second render froze mid rotation on another brand's name).
    await page.emulateMediaFeatures([
      { name: 'prefers-color-scheme', value: 'dark' },
      { name: 'prefers-reduced-motion', value: 'reduce' },
    ])
    await page.goto(target.href, { waitUntil: 'networkidle2', timeout: 45_000 })
    // Scroll through once, so sections that load or animate in on scroll are there.
    for (let i = 1; i < screens; i++) {
      await page.evaluate((top) => window.scrollTo(0, top), i * PHONE.height)
      await new Promise((r) => setTimeout(r, 700))
    }
    const height = await page.evaluate(flattenPage, { max: screens * PHONE.height })
    await new Promise((r) => setTimeout(r, 500))
    const found = await page.evaluate(collectPage, { max: MAX_ELEMENTS, bottom: height })
    const file = 'shot-1.png'
    const shot = toShot(found, { ref: 'S1', file, height })
    if (!shot) return { shots: [] }
    await page.screenshot({
      path: join(dir, file),
      clip: { x: 0, y: 0, width: PHONE.width, height },
      captureBeyondViewport: true,
    })
    return { shots: [shot] }
  } finally {
    await browser.close()
  }
}

async function render({ folder, ratio }) {
  const dir = folderOf(folder)
  if (!RATIOS.has(ratio)) throw new HttpError(400, `ratio must be one of ${[...RATIOS].join(', ')}`)
  const project = join(dir, ratio)
  await stat(join(project, 'index.html')).catch(() => {
    throw new HttpError(404, `${ratio}/index.html is missing`)
  })
  await copyFile(require.resolve('gsap/dist/gsap.min.js'), join(project, 'gsap.min.js'))
  await writeFile(join(project, 'hyperframes.json'), JSON.stringify({ media: { autoProxy: true } }))
  await writeFile(join(project, 'meta.json'), JSON.stringify({ id: folder, name: folder }))
  const output = join(dir, `${ratio}.mp4`)
  const started = Date.now()
  try {
    await run(HF, ['render', '--output', output], {
      cwd: project,
      env: quiet,
      timeout: 600_000,
      maxBuffer: 8 << 20,
    })
  } catch (error) {
    const tail = `${error.stdout ?? ''}${error.stderr ?? ''}`
      .trim()
      .split('\n')
      .slice(-12)
      .join('\n')
    throw new HttpError(500, `hyperframes render failed: ${tail || error.message}`)
  }
  // The soundtrack is in the folder: the spoken lines and score of a narrated video, the same for
  // every ratio, and the cues of each ratio, synthesized into its score.
  const soundtrack = await readFile(join(dir, SOUNDTRACK), 'utf8').then(JSON.parse, (error) => {
    if (error.code === 'ENOENT') return undefined
    throw new HttpError(400, `${SOUNDTRACK} is not valid JSON: ${error.message}`)
  })
  if (soundtrack) {
    try {
      await mixSoundtrack({ video: output, soundtrack, dir, output, ratio })
    } catch (error) {
      if (error instanceof SoundtrackError) throw new HttpError(400, error.message)
      throw new HttpError(500, `mixing the soundtrack failed: ${error.stderr || error.message}`)
    }
  }
  const { size } = await stat(output)
  return {
    file: `${ratio}.mp4`,
    bytes: size,
    seconds: Math.round((Date.now() - started) / 100) / 10,
    checks: await validate(output, CHANNELS[ratio]),
  }
}

/** The soundtrack of a video, beside its ratio folders. */
const SOUNDTRACK = 'soundtrack.json'

// The feed each ratio is made for, as validate_demo.py names it.
const CHANNELS = { '9x16': 'feed', '1x1': 'feed', '16x9': 'feed-landscape' }

/**
 * The checks of validate_demo.py on a rendered file: format, duration, size, flashes, black
 * holds, legibility at the size a phone shows it and, for 9:16, text under the feed's buttons.
 * Exit 1 is a file that failed a check, which the app turns into a failed video; exit 2 is the
 * check itself unable to run, which is an error here.
 */
async function validate(file, channel) {
  const script = join(import.meta.dirname, 'validate_demo.py')
  try {
    const { stdout } = await run('python3', [script, file, '--channel', channel, '--json'], {
      timeout: 300_000,
      maxBuffer: 4 << 20,
    })
    return JSON.parse(stdout).checks
  } catch (error) {
    if (error.code === 1 && error.stdout) return JSON.parse(error.stdout).checks
    throw new HttpError(
      500,
      `validate_demo.py could not check ${file}: ${error.stderr || error.message}`,
    )
  }
}

/** A time a still is taken at, or a 400 naming what is wrong with it. */
function stillTime(at) {
  const seconds = Number(at)
  if (
    typeof at === 'boolean' ||
    at === null ||
    !Number.isFinite(seconds) ||
    seconds < 0 ||
    seconds > MAX_FRAME_SECONDS
  )
    throw new HttpError(400, `at must be a time from 0 to ${MAX_FRAME_SECONDS} seconds`)
  return seconds
}

/**
 * Opens <dir>/<ratio>/index.html in a plain page once, seeks its timeline to each time and calls
 * `shoot(page, i)` there.
 */
async function atTimes(dir, ratio, times, shoot) {
  if (!RATIOS.has(ratio)) throw new HttpError(400, `ratio must be one of ${[...RATIOS].join(', ')}`)
  const project = join(dir, ratio)
  const index = join(project, 'index.html')
  await stat(index).catch(() => {
    throw new HttpError(404, `${ratio}/index.html is missing`)
  })
  await copyFile(require.resolve('gsap/dist/gsap.min.js'), join(project, 'gsap.min.js'))
  const [width, height] = SIZES[ratio]
  const browser = await puppeteer.launch({
    executablePath: await chromePath(),
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--allow-file-access-from-files'],
  })
  try {
    const page = await browser.newPage()
    await page.setViewport({ width, height, deviceScaleFactor: 1 })
    // HyperFrames gives a composition this registry; a plain page has to have it before the script runs.
    await page.evaluateOnNewDocument(() => {
      window.__timelines = {}
    })
    await page.goto(pathToFileURL(index).href, { waitUntil: 'load', timeout: 30_000 })
    await page.evaluate(() => document.fonts.ready)
    for (const [i, t] of times.entries()) {
      await page.evaluate((t) => {
        const timeline = window.__timelines.main
        if (!timeline) throw new Error('the composition registered no main timeline')
        // HyperFrames shows a clip only inside its time window; a plain page has to do it here.
        for (const el of document.querySelectorAll('.clip[data-start]')) {
          const start = Number(el.dataset.start)
          const end = start + Number(el.dataset.duration)
          el.style.visibility = t >= start && t < end ? 'visible' : 'hidden'
        }
        timeline.seek(t, false)
      }, t)
      await shoot(page, i)
    }
  } finally {
    await browser.close()
  }
}

async function frame({ folder, ratio, at }) {
  const dir = folderOf(folder)
  const seconds = stillTime(at)
  const file = `${ratio}-frame.png`
  await atTimes(dir, ratio, [seconds], (page) =>
    page.screenshot({ path: join(dir, file), type: 'png' }),
  )
  return { file }
}

async function stills({ folder, ratio, ats }) {
  const dir = folderOf(folder)
  if (!Array.isArray(ats) || ats.length === 0 || ats.length > MAX_STILLS)
    throw new HttpError(400, `ats must list 1 to ${MAX_STILLS} times`)
  const times = ats.map(stillTime)
  const files = times.map((_, i) => `${ratio}-still-${i + 1}.jpg`)
  // JPEG keeps a phone-sized still small enough to send to a model; the review reads, not prints.
  await atTimes(dir, ratio, times, (page, i) =>
    page.screenshot({ path: join(dir, files[i]), type: 'jpeg', quality: 80 }),
  )
  return { files }
}

const routes = { '/shots': shots, '/render': render, '/frame': frame, '/stills': stills }

createServer(async (req, res) => {
  const send = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  if (req.method === 'GET' && req.url === '/health') return send(200, { ok: true })
  const handler = routes[req.url ?? '']
  if (req.method !== 'POST' || !handler) return send(404, { error: 'not_found' })
  try {
    let raw = ''
    for await (const chunk of req) {
      raw += chunk
      if (raw.length > 64_000) throw new HttpError(413, 'body too large')
    }
    const body = JSON.parse(raw || '{}')
    send(200, await oneAtATime(() => handler(body)))
  } catch (error) {
    send(error instanceof HttpError ? error.status : 500, { error: error.message })
  }
}).listen(PORT, '0.0.0.0', () => console.log(`renderer listening on ${PORT}, videos in ${ROOT}`))
