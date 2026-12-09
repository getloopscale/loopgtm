import { join } from 'node:path'

import { eq } from 'drizzle-orm'
import { describeDreamRunBrief } from 'loopzero-agents/dreaming'
import { LoopMemAdapter, loopmemDreamingMemory } from 'loopzero-memory-loopmem'
import { defineDreamingCron } from 'loopzero/server/cron'

import { getDb } from '../db'
import { bots } from '../db/schema'
import { memorySettings, NOTES_CATEGORY } from '../memory/bot-memory'
import { botDreaming, DREAM_SCHEDULE } from '../memory/dreams'
import { runText } from '../models/run'

/** Where each bot's dream keeps its diary and run reports, on the app's persistent volume. */
const DREAMS_DIR = join('.data', 'dreams')

/**
 * Every night, each enabled bot dreams: what the owner told it this week becomes notes in its
 * LoopMem memory, and a note the owner since corrected is replaced. Without LoopMem the bots have
 * no memory to consolidate, and the cron dreams for nobody. LoopMem's reflect is not run first:
 * its model call fails on the Gemini endpoint the VPS uses (getloopscale/loop-mem#368).
 */
export default defineDreamingCron('bot-dreams', {
  schedule: DREAM_SCHEDULE,
  catchUp: 'latest',
  agents: async () => {
    const settings = memorySettings()
    if (!settings) return []
    const db = getDb()
    const adapter = new LoopMemAdapter({ ...settings, scope: 'agent' })
    const enabled = await db
      .select({ id: bots.id, handle: bots.handle, projectId: bots.projectId })
      .from(bots)
      .where(eq(bots.enabled, true))
    return enabled.map((bot) => ({
      agentId: bot.id,
      dreaming: botDreaming(db, bot.id, {
        dir: join(DREAMS_DIR, bot.id),
        memory: loopmemDreamingMemory(adapter, { agentId: bot.id, category: NOTES_CATEGORY }),
        model: async (prompt, signal) => ({
          text: await runText({
            name: `dream-${bot.handle}`,
            prompt,
            signal,
            ledger: { agent: `dream:${bot.handle}`, projectId: bot.projectId },
          }),
        }),
        onRun: (report) =>
          console.log(`dream @${bot.handle} ${bot.id}: ${describeDreamRunBrief(report)}`),
      }),
    }))
  },
})
