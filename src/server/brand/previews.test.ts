import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { RendererError } from '../video/renderer'
import { previewBudgetLine, rendererVideoFrame } from './previews'
import { testKit } from './test-kit'

describe('the sample video frame from the render service', () => {
  let root: string
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'brand-frame-'))
  })
  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('writes the sample composition in the kit, returns the still and removes its folder', async () => {
    let html = ''
    const asked: unknown[] = []
    const renderer = {
      async frame(folder: string, ratio: '1:1', at: number) {
        asked.push({ ratio, at })
        html = await readFile(join(root, folder, '1x1', 'index.html'), 'utf8')
        await writeFile(join(root, folder, '1x1-frame.png'), 'png bytes')
        return '1x1-frame.png'
      },
    }
    const bytes = await rendererVideoFrame(renderer, root)(testKit(), new Map())
    expect(Buffer.from(bytes).toString()).toBe('png bytes')
    expect(asked).toEqual([{ ratio: '1:1', at: 1.5 }])
    // The light palette of the test kit: background and text.
    expect(html).toContain('--ground: #F4F3EF')
    expect(html).toContain('Your brand')
    expect(await readdir(root)).toEqual([])
  })

  it('lets the service error through, and still removes the folder', async () => {
    const renderer = {
      async frame(): Promise<string> {
        throw new RendererError('The render service at http://renderer:8090 is unreachable')
      },
    }
    await expect(rendererVideoFrame(renderer, root)(testKit(), new Map())).rejects.toThrow(
      RendererError,
    )
    expect(await readdir(root)).toEqual([])
  })
})

describe('the log line of a preview job', () => {
  it('flags renders over the ten second budget', () => {
    const line = JSON.parse(previewBudgetLine('v1', { draftId: 'd1', ms: 12_000 }))
    expect(line).toMatchObject({ event: 'brand-preview.card', ms: 12_000, overBudget: true })
  })
})
