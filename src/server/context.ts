// Adapted from getloopscale/aifactory (Apache-2.0), src/server/context.ts. See NOTICE.
import { ownerFromNodeRequest } from './panel/session'

/**
 * Who is asking, for every route. LoopGTM has one owner, signed in by a cookie; everyone else is
 * anonymous, and the routes that matter refuse an anonymous caller (`panel/policy.ts`).
 */
export async function createContext({ request }: { request: never }) {
  return (await ownerFromNodeRequest(request)) ? { subject: { id: 'owner' } } : {}
}
