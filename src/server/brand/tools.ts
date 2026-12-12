/**
 * The tools that read a project's brand kit and propose a change to it. A proposal never changes
 * the kit: it becomes a `brand` card in the approval queue, with before and after previews, and
 * only the owner's approval activates it. The chat passes the project; a bot's tools are bound to
 * the bot's own project, whatever the model writes.
 */
import { tool } from 'loopzero/server/define'
import { z } from 'zod'

import { brandShapeSchema } from '../../shared/brand'
import { getDb, type Database } from '../db'
import { jobBackend } from '../db/job-backend'
import {
  brandPatchSchema,
  BrandProposalError,
  proposeBrandChange,
  proposeSymbol,
  readBrand,
  type BrandPatch,
  type QueuePreview,
} from './propose'

export type BrandToolDeps = { db: () => Database; queuePreview: QueuePreview }

/** Queues the job that draws a proposal's previews and files its approval card. */
export const backendQueuePreview: QueuePreview = (versionId, rationale, coverSymbol) =>
  jobBackend().enqueue({
    name: 'brand-preview',
    input: { versionId, rationale, ...(coverSymbol ? { coverSymbol } : {}) },
    idempotencyKey: `brand-preview:${versionId}`,
  })

const DEFAULTS: BrandToolDeps = { db: getDb, queuePreview: backendQueuePreview }

const READ_DESCRIPTION =
  "Read the project's active brand kit: colours in light and dark, fonts, logos, cover colours, the banned imagery, the imagery and motion rules, and the shapes of a few cover symbols."

const PROPOSE_DESCRIPTION =
  "Propose a change to the project's brand kit. Send only what changes; a list you send replaces the kit's list. The kit is checked first (each colour pair needs its contrast), then the owner gets an approval card with before and after previews. The kit changes only when the owner approves it."

const SYMBOL_DESCRIPTION =
  "Propose a new hand drawn cover symbol for the project's brand kit. Draw it as shapes on a 400 by 400 canvas, at the scale of the symbols read_brand shows; never send SVG. The server picks its seed, checks the shapes and gives the owner an approval card with a sample cover of the symbol. The symbol joins the kit only when the owner approves it."

/**
 * The symbol as the model sends it. Only the field types are checked here, so a symbol that breaks
 * the kit's rules (41 shapes, a coordinate past 400) reaches `proposeSymbol` and comes back as
 * "Not proposed: …", which the model can act on. The shape format is spelled out from the schema.
 */
const symbolInput = {
  name: z.string().describe('Lowercase words joined by hyphens, not a name the kit already has.'),
  meaning: z.string().describe('What the symbol stands for, up to 120 characters.'),
  alt: z.string().describe('What the symbol shows, for a screen reader, 5 to 200 characters.'),
  shapes: z
    .array(z.unknown())
    .describe(
      `1 to 40 shapes, drawn in order. fill names a colour role of the kit. Each shape matches this JSON schema: ${JSON.stringify(z.toJSONSchema(brandShapeSchema))}`,
    ),
}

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

async function draw(
  deps: BrandToolDeps,
  input: { projectId: string; author: string; symbol: unknown },
): Promise<string> {
  try {
    const version = await proposeSymbol(deps.db(), input, deps.queuePreview)
    return `Proposed as brand kit version ${version.number}, waiting for the owner's approval: ${version.summary}`
  } catch (error) {
    if (error instanceof BrandProposalError) {
      return `Not proposed: ${error.message}. Fix it and propose again.`
    }
    throw error
  }
}

/** The brand tools for the chat, which names the project in each call. */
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
    tool('propose_symbol')
      .describe(SYMBOL_DESCRIPTION)
      .input(z.object({ projectId, ...symbolInput }))
      .execute(async ({ projectId, ...symbol }) =>
        draw(deps, { projectId, author: 'chat', symbol }),
      )
      .build(),
  ]
}

/** The same tools for a bot: on its own project, and its proposals carry its handle. */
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
  if (bot.tools.includes('propose_symbol')) {
    tools.push(
      tool('propose_symbol')
        .describe(SYMBOL_DESCRIPTION)
        .input(z.object(symbolInput))
        .execute(async (symbol) =>
          draw(deps, { projectId: bot.projectId, author: `bot:${bot.handle}`, symbol }),
        )
        .build(),
    )
  }
  return tools
}
