import { existsSync } from 'node:fs'

import { chromium, type Browser } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { revealPostsTable, tableInPage } from './linkedin-metrics'

const chrome = process.env.CHROME_PATH ?? '/usr/bin/google-chrome'

describe.skipIf(!existsSync(chrome))('reading the posts table of a LinkedIn page', () => {
  let browser: Browser

  beforeAll(async () => {
    browser = await chromium.launch({ executablePath: chrome })
  })

  afterAll(async () => {
    await browser?.close()
  })

  it('scrolls down to the table, which LinkedIn loads only when it comes into view', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    // As on LinkedIn (seen on 2026-12-16): highlights and a chart fill the first screens, and the
    // posts table is added once its place scrolls into view.
    await page.setContent(`
      <main>
        <div style="height: 2400px">Highlights and chart</div>
        <section id="posts" style="height: 400px"></section>
      </main>
      <script>
        new IntersectionObserver(([seen], observer) => {
          if (!seen.isIntersecting) return
          observer.disconnect()
          document.getElementById('posts').innerHTML =
            '<table><tr><th>Título da publicação</th><th>Impressões</th></tr>' +
            '<tbody><tr><td>A post</td><td>120</td></tr></tbody></table>'
        }).observe(document.getElementById('posts'))
      </script>`)

    await revealPostsTable(page, 5_000)

    expect((await page.evaluate(tableInPage)).header).toEqual([
      'Título da publicação',
      'Impressões',
    ])
  })
})
