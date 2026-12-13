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
// One job runs at a time; a second call waits for the first.
import { execFile } from 'node:child_process'
import { copyFile, mkdir, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

import puppeteer from 'puppeteer-core'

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
/** Whether a group box holds the element with room to spare: a stray border line does not. */
const encloses = (g, b) =>
  g.x <= b.x + 1 &&
  g.y <= b.y + 1 &&
  g.x + g.w >= b.x + b.w - 1 &&
  g.y + g.h >= b.y + b.h - 1 &&
  g.h > b.h + 8

/** A box in CSS pixels as capture pixels. */
const scaled = (b, k) => ({ x: b.x * k, y: b.y * k, w: b.w * k, h: b.h * k })

// The page is captured down to this many phone screens, as one tall picture.
const MAX_SCREENS = 6
// The pixel size of each ratio folder, as the app's compositions declare it.
const SIZES = { '9x16': [1080, 1920], '1x1': [1080, 1080], '16x9': [1920, 1080] }
// No composition is longer than this, so a later time is a mistake.
const MAX_FRAME_SECONDS = 60
// A phone screen: 432 by 768 CSS pixels at 3x is a 1296 by 2304 image. The camera draws it at no
// more than its own pixels, so 3x keeps body text sharp when a scene frames one element of it.
const PHONE = { width: 432, height: 768, deviceScaleFactor: 3, isMobile: true, hasTouch: true }
// The elements of a screen the camera can frame, at most this many per screen.
const MAX_ELEMENTS = 60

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
    await page.setViewport(PHONE)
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
    // The page becomes one tall picture the camera scrolls through, so a bar fixed to the screen
    // stays at the top of the page instead of covering every part of it.
    const height = await page.evaluate((max) => {
      for (const el of document.querySelectorAll('body *')) {
        const position = getComputedStyle(el).position
        if (position === 'fixed') el.style.setProperty('position', 'absolute', 'important')
        if (position === 'sticky') el.style.setProperty('position', 'relative', 'important')
      }
      window.scrollTo(0, 0)
      return Math.min(document.documentElement.scrollHeight, max)
    }, screens * PHONE.height)
    await new Promise((r) => setTimeout(r, 500))
    // Every block of text wholly on the captured part of the page, with its box in page pixels; a
    // block inside another one is dropped, so the same words are not offered twice.
    const found = await page.evaluate(
      (max, bottom) => {
        const blocks = []
        for (const el of document.querySelectorAll(
          'h1,h2,h3,h4,p,li,button,a,label,blockquote,figcaption,td,th,[role=button]',
        )) {
          const text = (el.innerText ?? '').replace(/\s+/g, ' ').trim()
          const b = el.getBoundingClientRect()
          const top = b.top + window.scrollY
          const whole =
            top >= 0 && top + b.height <= bottom && b.left >= 0 && b.right <= window.innerWidth
          if (!whole || text.length < 2 || text.length > 220 || b.width < 24 || b.height < 12)
            continue
          const style = getComputedStyle(el)
          if (style.visibility === 'hidden' || Number(style.opacity) === 0) continue
          blocks.push({ el, text, box: { x: b.left, y: top, w: b.width, h: b.height } })
        }
        // The card or section a block belongs to: the nearest ancestor drawn as a box (a
        // background unlike the page's, or a border) that still fits in 70% of a screen.
        const pageBackground = getComputedStyle(document.body).backgroundColor
        const drawnAsBox = (el) => {
          const style = getComputedStyle(el)
          const background = style.backgroundColor
          const filled =
            background !== 'rgba(0, 0, 0, 0)' &&
            background !== 'transparent' &&
            background !== pageBackground
          return (
            filled || parseFloat(style.borderTopWidth) > 0 || parseFloat(style.borderLeftWidth) > 0
          )
        }
        const groupOf = (el) => {
          for (let up = el.parentElement; up && up !== document.body; up = up.parentElement) {
            const b = up.getBoundingClientRect()
            if (b.height > window.innerHeight * 0.7) return undefined
            if (drawnAsBox(up))
              return { x: b.left, y: b.top + window.scrollY, w: b.width, h: b.height }
          }
          return undefined
        }
        const seen = new Set()
        const kept = blocks.filter((b) => {
          // The outer block only: a card and the label inside it are one thing to frame.
          if (blocks.some((o) => o !== b && o.el.contains(b.el))) return false
          if (seen.has(b.text)) return false
          seen.add(b.text)
          return true
        })
        return {
          text: kept
            .map((b) => b.text)
            .join(' | ')
            .slice(0, 4000),
          elements: kept
            .slice(0, max)
            .map(({ el, text, box }) => ({ text, box, group: groupOf(el) })),
        }
      },
      MAX_ELEMENTS,
      height,
    )
    if (found.text.length < 20 || found.elements.length === 0) return { shots: [] }
    const file = 'shot-1.png'
    await page.screenshot({
      path: join(dir, file),
      clip: { x: 0, y: 0, width: PHONE.width, height },
      captureBeyondViewport: true,
    })
    const k = PHONE.deviceScaleFactor
    return {
      shots: [
        {
          ref: 'S1',
          file,
          text: found.text,
          width: PHONE.width * k,
          height: Math.round(height * k),
          elements: found.elements.map((e, i) => ({
            id: `S1.${i + 1}`,
            text: e.text.slice(0, 160),
            box: scaled(e.box, k),
            ...(e.group && encloses(e.group, e.box) ? { group: scaled(e.group, k) } : {}),
          })),
        },
      ],
    }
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
  const { size } = await stat(output)
  return {
    file: `${ratio}.mp4`,
    bytes: size,
    seconds: Math.round((Date.now() - started) / 100) / 10,
    checks: await validate(output, CHANNELS[ratio]),
  }
}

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

async function frame({ folder, ratio, at }) {
  const dir = folderOf(folder)
  if (!RATIOS.has(ratio)) throw new HttpError(400, `ratio must be one of ${[...RATIOS].join(', ')}`)
  const seconds = Number(at)
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > MAX_FRAME_SECONDS)
    throw new HttpError(400, `at must be a time from 0 to ${MAX_FRAME_SECONDS} seconds`)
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
    }, seconds)
    const file = `${ratio}-frame.png`
    await page.screenshot({ path: join(dir, file), type: 'png' })
    return { file }
  } finally {
    await browser.close()
  }
}

const routes = { '/shots': shots, '/render': render, '/frame': frame }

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
