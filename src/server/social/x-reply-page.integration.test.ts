import { existsSync } from 'node:fs'

import { chromium, type Browser, type Page } from 'playwright-core'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { NoReplySentError, onlyTab, replyOnPage } from './x-reply'

const executablePath = process.env.CHROME_PATH ?? '/usr/bin/google-chrome'
const POST = 'https://x.com/someone/status/100'
const TEXT = 'Cold starts were most of it for us.\nWhat did you measure?'

/** The page X served until December 2026: test ids, an open reply box and a toast with the link. */
const OLD = `
  <article data-testid="tweet"><a href="/someone/status/100"><time>1h</time></a>A post</article>
  <div data-testid="tweetTextarea_0" contenteditable style="min-height:20px"></div>
  <button data-testid="tweetButtonInline" onclick="
    document.title = document.querySelector('[contenteditable]').innerText
    document.body.insertAdjacentHTML('beforeend', '<div data-testid=toast><a href=/me/status/555>View</a></div>')">Reply</button>`

/** The page X served to @getloopscale on 2026-12-22: no test ids, a box
 * that opens in a dialog from the post, and a second box behind it. */
const NEW = `
  <article><a href="/parent/status/99">2h</a>The post it answers <button>1 Reply. Reply</button></article>
  <article><a href="/someone/status/100">1h</a>A post <button onclick="openBox()">77 Replies. Reply</button></article>
  <div id="behind"></div>
  <div id="composer"></div>
  <article><a href="/other/status/101">1m</a>Another reply <button>0 Replies. Reply</button></article>
  <script>
    function openBox() {
      const composer = '<textarea aria-label="Post your reply"></textarea><button disabled>Reply</button>'
      document.getElementById('behind').innerHTML = composer
      document.getElementById('composer').innerHTML = '<div role="dialog" style="position:fixed;inset:0;background:#fff">' + composer + '</div>'
      const box = document.querySelector('#composer textarea'), send = document.querySelector('#composer button')
      box.oninput = () => { send.disabled = !box.value }
      send.onclick = () => {
        document.title = box.value
        document.getElementById('composer').innerHTML = ''
        const mine = document.createElement('article')
        mine.innerHTML = '<a href="/me">Me</a><a href="/someone/status/100">sending</a>'
        setTimeout(() => { mine.querySelector('a:nth-of-type(2)').outerHTML = '<a href="/me/status/555">now</a>' }, 400)
        mine.append(box.value)
        document.body.append(mine)
      }
    }
  </script>`

describe.skipIf(!existsSync(executablePath))("the reply page of X in the bot's browser", () => {
  let browser: Browser
  let page: Page
  beforeAll(async () => {
    browser = await chromium.launch({ executablePath })
  })
  afterAll(() => browser?.close())
  beforeEach(async () => {
    page = await browser.newPage()
  })

  for (const [name, html] of [
    ['with test ids', OLD],
    ['without test ids', NEW],
  ] as const) {
    it(`replies on the page ${name} and reads the address of the reply`, async () => {
      await page.setContent(html)
      const { externalUrl } = await replyOnPage(page, { postUrl: POST, text: TEXT, waitMs: 3_000 })
      expect(externalUrl).toBe('https://x.com/me/status/555')
      expect((await page.title()).replace(/\s+/g, ' ')).toBe(TEXT.replace('\n', ' '))
    }, 40_000)
  }

  it('closes the tabs an earlier session left, and keeps the new one', async () => {
    const own = await chromium.launch({ executablePath })
    try {
      const context = await own.newContext()
      await context.newPage()
      await context.newPage()
      const tab = await onlyTab(own)
      expect(context.pages()).toEqual([tab])
    } finally {
      await own.close()
    }
  }, 20_000)

  it('sends nothing when the page shows other posts and not the one to answer', async () => {
    await page.setContent(NEW.replaceAll('/someone/status/100', '/someone/status/1000'))
    await expect(
      replyOnPage(page, { postUrl: POST, text: TEXT, waitMs: 800 }),
    ).rejects.toBeInstanceOf(NoReplySentError)
    expect(await page.title()).toBe('')
  }, 20_000)

  it('says the outcome is unknown when Reply was pressed and no reply shows up', async () => {
    await page.setContent(NEW.replace('document.body.append(mine)', ''))
    const failed = replyOnPage(page, { postUrl: POST, text: TEXT, waitMs: 1_500 })
    await expect(failed).rejects.toThrow('Reply was pressed')
    await expect(failed).rejects.not.toBeInstanceOf(NoReplySentError)
  }, 30_000)
})
