/**
 * The browser tools against a real browser service (ops/browser). Start one and point the test at it:
 *   docker compose up -d browser
 *   LOOPGTM_BROWSER_URL=http://127.0.0.1:54332 LOOPGTM_BROWSER_CDP_URL=http://127.0.0.1:54334 \
 *     npx vitest run src/server/bots/browser-tools.integration.test.ts
 */
import { randomUUID } from 'node:crypto'

import { chromium } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { browserConfig, browserService } from '../browser/service'
import { browserTools, frontTargetId, isTab } from './browser-tools'

const config = browserConfig()
// A new bot each run: Chrome brings back the tabs a profile had, and these tests read the one in front.
const BOT = { id: randomUUID(), name: 'Tester', handle: 'tester' }

const PAGE = `<title>Directory sign up</title>
<h1>Submit your product</h1>
<form>
  <label>Email <input name="email"></label>
  <label>Password <input type="password" name="password"></label>
  <button>Sign in</button>
</form>`

describe.skipIf(!config)('the browser tools on a real Chrome', { timeout: 60_000 }, () => {
  const service = config ? browserService(config) : null!
  const built = browserTools(BOT, {
    service,
    askDestination: null,
    outbox: { send: async () => undefined },
    computerLink: 'http://localhost:3000/bots?bot=tester&tab=computer',
  })
  const run = (name: string, input: Record<string, unknown>) =>
    built.find((t) => t.name === name)!.handler(input) as Promise<string>

  /** Puts the test page in the bot's Chrome, the way browser_open would put a site. */
  async function showTestPage(password = '') {
    const browser = await chromium.connectOverCDP(await service.cdpEndpoint())
    const page = browser
      .contexts()[0]!
      .pages()
      .find((p) => isTab(p.url()))!
    await page.goto(`data:text/html,${encodeURIComponent(PAGE)}`)
    if (password) await page.getByLabel('Password').fill(password)
    await browser.close()
  }

  beforeAll(async () => {
    await service.stop()
    await run('browser_start', { goal: 'test the browser tools' })
  }, 60_000)

  afterAll(async () => {
    await service.stop()
  })

  it('reads the title and the outline of the page with refs to act on', async () => {
    await showTestPage()

    const read = await run('browser_read', {})

    expect(read).toContain('Title: Directory sign up')
    expect(read).toMatch(/heading "Submit your product" .*\[ref=[a-z0-9]+\]/)
  })

  it('hides the value of a password field the owner typed', async () => {
    await showTestPage('hunter2-secret')

    const read = await run('browser_read', {})

    expect(read).not.toContain('hunter2-secret')
    expect(read).toMatch(/textbox "Password" .*: \[hidden\]/)
  })

  it('refuses to type into a password field, which stays empty', async () => {
    await showTestPage()
    const ref = /textbox "Password" \[ref=([a-z0-9]+)\]/.exec(await run('browser_read', {}))![1]

    const said = await run('browser_type', { ref, text: 'typed-by-the-model' })
    const after = await run('browser_read', {})

    expect(said).toContain('That is a password field')
    expect(after).not.toContain('typed-by-the-model')
  })

  it('types into a plain field it read', async () => {
    await showTestPage()
    const ref = /textbox "Email" \[ref=([a-z0-9]+)\]/.exec(await run('browser_read', {}))![1]

    await run('browser_type', { ref, text: 'bot@example.com' })

    expect(await run('browser_read', {})).toMatch(/textbox "Email" .*: bot@example.com/)
  })
})

describe.skipIf(!config)('the tab the bot acts on', { timeout: 60_000 }, () => {
  const service = config ? browserService(config) : null!

  afterAll(async () => {
    await service.stop()
  })

  it('is the one in front, which the owner sees, not a newer tab behind it', async () => {
    // A bot of its own: Chrome brings back the tabs a profile had, and this test counts them.
    await service.stop()
    await service.start(randomUUID(), 'agent')
    const endpoint = await service.cdpEndpoint()
    // Plain DevTools calls, no Playwright: it emulates focus while connected and reorders the list.
    const tabs = async () =>
      ((await (await fetch(`${endpoint}/json/list`)).json()) as Target[]).filter(
        (t) => t.type === 'page' && isTab(t.url),
      )
    const [front] = await tabs()
    await browserCall(endpoint, 'Target.createTarget', {
      url: 'data:text/html,<title>Behind</title>',
      background: true,
    })
    await expect.poll(async () => (await tabs())[0]?.title).toBe('Behind')

    const chosen = await frontTargetId(endpoint)

    expect(chosen).toBe(front!.id)
  })
})

type Target = { id: string; type: string; url: string; title: string }

/** One call on Chrome's browser-wide DevTools socket. */
async function browserCall(endpoint: string, method: string, params: object): Promise<void> {
  const version = (await (await fetch(`${endpoint}/json/version`)).json()) as {
    webSocketDebuggerUrl: string
  }
  const ws = new WebSocket(version.webSocketDebuggerUrl)
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method, params }))
    ws.onmessage = (event) => {
      if ((JSON.parse(String(event.data)) as { id?: number }).id === 1) {
        ws.close()
        resolve()
      }
    }
    ws.onerror = () => reject(new Error(`${method} failed on ${endpoint}`))
  })
}
