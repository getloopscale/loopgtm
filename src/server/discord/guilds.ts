import { and, desc, eq } from 'drizzle-orm'

import type { Database } from '../db'
import { discordGuilds } from '../db/schema'

/** A Discord server that added the bot: the project its members talk to. */
export type DiscordGuild = { guildId: string; projectId: string; name: string }

/**
 * Links a server to a project, or moves it to this one: whoever adds the bot from a project's Setup
 * block decides which team answers there.
 */
export async function saveGuild(db: Database, guild: DiscordGuild): Promise<void> {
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
 * The project a direct message to the bot talks to: the one project linked to Discord servers, or
 * null when none or several are, since a direct message names no server to tell them apart.
 */
export async function singleLinkedProject(db: Database): Promise<string | null> {
  const rows = await db
    .selectDistinct({ projectId: discordGuilds.projectId })
    .from(discordGuilds)
    .limit(2)
  return rows.length === 1 ? (rows[0]?.projectId ?? null) : null
}
