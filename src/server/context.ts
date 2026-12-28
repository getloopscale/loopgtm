// Adapted from getloopscale/loopfactory (Apache-2.0), src/server/context.ts. See NOTICE.
import { ownerFromMcpToken } from './panel/mcp-token'
import { memberSubject } from './panel/policy'
import {
  memberFromNodeRequest,
  ownerFromNodeRequest,
  profileFromNodeRequest,
} from './panel/session'

/**
 * Who is asking, for every route. LoopGTM has one owner, signed in by a cookie, and the team members
 * the owner invited, signed in by GitHub; everyone else is anonymous, and the routes that matter
 * refuse an anonymous caller (`panel/policy.ts`). An MCP client proves it is the owner with
 * `LOOPGTM_MCP_TOKEN` instead (`panel/mcp-token.ts`).
 */
export async function createContext({ request }: { request: never }) {
  const owner =
    (await ownerFromNodeRequest(request)) ||
    ownerFromMcpToken(request as unknown as Parameters<typeof ownerFromMcpToken>[0])
  // The name and photo from the sign in, for the menu; a session issued before them has none.
  const profile = await profileFromNodeRequest(request)
  if (owner) return { subject: { id: 'owner', profile } }
  const member = await memberFromNodeRequest(request)
  return member ? { subject: { ...memberSubject(member), profile } } : {}
}
