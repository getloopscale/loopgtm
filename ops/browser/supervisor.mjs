// The bots' browser service: one Chrome at a time, each bot with a profile of its own, shown live
// through noVNC. The app is its only client, over the compose network.
//
//   GET    /sessions/current        the Chrome that is on, or { state: 'off' }
//   POST   /sessions                { botId, mode, profile? } turns on the bot's Chrome in a mode,
//                                    in its own profile or in the shared one it names
//   GET    /profiles/<name>/sign-in?site=x   whether the profile holds a live sign-in to the site
//   POST   /sessions/current/touch  counts as use, so the idle timer starts again
//   DELETE /sessions/current        turns the Chrome off
//
// Modes:
//   login  Chrome with no debugging port, and the screen takes keyboard and mouse. The owner signs
//          in here: Google refuses to sign in to a Chrome driven by automation.
//   agent  Chrome with the DevTools protocol on port CDP_PORT, for the app, and a screen that
//          only shows.
//
// Xvfb, x11vnc and websockify run for the life of the container; only Chrome comes and goes.
import { spawn } from 'node:child_process'
import { copyFile, mkdir, readdir, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createServer as createTcpServer, connect } from 'node:net'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { SIGN_IN_COOKIES, signedIn } from './sign-in.mjs'

const PORT = Number(process.env.PORT ?? 8091)
const PROFILES = process.env.PROFILES_DIR ?? '/profiles'
const IDLE_MS = Number(process.env.IDLE_MS ?? 15 * 60_000)
/** Where the app reaches Chrome's DevTools protocol. Chrome itself listens on loopback only. */
const CDP_PORT = Number(process.env.CDP_PORT ?? 9223)
const CHROME_CDP_PORT = 9222
const VNC_PORT = 5900
const WEB_PORT = Number(process.env.WEB_PORT ?? 6080)
const NOVNC_DIR = process.env.NOVNC_DIR ?? '/usr/share/novnc'
const SIZE = { width: 1280, height: 800 }
const BOT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const MODES = new Set(['login', 'agent'])
/** A shared profile, named after the account it holds: `x-acme`. Never a path. */
const PROFILE = /^[a-z0-9][a-z0-9-]{0,39}$/

class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message)
    this.status = status
    this.extra = extra
  }
}

const log = (msg, fields = {}) =>
  console.log(
    JSON.stringify({ level: 'info', msg, ...fields, timestamp: new Date().toISOString() }),
  )

/** Starts a long lived helper and stops the service when it dies, so Docker restarts it whole. */
function helper(name, command, args, env = {}) {
  const child = spawn(command, args, {
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, ...env },
  })
  child.on('exit', (code, signal) => {
    if (child.expectedExit) return
    console.error(
      JSON.stringify({ level: 'error', msg: 'browser.helper_died', helper: name, code, signal }),
    )
    process.exit(1)
  })
  return child
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function waitFor(what, check, timeoutMs) {
  const until = Date.now() + timeoutMs
  for (;;) {
    if (await check().catch(() => false)) return
    if (Date.now() > until) throw new HttpError(503, `${what} did not get ready in ${timeoutMs} ms`)
    await sleep(150)
  }
}

const portOpen = (port) =>
  new Promise((resolve) => {
    const socket = connect(port, '127.0.0.1')
    socket.once('connect', () => (socket.destroy(), resolve(true)))
    socket.once('error', () => resolve(false))
  })

/** Starts Xvfb and returns its display, once it accepts clients. */
async function startDisplay() {
  // A lock left by an earlier run of this container would make Xvfb refuse the display.
  await rm('/tmp/.X1-lock', { force: true })
  await rm('/tmp/.X11-unix/X1', { force: true })
  const xvfb = helper('xvfb', 'Xvfb', [
    ':1',
    '-screen',
    '0',
    `${SIZE.width}x${SIZE.height}x24`,
    '-nolisten',
    'tcp',
  ])
  await waitFor('Xvfb', async () => (await readdir('/tmp/.X11-unix')).includes('X1'), 10_000)
  return xvfb
}

