/**
 * What the overview reads from the database: what the agents did in the last days, the cards that
 * wait or failed, and the posts about to go out. Each source keeps its own table; this joins them
 * into one list the home screen reads top to bottom.
 */
import { and, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm'

import type { OverviewActivity } from '../../shared/panel'
import type { Database } from '../db'
import {
  auditFindings,
  auditRuns,
  automationRules,
  automationRuns,
  botRoutineRuns,
  botRoutines,
  bots,
  crawlRuns,
  drafts,
} from '../db/schema'

type RunState = OverviewActivity['state']

const STATES: readonly RunState[] = ['queued', 'running', 'done', 'failed']
const runState = (state: string): RunState =>
  STATES.find((s) => s === state) ?? (state === 'ready' ? 'done' : 'failed')

/** Everything the project's agents did since `since`, newest first. */
export async function readActivity(
  db: Database,
  projectId: string,
  since: Date,
): Promise<OverviewActivity[]> {
  const [automation, routine, crawl, audit, cards] = await Promise.all([
    db
      .select({
        id: automationRuns.id,
        agent: automationRules.agent,
        channel: automationRules.channel,
        state: automationRuns.state,
        result: automationRuns.result,
        error: automationRuns.error,
        at: automationRuns.scheduledFor,
        finishedAt: automationRuns.finishedAt,
      })
      .from(automationRuns)
      .innerJoin(automationRules, eq(automationRuns.ruleId, automationRules.id))
      .where(
        and(eq(automationRules.projectId, projectId), gte(automationRuns.scheduledFor, since)),
      ),
    db
      .select({
        id: botRoutineRuns.id,
        name: bots.name,
        instruction: botRoutines.instruction,
        state: botRoutineRuns.state,
        error: botRoutineRuns.error,
        at: botRoutineRuns.scheduledFor,
        finishedAt: botRoutineRuns.finishedAt,
      })
      .from(botRoutineRuns)
      .innerJoin(botRoutines, eq(botRoutineRuns.routineId, botRoutines.id))
      .innerJoin(bots, eq(botRoutines.botId, bots.id))
      .where(and(eq(bots.projectId, projectId), gte(botRoutineRuns.scheduledFor, since))),
    db
      .select()
      .from(crawlRuns)
      .where(and(eq(crawlRuns.projectId, projectId), gte(crawlRuns.startedAt, since))),
    db
      .select({
        id: auditRuns.id,
        state: auditRuns.state,
        error: auditRuns.error,
        startedAt: auditRuns.startedAt,
        finishedAt: auditRuns.finishedAt,
        findings: sql<number>`count(${auditFindings.id})`.mapWith(Number),
      })
      .from(auditRuns)
      .leftJoin(auditFindings, eq(auditFindings.runId, auditRuns.id))
      .where(and(eq(auditRuns.projectId, projectId), gte(auditRuns.startedAt, since)))
      .groupBy(auditRuns.id),
    db
      .select({
        id: drafts.id,
        agent: drafts.agent,
        channel: drafts.channel,
        title: drafts.title,
        createdAt: drafts.createdAt,
      })
      .from(drafts)
      .where(and(eq(drafts.projectId, projectId), gte(drafts.createdAt, since))),
  ])
  const when = (start: Date, end: Date | null) => (end ?? start).toISOString()
  const items: OverviewActivity[] = [
    ...automation.map((r) => ({
      id: r.id,
      source: 'automation' as const,
      who: r.agent,
      state: runState(r.state),
      subject: r.result,
      channel: r.channel,
      error: r.error,
      at: when(r.at, r.finishedAt),
    })),
    ...routine.map((r) => ({
      id: r.id,
      source: 'routine' as const,
      who: r.name,
      state: runState(r.state),
      subject: r.instruction,
      channel: null,
      error: r.error,
      at: when(r.at, r.finishedAt),
    })),
    ...crawl.map((r) => ({
      id: r.id,
      source: 'crawl' as const,
      who: 'crawl',
      state: runState(r.state),
      // The pages a crawl found new or changed, which is what feeds the documents.
      subject: String(r.pagesNew + r.pagesChanged),
      channel: null,
      error: r.error,
      at: when(r.startedAt, r.finishedAt),
    })),
    ...audit.map((r) => ({
      id: r.id,
      source: 'audit' as const,
      who: 'audit',
      state: runState(r.state),
      subject: String(r.findings),
      channel: null,
      error: r.error,
      at: when(r.startedAt, r.finishedAt),
    })),
    ...cards.map((r) => ({
      id: r.id,
      source: 'draft' as const,
      who: r.agent,
      state: 'done' as const,
      subject: r.title,
      channel: r.channel,
      error: null,
      at: r.createdAt.toISOString(),
    })),
  ]
  return items.sort((a, b) => b.at.localeCompare(a.at))
}

/** Cards that wait for the owner's decision, and cards whose publishing failed. */
export async function readCardCounts(db: Database, projectId: string) {
  const rows = await db
    .select({ status: drafts.status, count: sql<number>`count(*)`.mapWith(Number) })
    .from(drafts)
    .where(
      and(
        eq(drafts.projectId, projectId),
        inArray(drafts.status, ['draft', 'needs_check', 'failed']),
      ),
    )
    .groupBy(drafts.status)
  const count = (statuses: string[]) =>
    rows.filter((r) => statuses.includes(r.status)).reduce((sum, r) => sum + r.count, 0)
  return { waiting: count(['draft', 'needs_check']), failed: count(['failed']) }
}

/** The latest audit of the project, with how many problems it found. */
export async function readLatestAudit(db: Database, projectId: string) {
  const [run] = await db
    .select()
    .from(auditRuns)
    .where(eq(auditRuns.projectId, projectId))
    .orderBy(desc(auditRuns.startedAt))
    .limit(1)
  if (!run) return null
  const [{ findings }] = await db
    .select({ findings: sql<number>`count(*)`.mapWith(Number) })
    .from(auditFindings)
    .where(eq(auditFindings.runId, run.id))
  return {
    state: run.state,
    findings: findings ?? 0,
    finishedAt: run.finishedAt?.toISOString() ?? null,
  }
}

/**
 * The findings of the project's latest finished audit that no pull request fixes yet, counted by
 * kind, most first. Null when no audit of the project has finished.
 */
export async function readOpenFindings(db: Database, projectId: string) {
  const [run] = await db
    .select({ id: auditRuns.id, finishedAt: auditRuns.finishedAt })
    .from(auditRuns)
    .where(and(eq(auditRuns.projectId, projectId), eq(auditRuns.state, 'done')))
    .orderBy(desc(auditRuns.startedAt))
    .limit(1)
  if (!run) return null
  const count = sql<number>`count(*)`.mapWith(Number)
  const findings = await db
    .select({ kind: auditFindings.kind, count })
    .from(auditFindings)
    .where(and(eq(auditFindings.runId, run.id), isNull(auditFindings.pullRequestUrl)))
    .groupBy(auditFindings.kind)
    .orderBy(desc(count), auditFindings.kind)
  return { finishedAt: run.finishedAt?.toISOString() ?? null, findings }
}
