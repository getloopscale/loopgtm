import { homedir } from 'node:os'
import { join } from 'node:path'

import { and, desc, eq } from 'drizzle-orm'
import { createFileCredentialStore, type CredentialStore } from 'loopzero-gateway'

import type { Database } from '../db'
import { slackWorkspaces } from '../db/schema'

/**
 * Where each workspace's bot token is kept: one 0600 file per workspace, beside the other
 * credentials (`LOOPZERO_AUTH_HOME`, a volume in production), never in the database.
 */
export function slackTokenStore(env: NodeJS.ProcessEnv = process.env): CredentialStore {
  return createFileCredentialStore(join(env.LOOPZERO_AUTH_HOME ?? homedir(), '.loopzero', 'slack'))
}

export const tokenKey = (teamId: string) => `bot-token.${teamId}`

/** A workspace that added the app: the project its members talk to, and the bot they mention. */
export type SlackWorkspace = {
  teamId: string
  projectId: string
  name: string
  botUserId: string
}

/**
 * Links a workspace to a project, or moves it to this one: whoever adds the app from a project's
 * Setup block decides which team answers there.
 */
export async function saveWorkspace(db: Database, workspace: SlackWorkspace): Promise<void> {
  await db
    .insert(slackWorkspaces)
    .values(workspace)
    .onConflictDoUpdate({
      target: slackWorkspaces.teamId,
      set: {
        projectId: workspace.projectId,
        name: workspace.name,
        botUserId: workspace.botUserId,
        installedAt: new Date(),
      },
    })
}

export async function findWorkspace(db: Database, teamId: string): Promise<SlackWorkspace | null> {
  const [row] = await db
    .select({
      teamId: slackWorkspaces.teamId,
      projectId: slackWorkspaces.projectId,
      name: slackWorkspaces.name,
      botUserId: slackWorkspaces.botUserId,
    })
    .from(slackWorkspaces)
    .where(eq(slackWorkspaces.teamId, teamId))
  return row ?? null
}

/** The workspaces whose members talk to a project's bots, newest first. */
export async function listWorkspaces(db: Database, projectId: string) {
  return db
    .select({
      teamId: slackWorkspaces.teamId,
      name: slackWorkspaces.name,
      installedAt: slackWorkspaces.installedAt,
    })
    .from(slackWorkspaces)
    .where(eq(slackWorkspaces.projectId, projectId))
    .orderBy(desc(slackWorkspaces.installedAt))
}

/** A workspace's bot token, or null when the app is not installed there (or was disconnected). */
export async function readBotToken(store: CredentialStore, teamId: string): Promise<string | null> {
  const token = await store.get(tokenKey(teamId))
  return token ? token : null
}

/**
 * Unlinks a workspace from a project and blanks its token, so nothing answers there any more; true
 * when it was linked to that project. The app stays in the workspace until someone removes it in
 * Slack.
 */
export async function removeWorkspace(
  db: Database,
  store: CredentialStore,
  projectId: string,
  teamId: string,
): Promise<boolean> {
  const removed = await db
    .delete(slackWorkspaces)
    .where(and(eq(slackWorkspaces.projectId, projectId), eq(slackWorkspaces.teamId, teamId)))
    .returning({ teamId: slackWorkspaces.teamId })
  if (removed.length === 0) return false
  await store.set(tokenKey(teamId), '')
  return true
}
