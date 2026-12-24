import { and, desc, eq, gte, ne } from 'drizzle-orm'

import { answerUrl, chartImageUrl, piecePng, piecesOf, slackBlocks } from '../analysis/delivery'
import type { Database } from '../db'
import type { BotMemory } from '../memory/bot-memory'
import { botMemory } from '../memory/default'
import { botRoutineRuns, botRoutines, bots, drafts, projects } from '../db/schema'
import { publicOrigin } from '../oauth-state'
import { askBotForReply, routineThread, type BotRun, type HistoryMessage } from './conversation'
import { routineOutbox } from './routine-outbox'
import {
  deliveryRequests,
  routineOutcome,
  saysNothingNew,
  type RoutineOutbox,
} from './routine-delivery'

/**
 * Runs one queued run: the instruction goes to the bot as a message on the routine's own thread,
 * and the answer is kept in the run and in that thread, which the owner's conversation shows. A run
 * that answered without doing its job is failed too, and its answer still goes out, since it says
 * why. A failure is recorded, not thrown: the run called a model, and running it again is the
 * owner's call.
 */
export async function runRoutine(
  db: Database,
  runId: string,
  opts: { run?: BotRun; signal?: AbortSignal; memory?: BotMemory; outbox?: RoutineOutbox } = {},
) {
  const startedAt = new Date()
  const [claimed] = await db
    .update(botRoutineRuns)
    .set({ state: 'running', startedAt })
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
        background: await otherRoutines(db, row.routine.botId, row.routine.id),
      },
    )
    const { text: result, failure } = routineOutcome(
      asked.reply,
      await cardsSince(db, row.bot.handle, startedAt),
    )
    if (result !== '' && !saysNothingNew(result)) {
      await memory.noteReported(row.bot.id, linksIn(result))
      await deliver(db, runId, row, { ...asked, reply: result }, opts.outbox)
    }
    await db
      .update(botRoutineRuns)
      .set({
        state: failure === null ? 'done' : 'failed',
        result,
        error: failure,
        finishedAt: new Date(),
      })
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

/** The cards a bot wrote since a moment, for any project: the team serves them all. */
function cardsSince(db: Database, handle: string, since: Date) {
  return db
    .select({ status: drafts.status, skipReason: drafts.skipReason })
    .from(drafts)
    .where(and(eq(drafts.agent, handle), gte(drafts.createdAt, since)))
}

/** How far back a routine reads the answers of the bot's other routines: a week, for the Monday plan. */
const BACKGROUND_DAYS = 7

/**
 * The latest answer of each of the bot's other routines in the last week, as an exchange the run
 * reads before its own thread. Each routine keeps its own thread, so without this the daily
 * article never sees the week's plan the Monday routine wrote.
 */
async function otherRoutines(
  db: Database,
  botId: string,
  routineId: string,
): Promise<HistoryMessage[]> {
  const rows = await db
    .selectDistinctOn([botRoutineRuns.routineId], {
      instruction: botRoutines.instruction,
      result: botRoutineRuns.result,
      finishedAt: botRoutineRuns.finishedAt,
    })
    .from(botRoutineRuns)
    .innerJoin(botRoutines, eq(botRoutines.id, botRoutineRuns.routineId))
    .where(
      and(
        eq(botRoutines.botId, botId),
        ne(botRoutines.id, routineId),
        eq(botRoutineRuns.state, 'done'),
        gte(botRoutineRuns.finishedAt, new Date(Date.now() - BACKGROUND_DAYS * 86_400_000)),
      ),
    )
    .orderBy(botRoutineRuns.routineId, desc(botRoutineRuns.finishedAt))
  return rows
    .sort((a, b) => (a.finishedAt?.getTime() ?? 0) - (b.finishedAt?.getTime() ?? 0))
    .flatMap(({ instruction, result }) =>
      result && !saysNothingNew(result)
        ? [
            { role: 'owner' as const, channel: 'routine', fromHandle: null, text: instruction },
            {
              role: 'bot' as const,
              channel: 'routine',
              fromHandle: null,
              text: result,
              whole: true,
            },
          ]
        : [],
    )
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
