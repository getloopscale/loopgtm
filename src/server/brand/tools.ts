/**
 * The tools that read a project's brand kit and propose a change to it. A proposal never changes
 * the kit: it becomes a `brand` card in the approval queue, with before and after previews, and
 * only the owner's approval activates it. The chat passes the project; a bot's tools are bound to
 * the bot's own project, whatever the model writes.
 */
import { tool } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb, type Database } from '../db'
import { jobBackend } from '../db/job-backend'
import {
  brandPatchSchema,
  BrandProposalError,
  proposeBrandChange,
  readBrand,
  type BrandPatch,
  type QueuePreview,
} from './propose'

export type BrandToolDeps = { db: () => Database; queuePreview: QueuePreview }

/** Queues the job that draws a proposal's previews and files its approval card. */
export const backendQueuePreview: QueuePreview = (versionId, rationale) =>
  jobBackend().enqueue({
    name: 'brand-preview',
    input: { versionId, rationale },
    idempotencyKey: `brand-preview:${versionId}`,
  })

const DEFAULTS: BrandToolDeps = { db: getDb, queuePreview: backendQueuePreview }

const READ_DESCRIPTION =
  "Read the project's active brand kit: colours in light and dark, fonts, logos, cover colours, the banned imagery, the imagery and motion rules, and the shapes of a few cover symbols."

const PROPOSE_DESCRIPTION =
  "Propose a change to the project's brand kit. Send only what changes; a list you send replaces the kit's list. The kit is checked first (each colour pair needs its contrast), then the owner gets an approval card with before and after previews. The kit changes only when the owner approves it."

const rationale = z
  .string()
  .min(1)
  .max(400)
  .describe('Why the kit should change: what the owner asked, or what looks wrong today.')

async function propose(
  deps: BrandToolDeps,
  input: { projectId: string; author: string; patch: BrandPatch; rationale: string },
): Promise<string> {
  const db = deps.db()
  try {
    const version = await proposeBrandChange(db, input, deps.queuePreview)
    return `Proposed as brand kit version ${version.number}, waiting for the owner's approval:\n${version.summary}`
  } catch (error) {
    if (error instanceof BrandProposalError) {
      return `Not proposed: ${error.message}. Fix it and propose again.`
    }
    throw error
  }
}

/** `read_brand` and `propose_brand_change` for the chat, which names the project in each call. */
export function brandChatTools(deps: BrandToolDeps = DEFAULTS) {
  const projectId = z.uuid().describe('The project id, from list_projects.')
  return [
    tool('read_brand')
      .describe(READ_DESCRIPTION)
      .input(z.object({ projectId }))
      .execute(async ({ projectId }) => readBrand(deps.db(), projectId))
      .build(),
    tool('propose_brand_change')
      .describe(PROPOSE_DESCRIPTION)
      .input(z.object({ projectId, patch: brandPatchSchema, rationale }))
      .execute(async ({ projectId, patch, rationale }) =>
        propose(deps, { projectId, author: 'chat', patch, rationale }),
      )
      .build(),
  ]
}

/** The same two tools for a bot: on its own project, and its proposals carry its handle. */
export function brandBotTools(
  bot: { projectId: string; handle: string; tools: readonly string[] },
  deps: BrandToolDeps = DEFAULTS,
) {
  const tools = []
  if (bot.tools.includes('read_brand')) {
    tools.push(
      tool('read_brand')
        .describe(READ_DESCRIPTION)
        .input(z.object({}))
        .execute(async () => readBrand(deps.db(), bot.projectId))
        .build(),
    )
  }
  if (bot.tools.includes('propose_brand_change')) {
    tools.push(
      tool('propose_brand_change')
        .describe(PROPOSE_DESCRIPTION)
        .input(z.object({ patch: brandPatchSchema, rationale }))
        .execute(async ({ patch, rationale }) =>
          propose(deps, {
            projectId: bot.projectId,
            author: `bot:${bot.handle}`,
            patch,
            rationale,
          }),
        )
        .build(),
    )
  }
  return tools
}
