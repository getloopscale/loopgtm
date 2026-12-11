import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { DEFAULT_TEAM_RULES } from '../../../bots/agent'
import { getDb } from '../../../db'
import { editProject, viewProject } from '../../../panel/policy'
import { setTeamRules, TEAM_RULES_MAX, TeamError, teamRules } from '../../../team/store'

/**
 * How the project's bots work: the owner's own rules, or LoopGTM's default ones when the owner wrote
 * none. `custom` says which, so the Bots page can offer to go back to the default.
 */
export const GET = route()
  .policy(viewProject)
  .params(z.object({ id: z.uuid() }))
  .handler(async ({ params }) => {
    const rules = await teamRules(getDb(), params.id)
    return {
      rules: rules ?? DEFAULT_TEAM_RULES,
      custom: rules !== null,
      defaultRules: DEFAULT_TEAM_RULES,
    }
  })
  .build()

/**
 * Sets the rules every bot of the project reads before each turn. Null goes back to the default; an
 * empty text leaves the team with no rules of its own. The rules every bot keeps are not here.
 */
export const PUT = route()
  .policy(editProject)
  .params(z.object({ id: z.uuid() }))
  .body(z.object({ rules: z.string().max(TEAM_RULES_MAX).nullable() }))
  .handler(async ({ params, body }) => {
    try {
      const row = await setTeamRules(getDb(), params.id, body.rules)
      if (!row) return Response.json({ error: 'not_found' }, { status: 404 })
      return {
        rules: row.teamRules ?? DEFAULT_TEAM_RULES,
        custom: row.teamRules !== null,
        defaultRules: DEFAULT_TEAM_RULES,
      }
    } catch (error) {
      if (error instanceof TeamError) {
        return Response.json({ error: 'invalid_rules', message: error.message }, { status: 422 })
      }
      throw error
    }
  })
  .build()
