import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Slack, Discord and Telegram build a link preview from the HTML the server sends, before any
// script runs, so the name in index.html is what people see under every panel link a bot posts.
const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8')

describe('the page a panel link previews', () => {
  it('is named LoopGTM', () => {
    expect(html).toMatch(/<title>LoopGTM<\/title>/)
  })

  it('describes LoopGTM, not the framework it is built on', () => {
    const description = /<meta\s+name="description"\s+content="([^"]*)"/.exec(html)?.[1]
    expect(description).toMatch(/marketing team made of agents/)
  })
})
