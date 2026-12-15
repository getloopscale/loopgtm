import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { eq, inArray } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { setTeamRules } from '../team/store'
import {
  LinkedinPostError,
  queueLinkedinPost,
  queueXPost,
  queueXReply,
  runSocialDrafts,
  XPostError,
  XReplyError,
} from './drafts'
import { StoryRefusedError } from '../story/review'
import { acceptsStory, STORY } from '../story/story-fixture'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('the X and LinkedIn agents in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  let project: string
  let bare: string
  const ctx = () => ({ db, signal: new AbortController().signal, extendLease: async () => {} })

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const rows = await db
      .insert(schema.projects)
      .values([
        { name: 'Social', siteUrl: `https://social-${Date.now()}.example/`, language: 'pt-BR' },
        { name: 'Bare', siteUrl: `https://bare-${Date.now()}.example/` },
      ])
      .returning()
    project = rows[0]!.id
    bare = rows[1]!.id
    await db.insert(schema.documents).values([
      {
        projectId: project,
        kind: 'content-strategy',
        state: 'ready',
        content: 'Plan: posts on agent hosting.',
      },
      { projectId: project, kind: 'brand-voice', state: 'ready', content: 'Plain words.' },
    ])
  })

  afterAll(async () => {
    for (const id of [project, bare])
      if (id) await db.delete(schema.projects).where(eq(schema.projects.id, id))
    await pool?.end()
  })

  it('puts the new posts in the queue for approval, in the project language', async () => {
    const generate = vi.fn(async (_prompt: { system: string; message: string }) => [
      {
        posts: ['Agentes precisam de um lugar para rodar.\n\n#agentes #infra'],
        story: STORY,
        rationale: 'Plan: agent hosting',
      },
    ])
    expect(
      await runSocialDrafts(project, 'linkedin', ctx(), { generate, review: acceptsStory }),
    ).toBe('Queued 1 LinkedIn post for approval.')
    const cards = await db.select().from(schema.drafts).where(eq(schema.drafts.projectId, project))
    expect(cards.map((c) => [c.agent, c.channel, c.status, c.body])).toEqual([
      [
        'linkedin',
        'linkedin',
        'draft',
        'Agentes precisam de um lugar para rodar.\n\n#agentes #infra',
      ],
    ])
    expect(generate.mock.calls[0]![0].system).toContain('Brazilian Portuguese')
  })

  it('writes LinkedIn posts in the language the owner set for LinkedIn', async () => {
    await db
      .update(schema.projects)
      .set({ language: 'en', linkedinLanguage: 'pt-BR' })
      .where(eq(schema.projects.id, project))
    const generate = vi.fn(async (_prompt: { system: string; message: string }) => [
      { posts: ['Um post em português.\n\n#agentes #infra'], story: STORY, rationale: 'r' },
    ])
    await runSocialDrafts(project, 'linkedin', ctx(), { generate, review: acceptsStory })
    await db
      .update(schema.projects)
      .set({ language: 'pt-BR', linkedinLanguage: null })
      .where(eq(schema.projects.id, project))
    expect(generate.mock.calls[0]![0].system).toContain('Brazilian Portuguese')
  })

  it('draws the slides of a carousel and attaches them to the card in order', async () => {
    const slides = [1, 2, 3].map((n) => ({ heading: `Passo ${n}`, body: `Faça a coisa ${n}.` }))
    const generate = vi.fn(async () => [
      { posts: ['Um carrossel.\n\n#agentes #infra'], slides, story: STORY, rationale: 'r' },
    ])
    await runSocialDrafts(project, 'linkedin', ctx(), {
      generate,
      review: acceptsStory,
      storage: mkdtempSync(join(tmpdir(), 'slides-')),
    })
    const [card] = await db
      .select()
      .from(schema.drafts)
      .where(eq(schema.drafts.body, 'Um carrossel.\n\n#agentes #infra'))
    expect(card!.media.map((m) => m.alt)).toEqual([
      'Passo 1. Faça a coisa 1.',
      'Passo 2. Faça a coisa 2.',
      'Passo 3. Faça a coisa 3.',
    ])
    const ids = card!.media.map((m) => m.url.replace('/api/images/', ''))
    const saved = await db.select().from(schema.images).where(inArray(schema.images.id, ids))
    expect(saved.map((i) => [i.projectId, i.width, i.height])).toEqual(
      ids.map(() => [project, 1080, 1080]),
    )
  })

  it('shows the agent its recent posts on the channel', async () => {
    const generate = vi.fn(async (_prompt: { system: string; message: string }) => [
      { posts: ['Outro post.\n\n#agentes #infra'], story: STORY, rationale: 'r' },
    ])
    await runSocialDrafts(project, 'linkedin', ctx(), { generate, review: acceptsStory })
    expect(generate.mock.calls[0]![0].message).toContain('Agentes precisam de um lugar para rodar.')
  })

  it('gives the agent the rules the owner set for the team', async () => {
    const generate = vi.fn(async (_prompt: { system: string; message: string }) => [
      { posts: ['Sem preço.\n\n#agentes #infra'], story: STORY, rationale: 'r' },
    ])
    await setTeamRules(db, project, 'Never state a price.')
    await runSocialDrafts(project, 'linkedin', ctx(), { generate, review: acceptsStory })
    await setTeamRules(db, project, null)
    expect(generate.mock.calls[0]![0].system).toContain('Never state a price.')
  })

  it('refuses to write without a content strategy', async () => {
    await expect(runSocialDrafts(bare, 'x', ctx(), { generate: vi.fn() })).rejects.toThrow(
      'content strategy is not written yet',
    )
  })

  it('queues the X post a bot wrote, under the bot, for the owner to approve', async () => {
    const card = await queueXPost(
      db,
      {
        projectId: project,
        agent: 'talon',
        posts: ['We cut deploys to 40 seconds.', 'https://social.example/notes'],
        story: STORY,
        rationale: 'Monday plan: deploy speed',
      },
      { review: acceptsStory },
    )
    const [row] = await db.select().from(schema.drafts).where(eq(schema.drafts.id, card.id))
    expect(row).toMatchObject({
      agent: 'talon',
      channel: 'x',
      status: 'draft',
      body: 'We cut deploys to 40 seconds.\n\n---\n\nhttps://social.example/notes',
      payload: { thread: ['We cut deploys to 40 seconds.', 'https://social.example/notes'] },
    })
  })

  it('refuses an X post that breaks the rules, and queues nothing', async () => {
    const before = await db.select().from(schema.drafts).where(eq(schema.drafts.projectId, bare))
    await expect(
      queueXPost(
        db,
        {
          projectId: bare,
          agent: 'talon',
          posts: ['Hi #a #b'],
          story: STORY,
          rationale: 'r',
        },
        { review: acceptsStory },
      ),
    ).rejects.toThrow(XPostError)
    const after = await db.select().from(schema.drafts).where(eq(schema.drafts.projectId, bare))
    expect(after).toHaveLength(before.length)
  })

  describe('replies on X', () => {
    let replies: string
    beforeAll(async () => {
      const [p] = await db
        .insert(schema.projects)
        .values({ name: 'Replies', siteUrl: `https://replies-${Date.now()}.example/` })
        .returning()
      replies = p!.id
    })
    afterAll(async () => {
      if (replies) await db.delete(schema.projects).where(eq(schema.projects.id, replies))
    })
    const reply = (id: string, text = 'We saw the same: cold starts were 80% of it.') =>
      queueXReply(db, {
        projectId: replies,
        agent: 'talon',
        postUrl: `https://twitter.com/someone/status/${id}?s=20`,
        reply: text,
        rationale: 'They asked how others cut cold starts',
      })

    it('queues a reply to a post under the bot, with the post it answers', async () => {
      const card = await reply('100')
      const [row] = await db.select().from(schema.drafts).where(eq(schema.drafts.id, card.id))
      expect(row).toMatchObject({
        agent: 'talon',
        channel: 'x-reply',
        status: 'draft',
        title: 'Reply to @someone',
        body: 'We saw the same: cold starts were 80% of it.',
        payload: { replyTo: 'https://x.com/someone/status/100' },
      })
    })

    it('refuses a second reply to the same post', async () => {
      await expect(reply('100', 'Another angle on it.')).rejects.toThrow(/already/)
    })

    it('refuses a link, a hashtag or an address that is not a post', async () => {
      await expect(reply('101', 'See https://replies.example/notes')).rejects.toThrow(XReplyError)
      await expect(reply('102', 'Same here #devops')).rejects.toThrow(/hashtag/)
      await expect(
        queueXReply(db, {
          projectId: replies,
          agent: 'talon',
          postUrl: 'https://x.com/someone',
          reply: 'Hi',
          rationale: 'r',
        }),
      ).rejects.toThrow(/one post on X/)
    })

    it('stops at four replies a day', async () => {
      await reply('103')
      await reply('104')
      await reply('105')
      await expect(reply('106')).rejects.toThrow(/4 replies/)
    })
  })

  it('queues the LinkedIn post a bot wrote, with its link as the first comment', async () => {
    const card = await queueLinkedinPost(
      db,
      {
        projectId: project,
        agent: 'ledger',
        post: 'Como cortamos o deploy para 40 segundos.\n\nVocê mede o seu?\n\n#devops #agentes',
        link: 'https://social.example/blog/deploys/',
        story: STORY,
        rationale: 'Plano da semana: autoridade',
      },
      { review: acceptsStory },
    )
    const [row] = await db.select().from(schema.drafts).where(eq(schema.drafts.id, card.id))
    expect(row).toMatchObject({
      agent: 'ledger',
      channel: 'linkedin',
      status: 'draft',
      body: 'Como cortamos o deploy para 40 segundos.\n\nVocê mede o seu?\n\n#devops #agentes',
      payload: { comment: 'https://social.example/blog/deploys/' },
    })
  })

  it('refuses a LinkedIn post with a link in its body, and queues nothing', async () => {
    const before = await db.select().from(schema.drafts).where(eq(schema.drafts.projectId, bare))
    await expect(
      queueLinkedinPost(
        db,
        {
          projectId: bare,
          agent: 'ledger',
          post: 'Leia: https://social.example/x\n\n#a #b',
          story: STORY,
          rationale: 'r',
        },
        { review: acceptsStory },
      ),
    ).rejects.toThrow(LinkedinPostError)
    const after = await db.select().from(schema.drafts).where(eq(schema.drafts.projectId, bare))
    expect(after).toHaveLength(before.length)
  })

  it('attaches a ready video of the project to a LinkedIn post a bot wrote', async () => {
    const [video] = await db
      .insert(schema.videos)
      .values({
        projectId: project,
        state: 'ready',
        title: 'Demo',
        variants: [
          { ratio: '9:16', file: 'a.mp4', bytes: 10 },
          { ratio: '1:1', file: 'b.mp4', bytes: 10 },
        ],
      })
      .returning()

    const card = await queueLinkedinPost(
      db,
      {
        projectId: project,
        agent: 'ledger',
        post: 'Veja o time trabalhando.\n\n#agentes #infra',
        video: { id: video!.id },
        story: STORY,
        rationale: 'Plano da semana: prova',
      },
      { review: acceptsStory },
    )

    expect(card.media).toEqual([
      { url: `/api/projects/${project}/videos/${video!.id}?ratio=1:1`, alt: 'Demo' },
    ])
  })

  it('refuses a video that is not ready, or not of the project, and queues nothing', async () => {
    const [making] = await db
      .insert(schema.videos)
      .values({ projectId: project, state: 'making' })
      .returning()
    const [other] = await db
      .insert(schema.videos)
      .values({
        projectId: bare,
        state: 'ready',
        variants: [{ ratio: '1:1', file: 'b.mp4', bytes: 10 }],
      })
      .returning()
    const before = await db.select().from(schema.drafts).where(eq(schema.drafts.projectId, project))

    for (const id of [making!.id, other!.id]) {
      await expect(
        queueLinkedinPost(
          db,
          {
            projectId: project,
            agent: 'ledger',
            post: 'Veja.\n\n#a #b',
            video: { id },
            story: STORY,
            rationale: 'r',
          },
          { review: acceptsStory },
        ),
      ).rejects.toThrow(LinkedinPostError)
    }
    const after = await db.select().from(schema.drafts).where(eq(schema.drafts.projectId, project))
    expect(after).toHaveLength(before.length)
  })

  const refusing = async () => ['The hero is the company; say what the reader can do.']
  const cardsOf = async (body: string) =>
    (await db.select().from(schema.drafts).where(eq(schema.drafts.projectId, project))).filter(
      (c) => c.body === body,
    )

  it('never asks the owner about a post whose story was refused twice, and keeps the reason', async () => {
    const generate = vi.fn(async (_prompt: { system: string; message: string }) => [
      { posts: ['Temos orgulho do time.\n\n#agentes #infra'], story: STORY, rationale: 'r' },
    ])
    await runSocialDrafts(project, 'linkedin', ctx(), { generate, review: refusing })

    expect(generate).toHaveBeenCalledTimes(2)
    const [card, ...rest] = await cardsOf('Temos orgulho do time.\n\n#agentes #infra')
    expect(rest).toEqual([])
    expect(card).toMatchObject({ status: 'skipped' })
    expect(card!.skipReason).toContain('The hero is the company')
  })

  it('sends a bot its post back first, and keeps it as skipped on the last try', async () => {
    const post = { projectId: project, agent: 'talon', posts: ['We are proud.'], story: STORY }
    const input = { ...post, rationale: 'r' }
    await expect(queueXPost(db, input, { review: refusing })).rejects.toThrow(StoryRefusedError)
    expect(await cardsOf('We are proud.')).toEqual([])

    await expect(queueXPost(db, input, { review: refusing, lastTry: true })).rejects.toThrow(
      StoryRefusedError,
    )
    expect((await cardsOf('We are proud.')).map((c) => c.status)).toEqual(['skipped'])
  })

  it('keeps the story on the card the owner reads', async () => {
    const card = await queueXPost(
      db,
      {
        projectId: project,
        agent: 'talon',
        posts: ['Your afternoon is back.'],
        story: STORY,
        rationale: 'r',
      },
      { review: acceptsStory },
    )
    expect(card.payload).toMatchObject({ story: STORY })
  })
})
