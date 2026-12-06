import { randomBytes } from 'node:crypto'

import { and, desc, eq, gt, isNull } from 'drizzle-orm'

import type { Database } from '../db'
import { projects, telegramChats, telegramInvites } from '../db/schema'

/** How long an invite link works: long enough to open Telegram and pick a group. */
export const INVITE_TTL_MS = 60 * 60 * 1000

/**
 * A new invite code: 24 characters of letters, digits, `_` and `-`, which is what Telegram allows
 * in a `startgroup` parameter (at most 64), from 18 random bytes, so it cannot be guessed.
 */
export function newInviteCode(): string {
  return randomBytes(18).toString('base64url')
}

/** The link that opens Telegram, lets the owner pick a group and adds the bot with the code. */
export function inviteLink(botUsername: string, code: string): string {
  return `https://t.me/${botUsername}?startgroup=${code}`
}

/** Makes a one-time invite for a project, which expires after {@link INVITE_TTL_MS}. */
export async function createInvite(db: Database, projectId: string, now = new Date()) {
  const code = newInviteCode()
  const expiresAt = new Date(now.getTime() + INVITE_TTL_MS)
  await db.insert(telegramInvites).values({ code, projectId, expiresAt })
  return { code, expiresAt }
}

/** What happened to a `/start <code>` sent in a group. */
export type LinkResult =
  { kind: 'linked'; projectId: string; projectName: string } | { kind: 'expired' }

/**
 * Links a Telegram group to the project of an invite, using the invite up. A code that is unknown,
 * used or expired links nothing. A group linked before moves to the new project: whoever holds a
 * fresh code from the app is the owner.
 */
export async function linkChat(
  db: Database,
  input: { code: string; chatId: number; title: string; linkedBy: number },
  now = new Date(),
): Promise<LinkResult> {
  return db.transaction(async (tx) => {
    const [invite] = await tx
      .update(telegramInvites)
      .set({ usedAt: now })
      .where(
        and(
          eq(telegramInvites.code, input.code),
          isNull(telegramInvites.usedAt),
          gt(telegramInvites.expiresAt, now),
        ),
      )
      .returning({ projectId: telegramInvites.projectId })
    if (!invite) return { kind: 'expired' }
    const [project] = await tx
      .select({ name: projects.name })
      .from(projects)
      .where(eq(projects.id, invite.projectId))
    if (!project) return { kind: 'expired' }
    const row = {
      projectId: invite.projectId,
      title: input.title,
      linkedBy: input.linkedBy,
      linkedAt: now,
    }
    await tx
      .insert(telegramChats)
      .values({ chatId: input.chatId, ...row })
      .onConflictDoUpdate({ target: telegramChats.chatId, set: row })
    return { kind: 'linked', projectId: invite.projectId, projectName: project.name }
  })
}

/** The project a group is linked to, or null for a group nobody linked. */
export async function linkedChat(db: Database, chatId: number) {
  const [row] = await db
    .select({ projectId: telegramChats.projectId, linkedBy: telegramChats.linkedBy })
    .from(telegramChats)
    .where(eq(telegramChats.chatId, chatId))
  return row ?? null
}

/** The groups linked to a project, newest first. */
export async function listLinkedChats(db: Database, projectId: string) {
  return db
    .select({
      chatId: telegramChats.chatId,
      title: telegramChats.title,
      linkedAt: telegramChats.linkedAt,
    })
    .from(telegramChats)
    .where(eq(telegramChats.projectId, projectId))
    .orderBy(desc(telegramChats.linkedAt))
}

/** Unlinks a group from a project; true when it was linked to it. */
export async function unlinkChat(db: Database, projectId: string, chatId: number) {
  const removed = await db
    .delete(telegramChats)
    .where(and(eq(telegramChats.projectId, projectId), eq(telegramChats.chatId, chatId)))
    .returning({ chatId: telegramChats.chatId })
  return removed.length > 0
}