let vnc
/** (Re)starts x11vnc: view only unless the owner holds the browser. */
async function startVnc(viewOnly) {
  if (vnc) {
    vnc.expectedExit = true
    vnc.kill('SIGTERM')
    await new Promise((r) => vnc.once('exit', r))
  }
  const args = [
    '-display',
    ':1',
    '-forever',
    '-shared',
    '-nopw',
    '-localhost',
    '-rfbport',
    String(VNC_PORT),
    '-quiet',
    '-noxdamage',
  ]
  if (viewOnly) args.push('-viewonly')
  vnc = helper('x11vnc', 'x11vnc', args)
  await waitFor('x11vnc', () => portOpen(VNC_PORT), 10_000)
}

/** Forwards CDP_PORT on every interface to Chrome's loopback port while a Chrome is in agent mode. */
function cdpForwarder() {
  return createTcpServer((client) => {
    if (current?.mode !== 'agent') return client.destroy()
    const upstream = connect(CHROME_CDP_PORT, '127.0.0.1')
    client.pipe(upstream).pipe(client)
    const close = () => (client.destroy(), upstream.destroy())
    client.on('error', close)
    upstream.on('error', close)
  })
}

/** @type {{ botId: string, mode: 'login'|'agent', chrome: import('node:child_process').ChildProcess, startedAt: string, lastUsedAt: number } | null} */
let current = null

function view() {
  if (!current) return { state: 'off' }
  return {
    state: 'on',
    botId: current.botId,
    mode: current.mode,
    startedAt: current.startedAt,
    lastUsedAt: new Date(current.lastUsedAt).toISOString(),
    ...(current.mode === 'agent' ? { cdpPort: CDP_PORT } : {}),
  }
}

async function stopChrome(reason) {
  if (!current) return
  const { chrome, botId } = current
  current = null
  chrome.expectedExit = true
  chrome.kill('SIGTERM')
  const exited = new Promise((r) => chrome.once('exit', r))
  if ((await Promise.race([exited.then(() => true), sleep(10_000).then(() => false)])) === false)
    chrome.kill('SIGKILL')
  log('browser.chrome_stopped', { botId, reason })
}

async function startChrome(botId, mode, profileName) {
  const profile = join(PROFILES, profileName ?? botId)
  await mkdir(profile, { recursive: true })
  // A new container has a new host name, and Chrome would take the profile as in use elsewhere.
  for (const lock of ['SingletonLock', 'SingletonSocket', 'SingletonCookie'])
    await rm(join(profile, lock), { force: true })
  await startVnc(mode === 'agent')
  const args = [
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=Translate',
    `--window-size=${SIZE.width},${SIZE.height}`,
    '--window-position=0,0',
    '--start-maximized',
  ]
  if (mode === 'agent') args.push(`--remote-debugging-port=${CHROME_CDP_PORT}`)
  // Taking over and giving back restart Chrome; the tabs the bot or the owner had come back.
  args.push('--restore-last-session')
  const chrome = spawn('google-chrome', args, {
    stdio: ['ignore', 'ignore', 'ignore'],
    env: { ...process.env, DISPLAY: ':1' },
  })
  const session = {
    botId,
    mode,
    chrome,
    startedAt: new Date().toISOString(),
    lastUsedAt: Date.now(),
  }
  chrome.on('exit', (code, signal) => {
    if (chrome.expectedExit) return
    log('browser.chrome_exited', { botId, mode, code, signal })
    if (current === session) current = null
  })
  current = session
  if (mode === 'agent') {
    await waitFor(
      'Chrome DevTools',
      async () => {
        const r = await fetch(`http://127.0.0.1:${CHROME_CDP_PORT}/json/version`)
        return r.ok
      },
      20_000,
    )
  } else {
    await sleep(1_500)
    if (current !== session) throw new HttpError(503, 'Chrome exited while starting')
  }
  log('browser.chrome_started', { botId, mode, profile: profileName ?? botId })
}

/**
 * Reads the sign-in cookies of a profile from a copy of its Cookies database, which Chrome keeps
 * locked while it runs. A profile never used has no database and holds no sign-in.
 */
async function profileSignedIn(name, site) {
  const source = join(PROFILES, name, 'Default', 'Cookies')
  const copy = join(tmpdir(), `cookies-${name}-${Date.now()}`)
  try {
    await copyFile(source, copy)
  } catch (e) {
    if (e.code === 'ENOENT') return false
    throw e
  }
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(copy, { readOnly: true })
  try {
    const cookie = SIGN_IN_COOKIES[site]
    db.exec('PRAGMA query_only = 1')
    const query = db.prepare('SELECT host_key, name, expires_utc FROM cookies WHERE name = ?')
    // Chrome's times pass 2^53, so they are read as BigInt to stay exact.
    query.setReadBigInts(true)
    const rows = query.all(cookie.name)
    return signedIn(rows, site)
  } finally {
    db.close()
    await rm(copy, { force: true })
  }
}

