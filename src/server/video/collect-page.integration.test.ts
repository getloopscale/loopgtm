import { existsSync } from 'node:fs'

import { chromium, type Browser } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { collectPage } from '../../../ops/renderer/collect.mjs'

const chrome = process.env.CHROME_PATH ?? '/usr/bin/google-chrome'

describe.skipIf(!existsSync(chrome))('what a page shows the camera', { timeout: 30_000 }, () => {
  let browser: Browser

  beforeAll(async () => {
    browser = await chromium.launch({ executablePath: chrome })
  })

  afterAll(async () => {
    await browser?.close()
  })

  it('counts a painted mark without text, such as a progress fill, as something an edge must clear', async () => {
    const page = await browser.newPage({ viewport: { width: 432, height: 768 } })
    await page.setContent(`
      <body style="margin:0;background:#fff;font:16px sans-serif">
        <div style="height:400px"></div>
        <div style="padding:12px">
          <p style="margin:0">Knowledge</p>
          <div style="height:6px;background:#eee"><div id="fill" style="width:20px;height:6px;background:#8b0"></div></div>
        </div>
      </body>`)
    const found = await page.evaluate(collectPage, { max: 60, bottom: 2000 })
    const fill = await page.locator('#fill').boundingBox()
    expect(found.lines).toContainEqual({ x: fill!.x, y: fill!.y, w: fill!.width, h: fill!.height })
  })

  it('counts the painted background of a button, not only its text, as something an edge must clear', async () => {
    const page = await browser.newPage({ viewport: { width: 432, height: 768 } })
    await page.setContent(`
      <body style="margin:0;background:#fff;font:16px sans-serif">
        <div style="height:400px"></div>
        <button id="cta" style="padding:14px 24px;border:0;background:#c4e34f">Request early access</button>
      </body>`)
    const found = await page.evaluate(collectPage, { max: 60, bottom: 2000 })
    const cta = await page.locator('#cta').boundingBox()
    expect(found.lines).toContainEqual({ x: cta!.x, y: cta!.y, w: cta!.width, h: cta!.height })
  })
})
