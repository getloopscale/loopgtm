import { and, eq } from 'drizzle-orm'

import { answerUrl, chartImageUrl, piecePng, piecesOf, slackBlocks } from '../analysis/delivery'
import type { Database } from '../db'
import type { BotMemory } from '../memory/bot-memory'
import { botMemory } from '../memory/default'
import { botRoutineRuns, botRoutines, bots, projects } from '../db/schema'
import { publicOrigin } from '../oauth-state'
import { askBotForReply, routineThread, type BotRun } from './conversation'
import { routineOutbox } from './routine-outbox'
import { deliveryRequests, saysNothingNew, type RoutineOutbox } from './routine-delivery'

/**
 * Runs one queued run: the instruction goes to the bot as a message on the routine's own thread,
 * and the answer is kept in the run and in that thread, which the owner's conversation shows. A failure is recorded, not thrown:
 * the run called a model, and running it again is the owner's call.
 */
export async function runRoutine(
  db: Database,
  runId: string,
  opts: { run?: BotRun; signal?: AbortSignal; memory?: BotMemory; outbox?: RoutineOutbox } = {},
) {
  const [claimed] = await db
    .update(botRoutineRuns)
    .set({ state: 'running', startedAt: new Date() })
    .where(and(eq(botRoutineRuns.id, runId), eq(botRoutineRuns.state, 'queued')))
    .returning()
  if (!claimed) return
  try {
    const [row] = await db
      .select({ routine: botRoutines, bot: bots })
      .from(botRoutines)
      .innerJoin(bots, eq(bots.id, botRoutines.botId))
      .where(eq(botRoutines.id, claimed.routineId))
    if (!row) throw new Error('The routine was deleted')
    const memory = opts.memory ?? botMemory()
    const asked = await askBotForReply(
      db,
      row.bot.projectId,
      row.bot.handle,
      row.routine.instruction,
      {
        channel: 'routine',
        thread: routineThread(row.routine.id),
        run: opts.run,
        signal: opts.signal,
        memory,
      },
    )
    const result = asked.reply
    if (!saysNothingNew(result)) {
      await memory.noteReported(row.bot.id, linksIn(result))
      await deliver(db, runId, row, asked, opts.outbox)
    }
    await db
      .update(botRoutineRuns)
      .set({ state: 'done', result, finishedAt: new Date() })
      .where(eq(botRoutineRuns.id, runId))
  } catch (error) {
    await db
      .update(botRoutineRuns)
      .set({
        state: 'failed',
        error: error instanceof Error ? error.message : String(error),
        finishedAt: new Date(),
      })
      .where(eq(botRoutineRuns.id, runId))
  }
}

/** The web addresses an answer cites, in order: what a routine reported, as the next run reads it. */
export function linksIn(text: string): string[] {
  const found = text.match(/https?:\/\/[^\s<>()\[\]"'`]+/g) ?? []
  return [...new Set(found.map((url) => url.replace(/[.,;:!?]+$/, '')))]
}

/**
 * Queues the answer of one run to each of the routine's destinations, keyed by the run, so a retry
 * of this run queues nothing twice. The outbox job sends it, and retries a failed send.
 */
async function deliver(
  db: Database,
  runId: string,
  row: { routine: typeof botRoutines.$inferSelect; bot: typeof bots.$inferSelect },
  asked: Awaited<ReturnType<typeof askBotForReply>>,
  outbox: RoutineOutbox | undefined,
) {
  const destinations = row.routine.destinations
  if (destinations.length === 0) return
  const [project] = await db
    .select({ language: projects.language })
    .from(projects)
    .where(eq(projects.id, row.bot.projectId))
  const analysis = asked.answer.analysis
  const language = analysis?.language ?? project?.language ?? 'en'
  const pieces = analysis ? piecesOf(analysis.results, analysis.charts, language) : []
  const origin = publicOrigin(process.env)
  const link = answerUrl(origin, row.bot.projectId, asked.replyId)
  const blocks = slackBlocks(pieces, language, (ref) => chartImageUrl(origin, asked.replyId, ref))
  const send = outbox ?? routineOutbox()
  for (const [place, destination] of destinations.entries()) {
    const requests = await deliveryRequests({
      destination,
      botName: row.bot.name,
      text: asked.reply,
      link,
      pieces,
      slackBlocks: blocks,
      png: (ref) =>
        piecePng(
          pieces.find((p) => p.ref === ref)!,
          language,
        ),
    })
    for (const [part, request] of requests.entries()) {
      await send.send(request, { key: `routine:${runId}:${place}:${part}` })
    }
  }
}
