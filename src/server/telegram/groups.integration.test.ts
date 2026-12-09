import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import {
  createInvite,
  INVITE_TTL_MS,
  inviteLink,
  linkChat,
  linkedChat,
  listLinkedChats,
  moveLinkedChat,
  newInviteCode,
  unlinkChat,
} from './groups'

const url = process.env.DATABASE_URL

describe('an invite code', () => {
  it('fits what Telegram allows in a startgroup link, and is new every time', () => {
    const code = newInviteCode()
    expect(code).toMatch(/^[A-Za-z0-9_-]{24}$/)
    expect(newInviteCode()).not.toBe(code)
  })

  it('goes in a link that adds the bot to a group', () => {
    expect(inviteLink('loopgtm_bot', 'abc')).toBe('https://t.me/loopgtm_bot?startgroup=abc')
  })
})

describe.skipIf(!url)('linking a Telegram group to a project', () => {
  let pool: pg.Pool
  let db: Database
  let first: string
  let second: string
  // Ids no real chat has, so parallel runs never meet.
  const chat = -(Date.now() * 10 + 1)
  const other = chat - 1

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const made = await db
      .insert(schema.projects)
      .values([
        { name: 'Group one', siteUrl: `https://group-one-${Date.now()}.example/` },
        { name: 'Group two', siteUrl: `https://group-two-${Date.now()}.example/` },
      ])
      .returning()
    first = made[0]!.id
    second = made[1]!.id
  })

  afterAll(async () => {
    await db.delete(schema.projects).where(eq(schema.projects.id, first))
    await db.delete(schema.projects).where(eq(schema.projects.id, second))
    await pool.end()
  })

  it('links the group the code is sent in, and remembers who linked it', async () => {
    const { code } = await createInvite(db, first)
    const result = await linkChat(db, { code, chatId: chat, title: 'Growth', linkedBy: 42 })
    expect(result).toEqual({ kind: 'linked', projectId: first, projectName: 'Group one' })
    expect(await linkedChat(db, chat)).toEqual({ projectId: first, linkedBy: 42 })
    expect((await listLinkedChats(db, first)).map((c) => c.title)).toEqual(['Growth'])
  })

  it('links nothing with a code that was used already', async () => {
    const { code } = await createInvite(db, first)
    await linkChat(db, { code, chatId: other, title: 'Other', linkedBy: 42 })
    await unlinkChat(db, first, other)
    expect(await linkChat(db, { code, chatId: other, title: 'Other', linkedBy: 43 })).toEqual({
      kind: 'expired',
    })
    expect(await linkedChat(db, other)).toBeNull()
  })

  it('links nothing with a code past its hour, or one never made', async () => {
    const made = new Date('2026-01-01T00:00:00Z')
    const { code } = await createInvite(db, first, made)
    const late = new Date(made.getTime() + INVITE_TTL_MS + 1)
    expect(await linkChat(db, { code, chatId: other, title: 'x', linkedBy: 42 }, late)).toEqual({
      kind: 'expired',
    })
    expect(
      await linkChat(db, { code: 'not-a-code', chatId: other, title: 'x', linkedBy: 42 }),
    ).toEqual({ kind: 'expired' })
  })

  it('moves a linked group to the project of a newer code', async () => {
    const { code } = await createInvite(db, second)
    await linkChat(db, { code, chatId: chat, title: 'Growth team', linkedBy: 42 })
    expect(await linkedChat(db, chat)).toEqual({ projectId: second, linkedBy: 42 })
    expect(await listLinkedChats(db, first)).toEqual([])
  })

  it("unlinks only a group of the project, not another project's", async () => {
    expect(await unlinkChat(db, first, chat)).toBe(false)
    expect(await unlinkChat(db, second, chat)).toBe(true)
    expect(await linkedChat(db, chat)).toBeNull()
  })

  it('follows a group that became a supergroup, with its threads, topics included', async () => {
    const { code } = await createInvite(db, first)
    await linkChat(db, { code, chatId: chat, title: 'Growth', linkedBy: 42 })
    const [bot] = await db
      .insert(schema.bots)
      .values({
        projectId: first,
        handle: 'mover',
        name: 'Mover',
        stage: 'measurement',
        role: 'r',
        voice: 'v',
        instructions: 'i',
        tools: [],
        tasks: [],
      })
      .returning()
    const said = (chatKey: string) => ({
      botId: bot!.id,
      role: 'owner',
      channel: 'group',
      chatKey,
      text: 'hi',
    })
    await db
      .insert(schema.botMessages)
      .values([said(`telegram:${chat}`), said(`telegram:${chat}:7`)])

    expect(await moveLinkedChat(db, chat, other)).toBe(true)

    expect(await linkedChat(db, chat)).toBeNull()
    expect(await linkedChat(db, other)).toEqual({ projectId: first, linkedBy: 42 })
    const keys = await db
      .select({ chatKey: schema.botMessages.chatKey })
      .from(schema.botMessages)
      .where(eq(schema.botMessages.botId, bot!.id))
    expect(keys.map((k) => k.chatKey).sort()).toEqual([`telegram:${other}`, `telegram:${other}:7`])
  })

  it('moves nothing for a group nobody linked, and is done once the group moved', async () => {
    expect(await moveLinkedChat(db, chat, other)).toBe(false)
    expect(await linkedChat(db, other)).toEqual({ projectId: first, linkedBy: 42 })
    await unlinkChat(db, first, other)
  })

  it('keeps the link someone made in the supergroup before the move arrived', async () => {
    const old = await createInvite(db, first)
    await linkChat(db, { code: old.code, chatId: chat, title: 'Growth', linkedBy: 42 })
    const fresh = await createInvite(db, second)
    await linkChat(db, { code: fresh.code, chatId: other, title: 'Growth', linkedBy: 43 })

    expect(await moveLinkedChat(db, chat, other)).toBe(true)

    expect(await linkedChat(db, chat)).toBeNull()
    expect(await linkedChat(db, other)).toEqual({ projectId: second, linkedBy: 43 })
    await unlinkChat(db, second, other)
  })
})
