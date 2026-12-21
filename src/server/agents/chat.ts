import { AgentBuilder } from 'loopzero-agents'
import { Provider } from 'loopzero-sdk'
import { z } from 'zod'

import { agentModel } from '../models/model'
import { ownerOnly } from '../panel/policy'

import { BASE_INSTRUCTIONS } from './prompts/instructions.js'
import { toolAuditHooks } from './hooks/tool-audit.js'
import { CMO_TOOLS } from './tools/cmo.js'
import { currentTimeTool } from './tools/current-time.js'
import { webTools } from './tools/web.js'

/**
 * The `chat` agent — served at `POST /api/agents/chat` and bound by `useAgent('chat')`. This file IS the
 * agent; it composes its neighbours under `agents/`: the persona in `prompts/`, capabilities in `tools/`,
 * procedures in `skills/`. Those folders are that concern, NOT extra routes — the framework's scanner
 * treats `prompts/ tools/ skills/ lib/ …` as semantic folders, so `agents/tools/weather.ts` never becomes
 * a `/api/agents/tools/weather` endpoint. Add a second agent as another `agents/<name>.ts`.
 *
 * `loopzero-sdk` runs the agent; conversation turns auto-persist per session.
 *
 * The model runs on the owner's ChatGPT subscription: `openai-chatgpt/…` is LoopZero's provider for it,
 * and its credential comes from the device login (`models/chatgpt-login.ts`), kept in LoopGTM's own
 * directory (`models/credential-home.ts`). No API key is involved. `LLM_MODEL` overrides the id.
 */
/**
 * Who may run this agent: the signed-in owner only (`server/context.ts` sets the subject). One
 * declaration covers the run, the thread routes, the approval surface and MCP.
 */
export const policy = ownerOnly

/**
 * Served over MCP at `POST /api/agents/chat/mcp` for Claude Code and other clients, with the same
 * policy. The chat starts any agent's task through `start_task`, so this one endpoint reaches them
 * all. None of its tools publishes; a draft it writes waits in the approval queue.
 */
export const mcp = true

export default AgentBuilder.create()
  .input(z.object({ message: z.string() }))
  // `LLM_MODEL` is honoured HERE, not by the framework, because this is where the model is
  // declared and this file is yours. `.env.example` documented the variable and nothing read it,
  // so setting it changed the model to exactly what it already was (#398, #408). One expression is
  // cheaper than an override path through the framework, and it keeps the value visible in the file
  // that decides it. The literal stays as the fallback: a scaffold has to run with no environment.
  .model(agentModel())
  // The server's registry has no `openai-chatgpt`; it reads the providers the agent declares.
  .plugins(Provider.builtins())
  .system(BASE_INSTRUCTIONS)
  .tools(CMO_TOOLS)
  .tool(currentTimeTool)
  // Web search, and Firecrawl page reading and crawling when its key is set (`tools/web.ts`).
  .tools(webTools())
  // Lifecycle hooks — one structured log line per tool call, with its duration. This is the
  // observability half of the wiring: without it, a slow or looping agent is something you infer
  // from a complaint instead of something you read in a log. `hooks/tool-audit.ts` explains the
  // other seven events, and why this one deliberately does not veto anything.
  .hooks(toolAuditHooks)
  .build()
