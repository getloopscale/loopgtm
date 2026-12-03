import { tokenMatches } from './session'

/** `/api/agents/<name>/mcp`, the endpoint LoopZero serves for an agent that exports `mcp = true`. */
const MCP_PATH = /^\/api\/agents\/[^/]+\/mcp$/

type RequestLike = { url?: string; headers: Record<string, string | string[] | undefined> }

/**
 * Whether a call to an agent's MCP endpoint carries `LOOPGTM_MCP_TOKEN` as a bearer token. An MCP
 * client such as Claude Code holds no panel cookie, so this token stands in for it there and only
 * there; it has its own value so it can be changed without signing the panel out.
 */
export function ownerFromMcpToken(
  request: RequestLike,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const path = (request.url ?? '').split('?')[0]!
  if (!MCP_PATH.test(path)) return false
  const header = request.headers.authorization
  const value = Array.isArray(header) ? header[0] : header
  const match = /^bearer (.+)$/i.exec(value ?? '')
  return match ? tokenMatches(match[1]!, env.LOOPGTM_MCP_TOKEN) : false
}
