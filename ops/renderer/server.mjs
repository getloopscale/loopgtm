// The render service for short videos (module 18); ./Dockerfile says why it runs apart.
//
// It runs beside the app with its own memory limit, reachable only on the compose network, and
// works inside one folder shared with the app (VIDEOS_DIR). Two calls:
//   POST /shots  { folder, url, count }  phone sized screenshots of a page, section by section
//   POST /render { folder, ratio }       renders <folder>/<ratio>/index.html to <folder>/<ratio>.mp4
// One job runs at a time; a second call waits for the first.
import { execFile } from 'node:child_process'
import { copyFile, mkdir, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { join, resolve, sep } from 'node:path'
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
const MAX_SHOTS = 6
// A phone screen: 432 by 768 CSS pixels at 2.5x is a 1080 by 1920 image.
const PHONE = { width: 432, height: 768, deviceScaleFactor: 2.5, isMobile: true, hasTouch: true }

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
  const wanted = Math.min(Math.max(Number(count) || 4, 1), MAX_SHOTS)
  await mkdir(dir, { recursive: true })
  const browser = await puppeteer.launch({
    executablePath: await chromePath(),
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  })
  try {
    const page = await browser.newPage()
    await page.setViewport(PHONE)
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }])
    await page.goto(target.href, { waitUntil: 'networkidle2', timeout: 45_000 })
    const height = await page.evaluate(() => document.documentElement.scrollHeight)
    const taken = []
    const seen = new Set()
    for (let y = 0; y < height && taken.length < wanted; y += PHONE.height) {
      await page.evaluate((top) => window.scrollTo(0, top), y)
      // Sections that animate in on scroll need a moment to appear.
      await new Promise((r) => setTimeout(r, 900))
      const text = await page.evaluate(() => {
        const parts = []
        for (const el of document.querySelectorAll('h1,h2,h3,p,li,button,a,label')) {
          const box = el.getBoundingClientRect()
          if (box.bottom > 0 && box.top < window.innerHeight && el.innerText)
            parts.push(el.innerText.trim())
        }
        return [...new Set(parts)].join(' | ').slice(0, 600)
      })
      if (text.length < 20 || seen.has(text)) continue
      seen.add(text)
      const file = `shot-${taken.length + 1}.png`
      await page.screenshot({ path: join(dir, file) })
      taken.push({ ref: `S${taken.length + 1}`, file, text })
    }
    return { shots: taken }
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
  }
}

const routes = { '/shots': shots, '/render': render }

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
