import { z } from 'zod'

import { CMO_TOOLS, START_TASKS } from '../agents/tools/cmo'
import { currentTimeTool } from '../agents/tools/current-time'
import type { Database } from '../db'
import { runForResult } from '../models/run'
import type { BotLook } from '../../shared/bot-look'
import { BOT_STAGES, BOT_TOOLS } from './presets'
import { createBot, handleFor, listBots, type Bot } from './store'

/** What the model proposes for a new bot; the store checks it again before saving. */
export const botDesignSchema = z.object({
  handle: z
    .string()
    .describe('2 to 24 lowercase letters, digits or dashes, starting with a letter.'),
  name: z.string().min(1).max(40),
  stage: z.enum(BOT_STAGES),
  role: z.string().min(1).max(200).describe('One line: what this bot does for the project.'),
  voice: z.string().min(1).max(400).describe('How it talks, in one or two sentences.'),
  instructions: z.string().min(1).max(2000).describe('What it does and how, as rules it follows.'),
  tools: z.array(z.enum(BOT_TOOLS)).max(BOT_TOOLS.length),
  tasks: z.array(z.enum(START_TASKS)).max(START_TASKS.length),
})

export type BotDesign = z.infer<typeof botDesignSchema>

type Generate = (prompt: { system: string; message: string }) => Promise<BotDesign>

/** The prompt that turns an owner's description into a bot that fits the team. */
export function designPrompt(team: readonly Bot[]): string {
  const tools = [...CMO_TOOLS, currentTimeTool]
    .filter((t) => (BOT_TOOLS as readonly string[]).includes(t.name))
    .map((t) => `- ${t.name}: ${t.description}`)
  return [
    "You design one new bot for a LoopGTM marketing team, from the owner's description.",
    'Give it a short human name, a handle the owner can type after @, a one line role, a voice and instructions written as rules. Write them in English.',
    `Pick the stage it serves: ${BOT_STAGES.join(', ')}.`,
    `## Tools it can have (pick only what its job needs)\n${tools.join('\n')}`,
    `## Tasks start_task can start for it (pick only what its job needs)\n${START_TASKS.join(', ')}`,
    `## The team it joins (do not reuse a handle; do not copy a bot that already does the job)\n${team.map((b) => `- @${b.handle} (${b.stage}): ${b.role}`).join('\n')}`,
    '## Rules\n- No bot publishes. What it writes for the public goes to the approval queue; never promise otherwise in its instructions.\n- Facts come from its tools; its instructions say to cite where each fact came from.',
  ].join('\n\n')
}

/**
 * Creates a bot from the owner's description: a model proposes the bot, and the store checks and
 * saves it. A proposal the store refuses (a handle the team has, say) is refused with its reason.
 */
export async function designBot(
  db: Database,
  projectId: string,
  description: string,
  opts: { generate?: Generate; signal?: AbortSignal; name?: string; look?: BotLook } = {},
): Promise<Bot> {
  const team = await listBots(db, projectId)
  const name = opts.name?.trim()
  const generate: Generate =
    opts.generate ??
    (async ({ system, message }) =>
      (
        await runForResult({
          name: 'design-bot',
          ledger: { agent: 'design-bot', projectId },
          system,
          message,
          schema: botDesignSchema,
          signal: opts.signal,
        })
      ).result)
  const design = await generate({
    system: designPrompt(team),
    message: name
      ? `The owner wants this bot, named ${name}:\n\n${description.trim()}`
      : `The owner wants this bot:\n\n${description.trim()}`,
  })
  if (!name) return createBot(db, projectId, { ...design, look: opts.look ?? null })
  return createBot(db, projectId, {
    ...design,
    name,
    handle: handleFor(
      name,
      team.map((b) => b.handle),
    ),
    look: opts.look ?? null,
  })
}
