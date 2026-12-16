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
import type { Shot, VideoScript } from './composition'
import { VideoQualityError, queueVideo, queueVideoVersions, runMakeVideo } from './make'
import type { RenderCheck, Renderer } from './renderer'
import type { StillReview } from './review'
import { StudioError, type Studio, type StudioResult } from './studio'
import type { ModelImage } from '../models/run'
import { acceptsStory, PLAN, STORY } from '../story/story-fixture'

const url = process.env.DATABASE_URL

const script: VideoScript = {
  title: 'Put your agent online',
  persona: 'Developer with a local agent',
  brief: 'Show that an agent built on a laptop goes online without running servers.',
  hook: ['Your agent works.', 'Only on your laptop?'],
  scenes: [
    {
      shot: 'S1',
      focus: 'S1.1',
      caption: 'Publish it without running servers.',
      highlight: 'without running servers',
    },
    { shot: 'S1', focus: 'S1.2', caption: 'No machine of yours to keep up.' },
    { shot: 'S2', focus: 'S2.1', caption: 'Logs, keys and deploys together.' },
  ],
  close: 'Put your AI agent online.',
  story: STORY,
  palette: { ground: '#111415', ink: '#e7e6e0', accent: '#c4e34f' },
}

/** The story steps, without a model: the plan is ready and the reviewer accepts everything. */
const TRENDS =
  '### Trend brief, read 2026-12-16\n- Agents with a life of their own: teams of agents holding meetings.'
const story = {
  reviewStory: acceptsStory,
  planStory: async () => PLAN,
  trends: async () => TRENDS,
}

/** Two phone captures at 3x, with the boxes the camera can frame. */
const SHOTS: Shot[] = [
  {
    ref: 'S1',
    file: 'shot-1.png',
    text: 'Put your AI agent online. | Publish without servers.',
    width: 1296,
    height: 2304,
    elements: [
      { id: 'S1.1', text: 'Put your AI agent online.', box: { x: 72, y: 300, w: 1150, h: 160 } },
      { id: 'S1.2', text: 'Publish without servers.', box: { x: 72, y: 700, w: 900, h: 120 } },
    ],
  },
  {
    ref: 'S2',
    file: 'shot-2.png',
    text: 'Everything your agent needs, in one place.',
    width: 1296,
    height: 2304,
    elements: [
      {
        id: 'S2.1',
        text: 'Everything your agent needs, in one place.',
        box: { x: 72, y: 500, w: 1150, h: 240 },
      },
    ],
  },
]

