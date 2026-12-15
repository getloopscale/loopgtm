import { existsSync } from 'node:fs'

import { chromium, type Browser } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { openComposeBox } from './x-browser-post'
import { NoReplySentError } from './x-reply'

const chrome = process.env.CHROME_PATH ?? '/usr/bin/google-chrome'

describe.skipIf(!existsSync(chrome))('opening the compose box of X', { timeout: 30_000 }, () => {
  let browser: Browser

  beforeAll(async () => {
    browser = await chromium.launch({ executablePath: chrome })
  })

  afterAll(async () => {
    await browser?.close()
  })

  it('waits for a box that shows up late', async () => {
    const page = await browser.newPage()
    await page.setContent(`<p>Loading</p><script>setTimeout(() => {
      document.body.innerHTML = '<div data-testid="tweetTextarea_0" contenteditable>box</div>'
    }, 800)</script>`)

    await openComposeBox(page, 10_000)

    expect(await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))).toBe(
      'tweetTextarea_0',
    )
  })

  it('says what the page showed when no box came', async () => {
    const page = await browser.newPage()
    await page.setContent('<p>Something went wrong.</p><button>Try reloading</button>')

    const error = await openComposeBox(page, 500).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(NoReplySentError)
    expect(String(error)).toContain('Something went wrong. Try reloading')
  })
})
