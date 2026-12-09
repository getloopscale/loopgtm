import { and, desc, eq, isNotNull } from 'drizzle-orm'

import type { Database } from '../db'
import { discordGuilds } from '../db/schema'

/** A Discord server that added the bot: the project its members talk to. */
export type DiscordGuild = {
  guildId: string
  projectId: string
  name: string
  /** The one channel the team answers in, with its threads, or null for any channel. */
  answerChannelId: string | null
}

/** What an install knows about a server; the channel it answers in is set later, in Setup. */
export type DiscordInstall = Omit<DiscordGuild, 'answerChannelId'>

/**
 * Links a server to a project, or moves it to this one: whoever adds the bot from a project's Setup
 * block decides which team answers there.
 */
export async function saveGuild(db: Database, guild: DiscordInstall): Promise<void> {
  await db
    .insert(discordGuilds)
    .values(guild)
    .onConflictDoUpdate({
      target: discordGuilds.guildId,
      set: { projectId: guild.projectId, name: guild.name, installedAt: new Date() },
    })
}

export async function findGuild(db: Database, guildId: string): Promise<DiscordGuild | null> {
  const [row] = await db
    .select({
      guildId: discordGuilds.guildId,
      projectId: discordGuilds.projectId,
      name: discordGuilds.name,
      answerChannelId: discordGuilds.answerChannelId,
    })
    .from(discordGuilds)
    .where(eq(discordGuilds.guildId, guildId))
  return row ?? null
}

/** The servers whose members talk to a project's bots, newest first. */
export async function listGuilds(db: Database, projectId: string) {
  return db
    .select({
      guildId: discordGuilds.guildId,
      name: discordGuilds.name,
      answerChannelId: discordGuilds.answerChannelId,
      installedAt: discordGuilds.installedAt,
    })
    .from(discordGuilds)
    .where(eq(discordGuilds.projectId, projectId))
    .orderBy(desc(discordGuilds.installedAt))
}

/** Unlinks a server from a project; true when it was linked to that project. */
export async function removeGuild(
  db: Database,
  projectId: string,
  guildId: string,
): Promise<boolean> {
  const removed = await db
    .delete(discordGuilds)
    .where(and(eq(discordGuilds.projectId, projectId), eq(discordGuilds.guildId, guildId)))
    .returning({ guildId: discordGuilds.guildId })
  return removed.length > 0
}

/**
 * Sets the one channel a project's server answers in, or null to answer anywhere again; true when
 * the server is linked to that project.
 */
export async function setGuildChannel(
  db: Database,
  projectId: string,
  guildId: string,
  answerChannelId: string | null,
): Promise<boolean> {
  const updated = await db
    .update(discordGuilds)
    .set({ answerChannelId })
    .where(and(eq(discordGuilds.projectId, projectId), eq(discordGuilds.guildId, guildId)))
    .returning({ guildId: discordGuilds.guildId })
  return updated.length > 0
}

/**
 * The project a direct message to the bot talks to: the one project linked to Discord servers, or
 * null when none or several are, since a direct message names no server to tell them apart. It is
 * null as well when a server of that project answers in one channel only: anyone in that server
 * can send the bot a direct message, so one would go around the lock.
 */
export async function singleLinkedProject(db: Database): Promise<string | null> {
  const rows = await db
    .selectDistinct({ projectId: discordGuilds.projectId })
    .from(discordGuilds)
    .limit(2)
  const projectId = rows.length === 1 ? (rows[0]?.projectId ?? null) : null
  if (projectId === null) return null
  const [locked] = await db
    .select({ guildId: discordGuilds.guildId })
    .from(discordGuilds)
    .where(and(eq(discordGuilds.projectId, projectId), isNotNull(discordGuilds.answerChannelId)))
    .limit(1)
  return locked ? null : projectId
}