describe.skipIf(!url)('the video agent in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  let project: string
  let dir: string
  const siteHost = `videos-${Date.now()}.example`
  const kitProjects: string[] = []
  const ctx = () => ({ db, signal: new AbortController().signal, extendLease: async () => {} })

  /** A reviewer that finds nothing wrong in the stills. */
  const passing = vi.fn(async (): Promise<StillReview> => ({ verdict: 'ok', problems: [] }))
  const covered: StillReview = {
    verdict: 'fix',
    problems: [
      { part: 'scene 2', what: 'The caption covers the line it is about', fix: 'Frame S1.1' },
    ],
  }

  const PASSED: RenderCheck[] = [
    { check: 'legibility', status: 'pass', detail: 'readable in 11 of 11 frames' },
  ]

  /** A render service that writes what the real one would, without Chrome. */
  const fakeRenderer = (
    fail?: string,
    checks: RenderCheck[] = PASSED,
  ): Pick<Renderer, 'shots' | 'render' | 'stills'> => ({
    shots: vi.fn(async (folder: string) => {
      for (const n of [1, 2]) await writeFile(join(dir, folder, `shot-${n}.png`), 'png')
      return SHOTS
    }),
    stills: vi.fn(async (folder: string, ratio, ats: number[]) => {
      const files = ats.map((_, i) => `${ratio.replace(':', 'x')}-still-${i + 1}.jpg`)
      for (const f of files) await writeFile(join(dir, folder, f), `still ${f}`)
      return files
    }),
    render: vi.fn(async (_folder: string, ratio) => {
      if (fail) throw new Error(fail)
      return { file: `${ratio.replace(':', 'x')}.mp4`, bytes: 1000, seconds: 30, checks }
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
    const write = vi.fn(async (prompt: { system: string; message: string }, captured: Shot[]) => {
      expect(captured.map((s) => s.ref)).toEqual(['S1', 'S2'])
      expect(prompt.message).toContain('going online')
      expect(prompt.message).toContain('- S2.1: "Everything your agent needs, in one place."')
      expect(prompt.message).toContain('Accent #c4e34f')
      return script
    })

    const result = await runMakeVideo(video.id, ctx(), {
      ...story,
      review: passing,
      renderer,
      write,
      dir,
    })

    expect(result).toBe('Rendered "Put your agent online" in 9:16, 1:1 and 16:9.')
    const [row] = await db.select().from(schema.videos).where(eq(schema.videos.id, video.id))
    expect(row).toMatchObject({ state: 'ready', title: 'Put your agent online', error: null })
    expect(row!.variants.map((v) => v.ratio)).toEqual(['9:16', '1:1', '16:9'])
    const html = await readFile(join(dir, video.id, '9x16', 'index.html'), 'utf8')
    expect(html).toContain('<b>without running servers</b>')
    expect(html).toContain(siteHost)
    expect(await readFile(join(dir, video.id, '16x9', 'shot-2.png'), 'utf8')).toBe('png')
  })

  it("writes the script with the week's trend brief beside the documents", async () => {
    const video = await queueVideo(db, { projectId: project }, async () => {})
    let message = ''
    await runMakeVideo(video.id, ctx(), {
      ...story,
      review: passing,
      renderer: fakeRenderer(),
      write: async (p) => {
        message = p.message
        return script
      },
      dir,
    })

    expect(message).toContain(TRENDS)
  })

  it('closes the script on the project call to action', async () => {
    await db
      .update(schema.projects)
      .set({ videoCtaUrl: 'https://acme.example/#waitlist' })
      .where(eq(schema.projects.id, project))
    const video = await queueVideo(db, { projectId: project }, async () => {})
    let system = ''
    try {
      await runMakeVideo(video.id, ctx(), {
        ...story,
        review: passing,
        renderer: fakeRenderer(),
        write: async (p) => {
          system = p.system
          return script
        },
        dir,
      })
    } finally {
      await db
        .update(schema.projects)
        .set({ videoCtaUrl: null })
        .where(eq(schema.projects.id, project))
    }

    expect(system).toContain('The close sends the viewer to https://acme.example/#waitlist.')
  })

  it('queues one version per language, each with its own job', async () => {
    const enqueue = vi.fn(async () => {})

    const made = await queueVideoVersions(
      db,
      { projectId: project, topic: 'going online' },
      enqueue,
    )

    expect(made.map((v) => [v.language, v.topic])).toEqual([
      ['pt-BR', 'going online'],
      ['en', 'going online'],
    ])
    expect(enqueue.mock.calls).toEqual(made.map((v) => [v.id]))
  })

  it("writes a version in its own language, not the project's", async () => {
    const video = await queueVideo(db, { projectId: project, language: 'pt-BR' }, async () => {})
    let prompt = ''
    await runMakeVideo(video.id, ctx(), {
      ...story,
      review: passing,
      renderer: fakeRenderer(),
      write: async (p) => {
        prompt = `${p.system}\n${p.message}`
        return script
      },
      dir,
    })

    expect(prompt).toContain('in Brazilian Portuguese')
    expect(prompt).not.toContain('in English')
  })

  it('leaves every ratio its sound cues, so a video with no narration still has a score', async () => {
    const video = await queueVideo(db, { projectId: project }, async () => {})
    await runMakeVideo(video.id, ctx(), {
      ...story,
      review: passing,
      renderer: fakeRenderer(),
      write: async () => script,
      dir,
    })
    const soundtrack = JSON.parse(await readFile(join(dir, video.id, 'soundtrack.json'), 'utf8'))
    expect(soundtrack.voice).toBeUndefined()
    expect(Object.keys(soundtrack.cues)).toEqual(['9x16', '1x1', '16x9'])
    for (const cues of Object.values<{ kind: string }[]>(soundtrack.cues)) {
      expect(cues[0]!.kind).toBe('open')
      expect(cues.at(-1)!.kind).toBe('close')
    }
  })

  describe('reviewing its own cut', () => {
    it('shows the reviewer a 9:16 still of each part before rendering anything', async () => {
      const video = await queueVideo(db, { projectId: project }, async () => {})
      const renderer = fakeRenderer()
      const review = vi.fn(
        async (_input: { images: ModelImage[]; parts: string[] }): Promise<StillReview> => ({
          verdict: 'ok',
          problems: [],
        }),
      )

      await runMakeVideo(video.id, ctx(), {
        ...story,
        renderer,
        write: async () => script,
        dir,
        review,
      })

      expect(renderer.stills).toHaveBeenCalledTimes(1)
      const [folder, ratio, ats] = vi.mocked(renderer.stills).mock.calls[0]!
      expect([folder, ratio, ats.length]).toEqual([video.id, '9:16', 5])
      const asked = review.mock.calls[0]![0]
      expect(asked.parts).toEqual(['hook', 'scene 1', 'scene 2', 'scene 3', 'close'])
      expect(asked.images).toHaveLength(5)
      expect(Buffer.from(asked.images[1]!.data, 'base64').toString()).toBe('still 9x16-still-2.jpg')
      expect(asked.images[1]!.mimeType).toBe('image/jpeg')
      expect(vi.mocked(renderer.stills).mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(renderer.render).mock.invocationCallOrder[0]!,
      )
    })

    it('writes the script again once with what the review found, and renders the rewrite', async () => {
      const video = await queueVideo(db, { projectId: project }, async () => {})
      const rewrite: VideoScript = { ...script, title: 'Put your agent online, fixed' }
      const write = vi
        .fn<(prompt: { system: string; message: string }) => Promise<VideoScript>>()
        .mockResolvedValueOnce(script)
        .mockResolvedValueOnce(rewrite)
      const review = vi
        .fn(async (): Promise<StillReview> => ({ verdict: 'ok', problems: [] }))
        .mockResolvedValueOnce(covered)

      await runMakeVideo(video.id, ctx(), {
        ...story,
        renderer: fakeRenderer(),
        write,
        dir,
        review,
      })

      expect(write).toHaveBeenCalledTimes(2)
      expect(write.mock.calls[1]![0].message).toContain(
        '- scene 2: The caption covers the line it is about. Fix: Frame S1.1',
      )
      expect(review).toHaveBeenCalledTimes(2)
      const [row] = await db.select().from(schema.videos).where(eq(schema.videos.id, video.id))
      expect(row).toMatchObject({ state: 'ready', title: 'Put your agent online, fixed' })
      expect(row!.variants[0]!.checks!.some((c) => c.check === 'review')).toBe(false)
    })

    it('renders after one rewrite, with what is still wrong as a warning', async () => {
      const video = await queueVideo(db, { projectId: project }, async () => {})
      const write = vi.fn(async () => script)
      const review = vi.fn(async (): Promise<StillReview> => covered)

      await runMakeVideo(video.id, ctx(), {
        ...story,
        renderer: fakeRenderer(),
        write,
        dir,
        review,
      })

      expect(write).toHaveBeenCalledTimes(2)
      expect(review).toHaveBeenCalledTimes(2)
      const [row] = await db.select().from(schema.videos).where(eq(schema.videos.id, video.id))
      expect(row!.state).toBe('ready')
      for (const variant of row!.variants) {
        expect(variant.checks).toContainEqual({
          check: 'review',
          status: 'warn',
          detail: 'scene 2: The caption covers the line it is about',
        })
      }
    })
  })

  describe('with an app to film', () => {
    const APP_SHOT: Shot = {
      ref: 'A1',
      file: 'app-a1.png',
      text: 'Agents | Refund bot ran 214 times today',
      width: 1296,
      height: 2304,
      elements: [
        {
          id: 'A1.1',
          text: 'Refund bot ran 214 times today',
          box: { x: 72, y: 400, w: 1150, h: 140 },
        },
      ],
    }
    let appProject: string

    beforeAll(async () => {
      const [row] = await db
        .insert(schema.projects)
        .values({
          name: 'Videos with app',
          siteUrl: `https://app-${siteHost}/`,
          videoAppUrl: `https://console.app-${siteHost}/agents`,
          videoAppProfile: 'app-videos',
        })
        .returning()
      appProject = row!.id
      kitProjects.push(appProject)
      await db.insert(schema.documents).values({
        projectId: appProject,
        kind: 'marketing-strategy',
        state: 'ready',
        content: '## Personas\nA developer who runs agents locally.',
      })
    })

    it('films the signed-in app with the profile the owner set, and offers its screens to the script', async () => {
      const video = await queueVideo(db, { projectId: appProject }, async () => {})
      const captureApp = vi.fn(
        async (options: { profile: string; appUrl: string; dir: string }) => {
          await writeFile(join(options.dir, APP_SHOT.file), 'png')
          return [APP_SHOT]
        },
      )
      const write = vi.fn(async (prompt: { message: string }, captured: Shot[]) => {
        expect(captured.map((s) => s.ref)).toEqual(['S1', 'S2', 'A1'])
        expect(prompt.message).toContain('- A1.1 [number]: "Refund bot ran 214 times today"')
        return {
          ...script,
          scenes: [
            ...script.scenes.slice(0, 2),
            { shot: 'A1', focus: 'A1.1', caption: 'See every run of it, live.' },
          ],
        }
      })

      await runMakeVideo(video.id, ctx(), {
        ...story,
        review: passing,
        renderer: fakeRenderer(),
        write,
        dir,
        browser: {} as never,
        captureApp,
      })

      expect(captureApp).toHaveBeenCalledWith(
        expect.objectContaining({
          profile: 'app-videos',
          appUrl: `https://console.app-${siteHost}/agents`,
        }),
      )
      expect(await readFile(join(dir, video.id, '9x16', 'app-a1.png'), 'utf8')).toBe('png')
    })

    it('fails the video when the app is set but this instance has no bots browser', async () => {
      const video = await queueVideo(db, { projectId: appProject }, async () => {})
      await expect(
        runMakeVideo(video.id, ctx(), {
          ...story,
          review: passing,
          renderer: fakeRenderer(),
          write: async () => script,
          dir,
          browser: null,
        }),
      ).rejects.toThrow(/browser/)
      const [row] = await db.select().from(schema.videos).where(eq(schema.videos.id, video.id))
      expect(row!.state).toBe('failed')
    })
  })

  describe('a narrated video', () => {
    let voiced: string
    const voicedScript = {
      ...script,
      hookSay: 'Your agent works, but only on your laptop.',
      scenes: script.scenes.map((s) => ({ ...s, say: `${s.caption} You keep building.` })),
      closeSay: 'Put your AI agent online.',
      music: 'calm electronic, slow tempo, soft synth pads',
    }
    /** A narrator that writes its files as the real one would, without ElevenLabs. */
    const fakeNarrator = (silent?: string) => ({
      speak: vi.fn(async (lines: { scenes: string[] }, opts: { dir: string }) => {
        if (silent) return { silent }
        const files = [
          'line-hook.mp3',
          ...lines.scenes.map((_, i) => `line-${i + 1}.mp3`),
          'line-close.mp3',
        ]
        for (const f of files) await writeFile(join(opts.dir, f), 'mp3')
        const words = (line: string) =>
          line.split(' ').map((word, i) => ({ word, start: i * 0.4, end: i * 0.4 + 0.3 }))
        return {
          narration: {
            spoken: { hook: 2, scenes: lines.scenes.map(() => 5), close: 1.5 },
            scenes: lines.scenes.map(words),
          },
          files,
        }
      }),
      score: vi.fn(async (_prompt: string, opts: { dir: string }) => {
        await writeFile(join(opts.dir, 'score.mp3'), 'mp3')
        return { file: 'score.mp3' }
      }),
    })

    beforeAll(async () => {
      const [row] = await db
        .insert(schema.projects)
        .values({
          name: 'Voiced',
          siteUrl: `https://voiced-${siteHost}/`,
          videoVoice: { voiceId: 'XrExE9yKIg1WjnnlVkGX', music: true },
        })
        .returning()
      voiced = row!.id
      kitProjects.push(voiced)
      await db.insert(schema.documents).values({
        projectId: voiced,
        kind: 'marketing-strategy',
        state: 'ready',
        content: '## Personas\nA developer who runs agents locally.',
      })
    })

    it('asks for spoken lines, times the parts to them and leaves the mix its lines and score', async () => {
      const video = await queueVideo(db, { projectId: voiced }, async () => {})
      const write = vi.fn(
        async (prompt: { system: string }, _shots: Shot[], opts: { voice: boolean }) => {
          expect(opts.voice).toBe(true)
          expect(prompt.system).toContain('"hookSay"')
          expect(prompt.system).toContain('says first what is typed')
          expect(prompt.system).toContain('caption and its line make the same point')
          return voicedScript
        },
      )
      const narrator = fakeNarrator()
      await runMakeVideo(video.id, ctx(), {
        ...story,
        review: passing,
        renderer: fakeRenderer(),
        write,
        dir,
        narrator,
      })
      const soundtrack = JSON.parse(await readFile(join(dir, video.id, 'soundtrack.json'), 'utf8'))
      expect(soundtrack.music).toBe('score.mp3')
      expect(Object.keys(soundtrack.cues)).toEqual(['9x16', '1x1', '16x9'])
      expect(soundtrack.voice.map((v: { file: string }) => v.file)).toEqual([
        'line-hook.mp3',
        'line-1.mp3',
        'line-2.mp3',
        'line-3.mp3',
        'line-close.mp3',
      ])
      const starts = soundtrack.voice.map((v: { at: number }) => v.at)
      expect([...starts].sort((a: number, b: number) => a - b)).toEqual(starts)
      // Each scene's line lasts 5 s, so each scene runs past 5 s.
      const html = await readFile(join(dir, video.id, '9x16', 'index.html'), 'utf8')
      expect(narrator.score.mock.calls[0]![1]).toMatchObject({
        seconds: Number(
          /data-composition-id="[^"]*"[^>]*data-duration="([\d.]+)"/.exec(html)?.[1] ?? NaN,
        ),
      })
    })

    it('renders a silent video with a narration warning when the month budget is spent', async () => {
      const video = await queueVideo(db, { projectId: voiced }, async () => {})
      await runMakeVideo(video.id, ctx(), {
        ...story,
        review: passing,
        renderer: fakeRenderer(),
        write: async () => voicedScript,
        dir,
        narrator: fakeNarrator(
          'The narration costs US$0.02 and would pass the month voice cap of US$10',
        ),
      })
      const [row] = await db.select().from(schema.videos).where(eq(schema.videos.id, video.id))
      expect(row!.state).toBe('ready')
      expect(row!.variants[0]!.checks).toContainEqual({
        check: 'narration',
        status: 'warn',
        detail: expect.stringMatching(/month voice cap/),
      })
      const soundtrack = JSON.parse(await readFile(join(dir, video.id, 'soundtrack.json'), 'utf8'))
      expect(soundtrack.voice).toBeUndefined()
      expect(soundtrack.cues['9x16'][0]).toEqual({ at: 0, kind: 'open' })
    })

    it('renders silent, and says why, when narration is on but the instance has no key', async () => {
      const video = await queueVideo(db, { projectId: voiced }, async () => {})
      const write = vi.fn(async (_p: unknown, _s: Shot[], opts: { voice: boolean }) => {
        expect(opts.voice).toBe(false)
        return script
      })
      await runMakeVideo(video.id, ctx(), {
        ...story,
        review: passing,
        renderer: fakeRenderer(),
        write,
        dir,
        narrator: { off: 'ELEVENLABS_API_KEY is not set' },
      })
      const [row] = await db.select().from(schema.videos).where(eq(schema.videos.id, video.id))
      expect(row!.variants[0]!.checks).toContainEqual({
        check: 'narration',
        status: 'warn',
        detail: expect.stringMatching(/ELEVENLABS_API_KEY/),
      })
    })
  })

  /** A render service whose first capture carries a made-up label at `y`. */
  const labelAt = (y: number) => {
    const renderer = fakeRenderer()
    renderer.shots = vi.fn(async (folder: string) => {
      for (const n of [1, 2]) await writeFile(join(dir, folder, `shot-${n}.png`), 'png')
      return [
        {
          ...SHOTS[0]!,
          elements: [
            ...SHOTS[0]!.elements,
            {
              id: 'S1.3',
              text: 'An example request with made-up data',
              box: { x: 72, y, w: 900, h: 60 },
            },
          ],
        },
        SHOTS[1]!,
      ]
    })
    return renderer
  }

  it("fails a video whose every capture opens on a competitor's name, naming it", async () => {
    const [rival] = await db
      .insert(schema.projects)
      .values({ name: 'Rival opening', siteUrl: `https://rival-${siteHost}/` })
      .returning()
    kitProjects.push(rival!.id)
    await db.insert(schema.documents).values({
      projectId: rival!.id,
      kind: 'marketing-strategy',
      state: 'ready',
      content: '## Personas\nA developer.',
    })
    await db.insert(schema.geoProfiles).values({
      projectId: rival!.id,
      brandTerms: ['Rival'],
      competitors: [{ name: 'Acme Labs', domain: 'acme.test' }],
    })
    const video = await queueVideo(db, { projectId: rival!.id }, async () => {})
    const renderer = fakeRenderer()
    renderer.shots = vi.fn(async (folder: string) => {
      await writeFile(join(dir, folder, 'shot-1.png'), 'png')
      return [
        {
          ...SHOTS[0]!,
          elements: [
            { ...SHOTS[0]!.elements[0]!, text: 'Build agents like Acme Labs', size: 120 },
            { ...SHOTS[0]!.elements[1]!, size: 48 },
          ],
        },
      ]
    })
    const write = vi.fn(async () => script)
    await expect(
      runMakeVideo(video.id, ctx(), { ...story, review: passing, renderer, write, dir }),
    ).rejects.toThrow(/Acme Labs/)
    expect(write).not.toHaveBeenCalled()
  })

  it('never offers the script a site element that says its data is made up', async () => {
    const video = await queueVideo(db, { projectId: project }, async () => {})
    const write = vi.fn(async (prompt: { message: string }) => {
      expect(prompt.message).not.toContain('made-up data')
      return script
    })
    await runMakeVideo(video.id, ctx(), {
      ...story,
      review: passing,
      renderer: labelAt(2200),
      write,
      dir,
    })
    expect(write).toHaveBeenCalled()
  })

  it('fails a script whose framing would show a made-up label, naming the scene', async () => {
    const video = await queueVideo(db, { projectId: project }, async () => {})
    await expect(
      runMakeVideo(video.id, ctx(), {
        ...story,
        review: passing,
        renderer: labelAt(900),
        write: async () => script,
        dir,
      }),
    ).rejects.toThrow(/Scene 1 would show "made-up data"/)
  })

  it('adds one generated clip only when the generator has room under the cap', async () => {
    const video = await queueVideo(db, { projectId: project }, async () => {})
    const make = vi.fn(async (_prompt: string, target: string) => writeFile(target, 'mp4'))
    const generator = { available: async () => true, make }
    const write = vi.fn(async (prompt: { system: string }) => {
      expect(prompt.system).toContain('GEN')
      return {
        ...script,
        scenes: [
          {
            shot: 'GEN',
            prompt: 'A laptop on a desk at night, its screen glowing, slow push in',
            caption: 'Your agent is stuck here.',
          },
          ...script.scenes.slice(1),
        ],
      }
    })
    await runMakeVideo(video.id, ctx(), {
      ...story,
      review: passing,
      renderer: fakeRenderer(),
      write,
      dir,
      generator,
    })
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
      ...story,
      review: passing,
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
        ...story,
        review: passing,
        renderer: fakeRenderer('hyperframes render failed: out of memory'),
        write: async () => script,
        dir,
      }),
    ).rejects.toThrow('out of memory')
    const [row] = await db.select().from(schema.videos).where(eq(schema.videos.id, video.id))
    expect(row).toMatchObject({ state: 'failed', variants: [] })
    expect(row!.error).toContain('out of memory')
  })

  it('fails a video whose render fails a quality check, and names the check', async () => {
    const video = await queueVideo(db, { projectId: project }, async () => {})
    const checks: RenderCheck[] = [
      { check: 'duration', status: 'pass', detail: '21.5 s, channel range 15 to 60 s' },
      {
        check: 'legibility',
        status: 'fail',
        detail: 'median text height under 8.0 pt in 7 of 11 frames',
      },
    ]
    await expect(
      runMakeVideo(video.id, ctx(), {
        ...story,
        review: passing,
        renderer: fakeRenderer(undefined, checks),
        write: async () => script,
        dir,
      }),
    ).rejects.toThrow(VideoQualityError)
    const [row] = await db.select().from(schema.videos).where(eq(schema.videos.id, video.id))
    expect(row).toMatchObject({ state: 'failed', variants: [] })
    expect(row!.error).toContain('9:16')
    expect(row!.error).toContain('legibility: median text height under 8.0 pt in 7 of 11 frames')
  })

  it('keeps the checks of every rendered ratio with the video', async () => {
    const video = await queueVideo(db, { projectId: project }, async () => {})
    await runMakeVideo(video.id, ctx(), {
      ...story,
      review: passing,
      renderer: fakeRenderer(),
      write: async () => script,
      dir,
    })
    const [row] = await db.select().from(schema.videos).where(eq(schema.videos.id, video.id))
    expect(row!.variants.map((v) => v.checks)).toEqual([PASSED, PASSED, PASSED])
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

    async function activateKit(projectId: string, fontAssetId: string, logoAssetId?: string) {
      const kit = testKit()
      const withFont: BrandKit = {
        ...kit,
        logos: logoAssetId ? { onLight: logoAssetId } : {},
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
      const write = vi.fn(async (prompt: { system: string }, _shots: Shot[], opts) => {
        for (const item of [...BANNED, ...MOTION]) expect(prompt.system).toContain(item)
        expect(prompt.system).not.toContain('design guide')
        expect(opts).toEqual({ generated: false, kit: true, voice: false, story: true })
        return kitScript
      })

      await runMakeVideo(video.id, ctx(), {
        ...story,
        review: passing,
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

    it("ends every ratio on the kit's logo for a light video", async () => {
      const projectId = await kitProject('kit-logo')
      const logo = await storeAsset(db, {
        projectId,
        kind: 'logo',
        mimeType: 'image/png',
        fileName: 'logo.png',
        bytes: Buffer.from('logo-bytes'),
      })
      await activateKit(projectId, (await storeHanken(projectId)).id, logo.id)
      const video = await queueVideo(db, { projectId }, async () => {})

      await runMakeVideo(video.id, ctx(), {
        ...story,
        review: passing,
        renderer: fakeRenderer(),
        write: async () => kitScript,
        dir,
        generator: { off: 'FAL_KEY is not set' },
      })

      for (const ratio of ['9x16', '1x1', '16x9']) {
        const html = await readFile(join(dir, video.id, ratio, 'index.html'), 'utf8')
        expect(html).toContain('<img class="logo" src="brand-logo.png"')
        expect(await readFile(join(dir, video.id, ratio, 'brand-logo.png'), 'utf8')).toBe(
          'logo-bytes',
        )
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
        ...story,
        review: passing,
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
        runMakeVideo(video.id, ctx(), {
          ...story,
          review: passing,
          renderer: fakeRenderer(),
          write,
          dir,
        }),
      ).rejects.toThrow(BrandFontError)

      expect(write).not.toHaveBeenCalled()
      const [row] = await db.select().from(schema.videos).where(eq(schema.videos.id, video.id))
      expect(row).toMatchObject({ state: 'failed', variants: [] })
      expect(row!.error).toContain(asset.id)
    })
    describe('in the studio', () => {
      const REPO = { owner: 'acme', name: 'site', base: 'workspace', token: 'repo-token' }
      const siteRepo = vi.fn(async () => REPO)
      const film = (over: Partial<StudioResult> = {}): StudioResult => ({
        video: new Uint8Array([1, 2, 3, 4]),
        seconds: 25,
        commit: 'f27a9b3c0de',
        checks: [{ check: 'loudness', status: 'pass', detail: '-14.0 LUFS' }],
        onscreen: [{ at: 1, text: 'From your machine to production.' }],
        notes: '',
        stills: [{ at: 0.5, png: new Uint8Array([9]) }],
        elapsed: 1500,
        ...over,
      })
      const studioWith = (make: Studio['make']) => ({ make: vi.fn(make) })

      async function kitVideo() {
        const projectId = await kitProject('studio')
        await activateKit(projectId, (await storeHanken(projectId)).id)
        return queueVideo(db, { projectId, topic: 'git push to production' }, async () => {})
      }

      it('keeps the 9:16 film the studio made, with what it measured and which engine made it', async () => {
        const video = await kitVideo()
        const studio = studioWith(async () => film())
        const renderer = fakeRenderer()

        const result = await runMakeVideo(video.id, ctx(), {
          ...story,
          review: passing,
          renderer,
          dir,
          studio,
          siteRepo,
        })

        expect(result).toBe('The studio made "git push to production" in 9:16 (25 s).')
        const [row] = await db.select().from(schema.videos).where(eq(schema.videos.id, video.id))
        expect(row!.state).toBe('ready')
        expect(row!.variants.map((v) => [v.ratio, v.file, v.bytes])).toEqual([
          ['9:16', '9x16.mp4', 4],
        ])
        expect(row!.variants[0]!.checks!.map((c) => c.check)).toEqual(['loudness', 'engine'])
        expect(await readFile(join(dir, video.id, '9x16.mp4'))).toEqual(Buffer.from([1, 2, 3, 4]))
        expect(renderer.render).not.toHaveBeenCalled()
      })

      it("plans the film's story with the week's trend brief among its sources", async () => {
        const video = await kitVideo()
        const planStory = vi.fn(async (_input: { sources: string }) => PLAN)

        await runMakeVideo(video.id, ctx(), {
          ...story,
          planStory,
          review: passing,
          renderer: fakeRenderer(),
          dir,
          studio: studioWith(async () => film()),
          siteRepo,
        })

        expect(planStory.mock.calls[0]![0].sources).toContain(TRENDS)
      })

      it('plans the film toward the project call to action and keeps the plan on the video', async () => {
        const video = await kitVideo()
        await db
          .update(schema.projects)
          .set({ videoCtaUrl: 'https://acme.example/#waitlist' })
          .where(eq(schema.projects.id, video.projectId))
        const planStory = vi.fn(async (_input: { ctaUrl: string }) => PLAN)

        await runMakeVideo(video.id, ctx(), {
          ...story,
          planStory,
          review: passing,
          renderer: fakeRenderer(),
          dir,
          studio: studioWith(async () => film()),
          siteRepo,
        })

        expect(planStory.mock.calls[0]![0].ctaUrl).toBe('https://acme.example/#waitlist')
        const [row] = await db.select().from(schema.videos).where(eq(schema.videos.id, video.id))
        expect(row!.script).toEqual(PLAN)
      })

      it('clones the base branch of the project repository with its token', async () => {
        const video = await kitVideo()
        const studio = studioWith(async () => film())

        await runMakeVideo(video.id, ctx(), {
          ...story,
          review: passing,
          renderer: fakeRenderer(),
          dir,
          studio,
          siteRepo,
        })

        expect(studio.make.mock.calls[0]![0].repo).toEqual({
          owner: 'acme',
          name: 'site',
          ref: 'workspace',
          token: 'repo-token',
        })
      })

      it('falls back to the render service when the studio fails, and says why on the video', async () => {
        const video = await kitVideo()
        const studio = studioWith(async () => {
          throw new StudioError('The studio failed: Codex stopped with exit 1')
        })

        await runMakeVideo(video.id, ctx(), {
          ...story,
          review: passing,
          renderer: fakeRenderer(),
          write: async () => kitScript,
          dir,
          studio,
          siteRepo,
        })

        const [row] = await db.select().from(schema.videos).where(eq(schema.videos.id, video.id))
        expect(row!.variants.map((v) => v.ratio)).toEqual(['9:16', '1:1', '16:9'])
        expect(row!.variants[0]!.checks).toContainEqual({
          check: 'engine',
          status: 'warn',
          detail:
            'The studio could not make this video, so the render service did: The studio failed: Codex stopped with exit 1',
        })
      })

      it('does not keep a film that failed a blocking check, and names the check', async () => {
        const video = await kitVideo()
        const studio = studioWith(async () =>
          film({
            checks: [
              {
                check: 'numbers',
                status: 'fail',
                detail: 'Not in the repository as written: 999 (at 7.5 s)',
              },
            ],
          }),
        )

        await runMakeVideo(video.id, ctx(), {
          ...story,
          review: passing,
          renderer: fakeRenderer(),
          write: async () => kitScript,
          dir,
          studio,
          siteRepo,
        })

        const [row] = await db.select().from(schema.videos).where(eq(schema.videos.id, video.id))
        const engine = row!.variants[0]!.checks!.find((c) => c.check === 'engine')
        expect(engine!.detail).toContain(
          'numbers: Not in the repository as written: 999 (at 7.5 s)',
        )
      })

      it('keeps what the kit review found in the stills as warnings on the film', async () => {
        const video = await kitVideo()
        const review = vi.fn(async (_input: { system: string }): Promise<StillReview> => ({
          verdict: 'fix',
          problems: [{ part: 'still 1', what: 'A glowing 3D cube', fix: 'Use the sandbox symbol' }],
        }))

        await runMakeVideo(video.id, ctx(), {
          ...story,
          review,
          renderer: fakeRenderer(),
          dir,
          studio: studioWith(async () => film()),
          siteRepo,
        })

        expect(review.mock.calls[0]![0].system).toContain(
          'The brand never shows: robots; stock handshakes',
        )
        const [row] = await db.select().from(schema.videos).where(eq(schema.videos.id, video.id))
        expect(row!.variants[0]!.checks).toContainEqual({
          check: 'review',
          status: 'warn',
          detail: 'still 1: A glowing 3D cube',
        })
      })

      it('uses the render service, saying so, when the project has no repository for the studio', async () => {
        const video = await kitVideo()
        const studio = studioWith(async () => film())

        await runMakeVideo(video.id, ctx(), {
          ...story,
          review: passing,
          renderer: fakeRenderer(),
          write: async () => kitScript,
          dir,
          studio,
          siteRepo: async () => ({
            missing: 'Project "studio" has no GitHub repository connected.',
          }),
        })

        expect(studio.make).not.toHaveBeenCalled()
        const [row] = await db.select().from(schema.videos).where(eq(schema.videos.id, video.id))
        expect(row!.variants[0]!.checks).toContainEqual(
          expect.objectContaining({
            check: 'engine',
            detail: expect.stringContaining('has no GitHub repository connected'),
          }),
        )
      })
    })
  })
})
