// Adapted from getloopscale/loopfactory (Apache-2.0), src/server/panel/policy.ts. See NOTICE.
import type { RoutePolicyInput } from 'loopzero/server/define'

import { getDb } from '../db'
import { memberProjects, projectOfDraft, roleIn } from '../team/store'

/** A route's subject, or the `ctx.subject` a handler sees, which LoopZero types loosely. */
type Subject = unknown

const MEMBER_PREFIX = 'github:'
const refuse = (reason: string) => ({ allowed: false as const, reason })

/** The subject `server/context.ts` builds for a signed-in team member. */
export const memberSubject = (login: string) => ({ id: `${MEMBER_PREFIX}${login.toLowerCase()}` })

const idOf = (subject: Subject) => (subject as { id?: unknown } | null | undefined)?.id
const isOwner = (subject: Subject) => idOf(subject) === 'owner'

/** The GitHub login of a signed-in team member, or null for the owner and for anyone else. */
export function memberLogin(subject: Subject): string | null {
  const id = idOf(subject)
  return typeof id === 'string' && id.startsWith(MEMBER_PREFIX)
    ? id.slice(MEMBER_PREFIX.length)
    : null
}

/** Only the signed-in owner: settings, connections, spending and who gets in. */
export const ownerOnly = ({ subject }: Pick<RoutePolicyInput, 'subject'>) =>
  isOwner(subject) ? true : refuse('only the owner can do this')

/** The owner or any team member; the handler then shows only the member's projects. */
export const signedIn = ({ subject }: Pick<RoutePolicyInput, 'subject'>) =>
  isOwner(subject) || memberLogin(subject) ? true : refuse('sign in to the panel')

async function projectRole(subject: Subject, projectId: unknown) {
  if (isOwner(subject)) return 'owner' as const
  const login = memberLogin(subject)
  if (!login || typeof projectId !== 'string') return null
  return roleIn(getDb(), projectId, login)
}

/** Reads one project (`params.id`): the owner, or anyone invited to it. */
export const viewProject = async ({ subject, params }: RoutePolicyInput) =>
  (await projectRole(subject, (params as { id?: unknown })?.id))
    ? true
    : refuse('you were not invited to this project')

/** Acts on one project (`params.id`): the owner, or an editor of it. */
export const editProject = async ({ subject, params }: RoutePolicyInput) => {
  const role = await projectRole(subject, (params as { id?: unknown })?.id)
  return role === 'owner' || role === 'editor'
    ? true
    : refuse('only an editor of this project can do this')
}

/** Decides on one queue card (`params.id`): the owner, or an editor of the card's project. */
export const editCard = async ({ subject, params }: RoutePolicyInput) => {
  if (isOwner(subject)) return true
  const id = (params as { id?: unknown })?.id
  if (!memberLogin(subject) || typeof id !== 'string') return refuse('sign in to the panel')
  const projectId = await projectOfDraft(getDb(), id)
  const role = projectId ? await projectRole(subject, projectId) : null
  return role === 'editor' ? true : refuse('only an editor of this project can do this')
}

/** The projects a subject may see: null for all of them (the owner). */
export async function visibleProjects(subject: Subject): Promise<string[] | null> {
  if (isOwner(subject)) return null
  const login = memberLogin(subject)
  return login ? memberProjects(getDb(), login) : []
}