let busy = Promise.resolve()
/** One change at a time: a second call waits for the first to finish. */
const serial = (task) => {
  const next = busy.then(task, task)
  busy = next.catch(() => {})
  return next
}

async function body(req) {
  let raw = ''
  for await (const chunk of req) {
    raw += chunk
    if (raw.length > 4_096) throw new HttpError(413, 'body is larger than 4 KB')
  }
  try {
    return raw ? JSON.parse(raw) : {}
  } catch {
    throw new HttpError(400, 'body is not JSON')
  }
}

async function handle(req) {
  const url = new URL(req.url ?? '/', 'http://browser')
  if (url.pathname === '/health') return [200, { ok: true }]
  if (url.pathname === '/sessions/current' && req.method === 'GET') return [200, view()]
  if (url.pathname === '/sessions/current' && req.method === 'DELETE') {
    await serial(() => stopChrome('requested'))
    return [200, view()]
  }
  if (url.pathname === '/sessions/current/touch' && req.method === 'POST') {
    if (!current) throw new HttpError(409, 'no Chrome is on')
    current.lastUsedAt = Date.now()
    return [200, view()]
  }
  const signIn = /^\/profiles\/([^/]+)\/sign-in$/.exec(url.pathname)
  if (signIn && req.method === 'GET') {
    const name = decodeURIComponent(signIn[1])
    const site = url.searchParams.get('site') ?? ''
    if (!PROFILE.test(name) && !BOT_ID.test(name))
      throw new HttpError(400, 'the profile must be a profile name or a bot id')
    if (!Object.hasOwn(SIGN_IN_COOKIES, site))
      throw new HttpError(400, `site must be one of ${Object.keys(SIGN_IN_COOKIES).join(', ')}`)
    return [200, { signedIn: await profileSignedIn(name, site) }]
  }
  if (url.pathname === '/sessions' && req.method === 'POST') {
    const { botId, mode, profile } = await body(req)
    if (profile !== undefined && (typeof profile !== 'string' || !PROFILE.test(profile)))
      throw new HttpError(400, 'profile must be up to 40 lowercase letters, digits and dashes')
    if (typeof botId !== 'string' || !BOT_ID.test(botId))
      throw new HttpError(400, 'botId must be a bot id (uuid)')
    if (!MODES.has(mode)) throw new HttpError(400, "mode must be 'login' or 'agent'")
    return serial(async () => {
      if (current && current.botId !== botId)
        throw new HttpError(409, `the browser is in use by bot ${current.botId}`, {
          botId: current.botId,
        })
      if (current && current.mode === mode) {
        current.lastUsedAt = Date.now()
        return [200, view()]
      }
      await stopChrome(`switching to ${mode}`)
      await startChrome(botId, mode, profile)
      return [200, view()]
    })
  }
  throw new HttpError(404, `${req.method} ${url.pathname} is not a route of the browser service`)
}

await mkdir(PROFILES, { recursive: true })
await startDisplay()
await startVnc(true)
helper('websockify', 'websockify', ['--web', NOVNC_DIR, String(WEB_PORT), `localhost:${VNC_PORT}`])
cdpForwarder().listen(CDP_PORT, '0.0.0.0')

setInterval(() => {
  if (current && Date.now() - current.lastUsedAt > IDLE_MS) void serial(() => stopChrome('idle'))
}, 30_000).unref()

createServer((req, res) => {
  handle(req)
    .then(([status, payload]) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(payload))
    })
    .catch((e) => {
      const status = e instanceof HttpError ? e.status : 500
      if (status >= 500)
        console.error(
          JSON.stringify({
            level: 'error',
            msg: 'browser.request_failed',
            error: String(e?.stack ?? e),
          }),
        )
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({ error: e instanceof Error ? e.message : String(e), ...(e?.extra ?? {}) }),
      )
    })
}).listen(PORT, '0.0.0.0', () =>
  log('browser.ready', { port: PORT, webPort: WEB_PORT, cdpPort: CDP_PORT }),
)

for (const signal of ['SIGTERM', 'SIGINT'])
  process.on(signal, () => {
    void stopChrome('shutdown').finally(() => process.exit(0))
  })
