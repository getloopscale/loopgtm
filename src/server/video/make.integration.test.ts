import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { BrandKit } from '../../shared/brand'
import { activate, createVersion, storeAsset } from '../brand/store'
import { testKit } from '../brand/test-kit'
import type { Database } from '../db'
import * as schema from '../db/schema'
import { BrandFontError } from '../images/brand-style'
import type { VideoScript } from './composition'
import { queueVideo, runMakeVideo } from './make'
import type { Renderer } from './renderer'

const url = process.env.DATABASE_URL

const script: VideoScript = {
  title: 'Put your agent online',
  persona: 'Developer with a local agent',
  brief: 'Show that an agent built on a laptop goes online without running servers.',
  hook: ['Your agent works.', 'Only on your laptop?'],
  scenes: [
    {
      shot: 'S1',
      caption: 'Publish it without running servers.',
      highlight: 'without running servers',
    },
    { shot: 'S2', caption: 'Everything it needs, in one place.' },
  ],
  close: 'Put your AI agent online.',
  palette: { ground: '#111415', ink: '#e7e6e0', accent: '#c4e34f' },
}

describe.skipIf(!url)('the video agent in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  let project: string
  let dir: string
  const siteHost = `videos-${Date.now()}.example`
  const kitProjects: string[] = []
  const ctx = () => ({ db, signal: new AbortController().signal, extendLease: async () => {} })

  /** A render service that writes what the real one would, without Chrome. */
  const fakeRenderer = (fail?: string): Pick<Renderer, 'shots' | 'render'> => ({
    shots: vi.fn(async (folder: string) => {
      for (const n of [1, 2]) await writeFile(join(dir, folder, `shot-${n}.png`), 'png')
      return [
        {
          ref: 'S1',
          file: 'shot-1.png',
          text: 'Put your AI agent online. Publish without servers.',
        },
        { ref: 'S2', file: 'shot-2.png', text: 'Everything your agent needs, in one place.' },
      ]
    }),
    render: vi.fn(async (_folder: string, ratio) => {
      if (fail) throw new Error(fail)
      return { file: `${ratio.replace(':', 'x')}.mp4`, bytes: 1000, seconds: 30 }
    }),
  })

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [row] = await db
      .insert(schema.projects)
      .values({ name: 'Videos', siteUrl: `https://${siteHost}/` })
      .returning()
    project = row!.id
    await db.insert(schema.documents).values([
      {
        projectId: project,
        kind: 'marketing-strategy',
        state: 'ready',
        content: '## Personas\nA developer who runs agents locally.',
      },
      {
        projectId: project,
        kind: 'design-guide',
        state: 'ready',
        content: 'Accent #c4e34f on #111415.',
      },
    ])
    dir = await mkdtemp(join(tmpdir(), 'videos-'))
  })

  afterAll(async () => {
    for (const id of [project, ...kitProjects])
      if (id) await db.delete(schema.projects).where(eq(schema.projects.id, id))
    await pool?.end()
    if (dir) await rm(dir, { recursive: true, force: true })
  })

  it('writes a script from the site screenshots and renders every aspect ratio', async () => {
    const enqueue = vi.fn(async () => {})
    const video = await queueVideo(db, { projectId: project, topic: 'going online' }, enqueue)
    expect(enqueue).toHaveBeenCalledWith(video.id)
    const renderer = fakeRenderer()
    const write = vi.fn(async (prompt: { system: string; message: string }, refs: string[]) => {
      expect(refs).toEqual(['S1', 'S2'])
      expect(prompt.message).toContain('going online')
      expect(prompt.message).toContain('S2: Everything your agent needs, in one place.')
      expect(prompt.message).toContain('Accent #c4e34f')
      return script
    })

    const result = await runMakeVideo(video.id, ctx(), { renderer, write, dir })

    expect(result).toBe('Rendered "Put your agent online" in 9:16, 1:1 and 16:9.')
    const [row] = await db.select().from(schema.videos).where(eq(schema.videos.id, video.id))
    expect(row).toMatchObject({ state: 'ready', title: 'Put your agent online', error: null })
    expect(row!.variants.map((v) => v.ratio)).toEqual(['9:16', '1:1', '16:9'])
    const html = await readFile(join(dir, video.id, '9x16', 'index.html'), 'utf8')
    expect(html).toContain('<b>without running servers</b>')
    expect(html).toContain(siteHost)
    expect(await readFile(join(dir, video.id, '16x9', 'shot-2.png'), 'utf8')).toBe('png')
  })

  it('adds one generated clip only when the generator has room under the cap', async () => {
    const video = await queueVideo(db, { projectId: project }, async () => {})
    const make = vi.fn(async (_prompt: string, target: string) => writeFile(target, 'mp4'))
    const generator = { available: async () => true, make }
    const write = vi.fn(async (prompt: { system: string }, refs: string[]) => {
      expect(prompt.system).toContain('GEN')
      expect(refs).toEqual(['S1', 'S2'])
      return {
        ...script,
        scenes: [
          {
            shot: 'GEN',
            prompt: 'A laptop on a desk at night, its screen glowing, slow push in',
            caption: 'Your agent is stuck here.',
          },
          script.scenes[0]!,
        ],
      }
    })
    await runMakeVideo(video.id, ctx(), { renderer: fakeRenderer(), write, dir, generator })
    expect(make).toHaveBeenCalledTimes(1)
    expect(make.mock.calls[0]![0]).toBe(
      'A laptop on a desk at night, its screen glowing, slow push in',
    )
    for (const ratio of ['9x16', '1x1', '16x9']) {
      expect(await readFile(join(dir, video.id, ratio, 'gen-1.mp4'), 'utf8')).toBe('mp4')
      expect(await readFile(join(dir, video.id, ratio, 'index.html'), 'utf8')).toContain(
        'src="gen-1.mp4"',
      )
    }
  })

  it('does not offer a generated clip when the generator is off', async () => {
    const video = await queueVideo(db, { projectId: project }, async () => {})
    const write = vi.fn(async (prompt: { system: string }) => {
      expect(prompt.system).not.toContain('GEN')
      return script
    })
    await runMakeVideo(video.id, ctx(), {
      renderer: fakeRenderer(),
      write,
      dir,
      generator: { off: 'FAL_KEY is not set' },
    })
    expect(write).toHaveBeenCalled()
  })

  it('records why a video failed and leaves no ready file behind', async () => {
    const video = await queueVideo(db, { projectId: project }, async () => {})
    await expect(
      runMakeVideo(video.id, ctx(), {
        renderer: fakeRenderer('hyperframes render failed: out of memory'),
        write: async () => script,
        dir,
      }),
    ).rejects.toThrow('out of memory')
    const [row] = await db.select().from(schema.videos).where(eq(schema.videos.id, video.id))
    expect(row).toMatchObject({ state: 'failed', variants: [] })
    expect(row!.error).toContain('out of memory')
  })

  describe('with a brand kit', () => {
    const HANKEN = readFileSync(
      new URL('../../../public/fonts/hanken-grotesk-latin.woff2', import.meta.url),
    )
    const BANNED = ['robots', 'stock handshakes', 'glowing brains', 'lens flares']
    const MOTION = ['Cut on the beat, never cross-fade.', 'The camera moves slowly or not at all.']
    const kitScript: VideoScript = { ...script, palette: undefined }

    async function kitProject(name: string) {
      const [row] = await db
        .insert(schema.projects)
        .values({ name, siteUrl: `https://${name}-${Date.now()}-${Math.random()}.example/` })
        .returning()
      kitProjects.push(row!.id)
      await db.insert(schema.documents).values({
        projectId: row!.id,
        kind: 'marketing-strategy',
        state: 'ready',
        content: '## Personas\nA developer who runs agents locally.',
      })
      return row!.id
    }

    const storeHanken = (projectId: string) =>
      storeAsset(db, {
        projectId,
        kind: 'font',
        mimeType: 'font/woff2',
        fileName: 'hanken-grotesk-latin.woff2',
        bytes: HANKEN,
        licence: 'OFL-1.1',
      })

    async function activateKit(projectId: string, fontAssetId: string) {
      const kit = testKit()
      const withFont: BrandKit = {
        ...kit,
        fonts: {
          sans: {
            ...kit.fonts.sans,
            files: [{ assetId: fontAssetId, format: 'woff2', weight: '100 900', style: 'normal' }],
          },
        },
        imagery: { banned: BANNED, rules: [] },
        motion: { rules: MOTION },
      }
      const version = await createVersion(db, {
        projectId,
        kit: withFont,
        origin: 'upload',
        author: 'owner',
        summary: 'test',
      })
      await activate(db, version.id)
    }

    it("tells the model the kit's banned imagery and motion rules, and renders in its colours and font", async () => {
      const projectId = await kitProject('kit')
      await activateKit(projectId, (await storeHanken(projectId)).id)
      const video = await queueVideo(db, { projectId }, async () => {})
      const write = vi.fn(async (prompt: { system: string }, _refs: string[], opts) => {
        for (const item of [...BANNED, ...MOTION]) expect(prompt.system).toContain(item)
        expect(prompt.system).not.toContain('design guide')
        expect(opts).toEqual({ generated: false, kit: true })
        return kitScript
      })

      await runMakeVideo(video.id, ctx(), {
        renderer: fakeRenderer(),
        write,
        dir,
        generator: { off: 'FAL_KEY is not set' },
      })

      expect(write).toHaveBeenCalled()
      for (const ratio of ['9x16', '1x1', '16x9']) {
        const html = await readFile(join(dir, video.id, ratio, 'index.html'), 'utf8')
        expect(html).toContain('--ground: #F4F3EF')
        expect(html).toContain("url('brand-sans.woff2')")
        expect(html).not.toContain('fonts.googleapis.com')
        expect(await readFile(join(dir, video.id, ratio, 'brand-sans.woff2'))).toEqual(HANKEN)
      }
    })

    it('keeps the banned imagery out of a generated clip', async () => {
      const projectId = await kitProject('kit-clip')
      await activateKit(projectId, (await storeHanken(projectId)).id)
      const video = await queueVideo(db, { projectId }, async () => {})
      const write = vi.fn(async (prompt: { system: string }) => {
        const clip = prompt.system.split('\n').find((line) => line.includes('"GEN"'))!
        for (const item of [...BANNED, 'real person', ...MOTION]) expect(clip).toContain(item)
        return kitScript
      })
      await runMakeVideo(video.id, ctx(), {
        renderer: fakeRenderer(),
        write,
        dir,
        generator: { available: async () => true, make: vi.fn() },
      })
      expect(write).toHaveBeenCalled()
    })

    it("refuses a kit that names another project's font file", async () => {
      const owner = await kitProject('font-owner')
      const asset = await storeHanken(owner)
      const projectId = await kitProject('font-borrower')
      await activateKit(projectId, asset.id)
      const video = await queueVideo(db, { projectId }, async () => {})
      const write = vi.fn(async () => kitScript)

      await expect(
        runMakeVideo(video.id, ctx(), { renderer: fakeRenderer(), write, dir }),
      ).rejects.toThrow(BrandFontError)

      expect(write).not.toHaveBeenCalled()
      const [row] = await db.select().from(schema.videos).where(eq(schema.videos.id, video.id))
      expect(row).toMatchObject({ state: 'failed', variants: [] })
      expect(row!.error).toContain(asset.id)
    })
  })
})
