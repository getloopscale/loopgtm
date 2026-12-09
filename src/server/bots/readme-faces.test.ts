import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { readmeBotFiles } from './readme-faces'

describe('the bot images of the README', () => {
  it.each(readmeBotFiles().map((file) => [file.path, file.content]))(
    '%s matches the faces in the app',
    (path, content) => {
      const committed = readFileSync(path, 'utf8')
      expect(
        committed,
        `${path} is out of date with the bots' faces; run npx tsx scripts/render-readme-bots.ts`,
      ).toBe(content)
    },
  )

  it('shows each of the seven bots once in the banner', () => {
    const banner = readmeBotFiles().find((file) => file.path === 'assets/bots/team.svg')!.content
    for (const name of ['Compass', 'Atlas', 'Scout', 'Quill', 'Pixel', 'Relay', 'Gauge']) {
      expect(banner.match(new RegExp(`>${name}</text>`, 'g'))).toHaveLength(1)
    }
  })

  it('stops the motion for a reader who asks for less of it', () => {
    for (const file of readmeBotFiles())
      expect(file.content).toContain('prefers-reduced-motion:reduce')
  })
})
