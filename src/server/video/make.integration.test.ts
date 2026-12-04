import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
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
  const ctx = () => ({ db, signal: new AbortController().signal, extendLease: async () => {} })

  /** A render service that writes what the real one would, without Chrome. */
  const fakeRenderer = (fail?: string): Renderer => ({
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
    if (project) await db.delete(schema.projects).where(eq(schema.projects.id, project))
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
})
