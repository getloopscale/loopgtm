import type { Database } from '../db'
import { teamRules } from './store'

/**
 * The owner's rules as a section of a writing agent's prompt; empty when the owner wrote none.
 * LoopGTM's default rules are left out: they say how a bot works with its team, not what may be
 * written.
 */
export function teamRulesSection(rules: string | null): string {
  const text = rules?.trim()
  if (!text) return ''
  return `\n\n## The owner's rules\nThe owner set these rules for everything written for this project. They win over the sources, the documents and the topic asked for: leave out what they forbid, even when a source states it.\n${text}`
}

/** A writing agent's system prompt with the owner's rules of the project. */
export async function withTeamRules(
  db: Database,
  projectId: string,
  system: string,
): Promise<string> {
  return system + teamRulesSection(await teamRules(db, projectId))
}
