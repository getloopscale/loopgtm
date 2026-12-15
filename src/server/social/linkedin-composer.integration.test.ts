import { existsSync } from 'node:fs'

import { chromium, type Browser } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { openPostComposer } from './linkedin-browser'

const chrome = process.env.CHROME_PATH ?? '/usr/bin/google-chrome'

describe.skipIf(!existsSync(chrome))(
  'opening the composer of LinkedIn',
  { timeout: 30_000 },
  () => {
    let browser: Browser

    beforeAll(async () => {
      browser = await chromium.launch({ executablePath: chrome })
    })

    afterAll(async () => {
      await browser?.close()
    })

    /** The Create menu of a company page, whose items write their name where the test reads it. */
    async function companyPage(item: (name: string) => string) {
      const page = await browser.newPage()
      await page.setContent(`
      <button role="link" onclick="document.querySelector('[role=dialog]').hidden = false">Criar</button>
      <div role="dialog" hidden>
        ${item('Começar publicação')}
        ${item('Iniciar uma publicação colaborativa')}
        ${item('Publicar artigo')}
      </div>
      <output></output>`)
      return page
    }

    const opened = `event.preventDefault(); document.querySelector('output').textContent = this.textContent`

    it.each([
      ['a link', (name: string) => `<a href="#" onclick="${opened}">${name}</a>`],
      ['a button', (name: string) => `<button onclick="${opened}">${name}</button>`],
      ['a menu item', (name: string) => `<div role="menuitem" onclick="${opened}">${name}</div>`],
    ])('starts a post on a company page whose Create menu has it as %s', async (_kind, item) => {
      const page = await companyPage(item)

      await openPostComposer(page, true, 2_000)

      expect(await page.locator('output').textContent()).toBe('Começar publicação')
    })

    it('starts a post from the feed, where there is no Create menu', async () => {
      const page = await browser.newPage()
      await page.setContent(`<button onclick="${opened}">Start a post</button><output></output>`)

      await openPostComposer(page, false, 2_000)

      expect(await page.locator('output').textContent()).toBe('Start a post')
    })
  },
)
