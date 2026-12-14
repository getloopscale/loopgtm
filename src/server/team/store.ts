import { and, eq } from 'drizzle-orm'

import type { Database } from '../db'
import { drafts, projectMembers, projects } from '../db/schema'

export type Role = 'viewer' | 'editor'
export type ProjectLanguage = 'en' | 'pt-BR'
export const LANGUAGES: readonly ProjectLanguage[] = ['en', 'pt-BR']

/** A request the store refuses, with the reason the interface shows. */
export class TeamError extends Error {}

/** GitHub logins: letters, digits and single hyphens, at most 39 characters. */
const GITHUB_LOGIN = /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/

function normalLogin(login: string) {
  const normal = login.trim().toLowerCase()
  if (!GITHUB_LOGIN.test(normal)) throw new TeamError(`"${login}" is not a GitHub login`)
  return normal
}

/** Adds a login to a project, or changes its role when it is there already. */
export async function inviteMember(
  db: Database,
  input: { projectId: string; login: string; role: Role },
) {
  const login = normalLogin(input.login)
  const [row] = await db
    .insert(projectMembers)
    .values({ projectId: input.projectId, login, role: input.role })
    .onConflictDoUpdate({
      target: [projectMembers.projectId, projectMembers.login],
      set: { role: input.role },
    })
    .returning()
  return row!
}

export async function removeMember(db: Database, projectId: string, login: string) {
  await db
    .delete(projectMembers)
    .where(
      and(eq(projectMembers.projectId, projectId), eq(projectMembers.login, login.toLowerCase())),
    )
}

export async function listMembers(db: Database, projectId: string) {
  return db
    .select()
    .from(projectMembers)
    .where(eq(projectMembers.projectId, projectId))
    .orderBy(projectMembers.login)
}

/** The role of a login on a project, or null when it was not invited. */
export async function roleIn(db: Database, projectId: string, login: string): Promise<Role | null> {
  const [row] = await db
    .select({ role: projectMembers.role })
    .from(projectMembers)
    .where(
      and(eq(projectMembers.projectId, projectId), eq(projectMembers.login, login.toLowerCase())),
    )
  return row?.role ?? null
}

/** Each project a login was invited to, with its role there. */
export async function memberRoles(db: Database, login: string) {
  return db
    .select({ projectId: projectMembers.projectId, role: projectMembers.role })
    .from(projectMembers)
    .where(eq(projectMembers.login, login.toLowerCase()))
}

/** The projects a login was invited to. */
export async function memberProjects(db: Database, login: string): Promise<string[]> {
  const rows = await db
    .select({ projectId: projectMembers.projectId })
    .from(projectMembers)
    .where(eq(projectMembers.login, login.toLowerCase()))
  return rows.map((r) => r.projectId)
}

/** The project a queue card belongs to, or null when there is no such card. */
export async function projectOfDraft(db: Database, draftId: string): Promise<string | null> {
  const [row] = await db
    .select({ projectId: drafts.projectId })
    .from(drafts)
    .where(eq(drafts.id, draftId))
  return row?.projectId ?? null
}

export async function setProjectLanguage(
  db: Database,
  projectId: string,
  language: ProjectLanguage,
) {
  const [row] = await db
    .update(projects)
    .set({ language })
    .where(eq(projects.id, projectId))
    .returning()
  return row
}

/** Sets the language of the project's LinkedIn posts; null makes them follow the project's. */
export async function setLinkedinLanguage(
  db: Database,
  projectId: string,
  linkedinLanguage: ProjectLanguage | null,
) {
  const [row] = await db
    .update(projects)
    .set({ linkedinLanguage })
    .where(eq(projects.id, projectId))
    .returning()
  return row
}

/** Sets the LinkedIn company page the bots post on, by its id or name; null posts on the profile. */
export async function setLinkedinPage(
  db: Database,
  projectId: string,
  linkedinPage: string | null,
) {
  const [row] = await db
    .update(projects)
    .set({ linkedinPage })
    .where(eq(projects.id, projectId))
    .returning()
  return row
}

/** Turns on or off the LinkedIn post every published article gets on its own. */
export async function setLinkedinArticleSummaries(
  db: Database,
  projectId: string,
  linkedinArticleSummaries: boolean,
) {
  const [row] = await db
    .update(projects)
    .set({ linkedinArticleSummaries })
    .where(eq(projects.id, projectId))
    .returning()
  return row
}

/** The language of a project, English when the project is gone. */
export async function projectLanguage(db: Database, projectId: string): Promise<ProjectLanguage> {
  const [row] = await db
    .select({ language: projects.language })
    .from(projects)
    .where(eq(projects.id, projectId))
  return row?.language === 'pt-BR' ? 'pt-BR' : 'en'
}

/** At most this many characters in a project's team rules; the bot prompt keeps the same limit. */
export const TEAM_RULES_MAX = 4000

/**
 * Sets how the project's bots work, in the owner's words. Null goes back to LoopGTM's default rules;
 * an empty text leaves the team with none. Returns null when the project is gone.
 */
export async function setTeamRules(db: Database, projectId: string, rules: string | null) {
  const text = rules === null ? null : rules.trim()
  if (text !== null && text.length > TEAM_RULES_MAX) {
    throw new TeamError(
      `The team rules have ${text.length} characters; they fit in ${TEAM_RULES_MAX}`,
    )
  }
  const [row] = await db
    .update(projects)
    .set({ teamRules: text })
    .where(eq(projects.id, projectId))
    .returning({ teamRules: projects.teamRules })
  return row ?? null
}

/** The owner's team rules of a project: null when it keeps the default, or when it is gone. */
export async function teamRules(db: Database, projectId: string): Promise<string | null> {
  const [row] = await db
    .select({ teamRules: projects.teamRules })
    .from(projects)
    .where(eq(projects.id, projectId))
  return row?.teamRules ?? null
}

/**
 * Turns the project's autopilot on or off: blog cards publish alone and reach the live site, and
 * social cards go to the owner in Slack. Returns null when the project is gone.
 */
export async function setAutopilot(db: Database, projectId: string, on: boolean) {
  const [row] = await db
    .update(projects)
    .set({ autopilot: on })
    .where(eq(projects.id, projectId))
    .returning({ autopilot: projects.autopilot })
  return row ?? null
}

/** Whether the project is on autopilot; false when it is gone. */
export async function autopilot(db: Database, projectId: string): Promise<boolean> {
  const [row] = await db
    .select({ autopilot: projects.autopilot })
    .from(projects)
    .where(eq(projects.id, projectId))
  return row?.autopilot ?? false
}
